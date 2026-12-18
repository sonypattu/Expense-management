import express from 'express';
import request from 'supertest';
import { requireAuth, requireRole } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/errors';
import { sanitizeBody } from '../src/middleware/validate';
import { hashToken, randomToken, signAccessToken, verifyAccessToken } from '../src/modules/auth/tokens';
import { loadEnv } from '../src/config/env';

const SECRET = 'unit-secret-unit-secret-unit-secret-1234';

describe('access tokens', () => {
  it('round-trips claims', () => {
    const t = signAccessToken({ sub: 'u1', orgId: 'o1', roles: ['employee', 'manager'] }, SECRET, 15);
    expect(verifyAccessToken(t, SECRET)).toEqual({ sub: 'u1', orgId: 'o1', roles: ['employee', 'manager'] });
  });

  it('rejects tokens signed with another secret or tampered with', () => {
    const t = signAccessToken({ sub: 'u1', orgId: 'o1', roles: ['employee'] }, SECRET, 15);
    expect(verifyAccessToken(t, 'another-secret-another-secret-12345678')).toBeNull();
    const [h, , s] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'u1', orgId: 'o1', roles: ['admin'] })).toString('base64url');
    expect(verifyAccessToken(`${h}.${forged}.${s}`, SECRET)).toBeNull();
  });

  it('rejects expired tokens', () => {
    jest.useFakeTimers({ now: Date.now() });
    const t = signAccessToken({ sub: 'u1', orgId: 'o1', roles: ['employee'] }, SECRET, 1);
    jest.setSystemTime(Date.now() + 61_000);
    expect(verifyAccessToken(t, SECRET)).toBeNull();
    jest.useRealTimers();
  });

  it('makes long random tokens and hashes them', () => {
    const a = randomToken();
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(a).not.toEqual(randomToken());
    expect(hashToken(a)).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('requireAuth / requireRole', () => {
  const app = express();
  app.get('/finance', requireAuth(SECRET), requireRole('finance'), (_req, res) => {
    res.json({ ok: true });
  });
  app.use(errorHandler);
  const token = (roles: ('employee' | 'finance')[]) => signAccessToken({ sub: 'u', orgId: 'o', roles }, SECRET, 5);

  it('401 without a token', async () => {
    expect((await request(app).get('/finance')).status).toBe(401);
  });
  it('403 without the role', async () => {
    expect((await request(app).get('/finance').set('Authorization', `Bearer ${token(['employee'])}`)).status).toBe(403);
  });
  it('200 with the role', async () => {
    expect((await request(app).get('/finance').set('Authorization', `Bearer ${token(['employee', 'finance'])}`)).status).toBe(200);
  });
});

describe('sanitizeBody', () => {
  it('strips MongoDB operator keys at any depth', async () => {
    const app = express();
    app.use(express.json(), sanitizeBody);
    app.post('/', (req, res) => {
      res.json(req.body);
    });
    const res = await request(app).post('/').send({ email: 'a@b.c', $where: '1', nested: { $gt: '', ok: 1, 'a.b': 2 }, list: [{ $ne: 1, x: 2 }] });
    expect(res.body).toEqual({ email: 'a@b.c', nested: { ok: 1 }, list: [{ x: 2 }] });
  });
});

describe('auth env', () => {
  it('requires JWT_SECRET in production', () => {
    expect(() => loadEnv({ NODE_ENV: 'production', MONGODB_URI: 'mongodb://x/y' })).toThrow(/JWT_SECRET/);
  });
  it('defaults demo logins on in development and off in production', () => {
    expect(loadEnv({ MONGODB_URI: 'mongodb://x/y' }).DEMO_LOGIN_ENABLED).toBe(true);
    expect(loadEnv({ NODE_ENV: 'production', MONGODB_URI: 'mongodb://x/y', JWT_SECRET: 'x'.repeat(32) }).DEMO_LOGIN_ENABLED).toBe(false);
  });
});
