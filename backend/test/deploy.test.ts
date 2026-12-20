import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { msUntilIstHour } from '../src/db/demo-schedule';

describe('serving the web app on the same origin', () => {
  let dir: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><app-root></app-root>');
    fs.writeFileSync(path.join(dir, 'main-ABCD1234.js'), 'console.log(1)');
    fs.writeFileSync(path.join(dir, 'favicon.ico'), 'x');
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = () => createApp({ checkDb: async () => true, corsOrigins: [], logLevel: 'silent', webDir: dir });

  it('serves index.html for the app and its deep links, never cached', async () => {
    for (const url of ['/', '/claims/123', '/cards?tab=imports']) {
      const res = await request(app()).get(url).set('Accept', 'text/html');
      expect(res.status).toBe(200);
      expect(res.text).toContain('<app-root>');
      expect(res.headers['cache-control']).toBe('no-cache');
    }
  });

  it('caches hashed bundles for a year, but not other files', async () => {
    const js = await request(app()).get('/main-ABCD1234.js');
    expect(js.status).toBe(200);
    expect(js.headers['cache-control']).toContain('immutable');
    expect((await request(app()).get('/favicon.ico')).headers['cache-control']).toBe('no-cache');
  });

  it('keeps API errors as JSON and missing files as 404', async () => {
    const api = await request(app()).get('/api/v1/nope').set('Accept', 'text/html,application/json');
    expect(api.status).toBe(404);
    expect(api.body.error.code).toBe('NOT_FOUND');
    expect((await request(app()).get('/main-MISSING00.js').set('Accept', 'text/html')).status).toBe(404);
    expect((await request(app()).get('/api/v1/health')).body.status).toBe('ok');
  });

  it('sends a strict content security policy that still allows receipt previews', async () => {
    const csp = (await request(app()).get('/').set('Accept', 'text/html')).headers['content-security-policy'];
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain('img-src \'self\' data: blob:');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
  });

  it('refuses to start if the web build is missing', () => {
    expect(() => createApp({ checkDb: async () => true, corsOrigins: [], logLevel: 'silent', webDir: path.join(dir, 'nope') })).toThrow(/build the frontend/);
  });
});

describe('deployment settings', () => {
  const base = { NODE_ENV: 'production', MONGODB_URI: 'mongodb+srv://u:p@c.example.net/x', JWT_SECRET: 'x'.repeat(40) };

  it('uses Render’s public URL for links and allows its origin, unless APP_URL is set', () => {
    const env = loadEnv({ ...base, RENDER_EXTERNAL_URL: 'https://expense-manager.onrender.com' });
    expect(env.APP_URL).toBe('https://expense-manager.onrender.com');
    expect(env.CORS_ORIGINS.split(',')).toContain('https://expense-manager.onrender.com');
    expect(env.COOKIE_SECURE).toBe(true);
    expect(loadEnv({ ...base, RENDER_EXTERNAL_URL: 'https://x.onrender.com', APP_URL: 'https://expenses.example.com' }).APP_URL).toBe('https://expenses.example.com');
  });

  it('keeps demo seeding and resets off unless asked', () => {
    expect(loadEnv(base)).toMatchObject({ SEED_DEMO_ON_START: false, DEMO_DAILY_RESET: false, DEMO_LOGIN_ENABLED: false });
    expect(loadEnv({ ...base, SEED_DEMO_ON_START: 'true', DEMO_DAILY_RESET: '1', DEMO_LOGIN_ENABLED: 'true' })).toMatchObject({ SEED_DEMO_ON_START: true, DEMO_DAILY_RESET: true, DEMO_LOGIN_ENABLED: true });
  });

  it('schedules the daily demo reset for the next 3 AM in India', () => {
    // 20 Dec 2026, 16:00 IST = 10:30 UTC → next 03:00 IST is 11 hours later
    expect(msUntilIstHour(3, new Date('2026-12-20T10:30:00Z'))).toBe(11 * 3600 * 1000);
    // 02:00 IST → one hour
    expect(msUntilIstHour(3, new Date('2026-12-19T20:30:00Z'))).toBe(3600 * 1000);
  });
});
