import request from 'supertest';
import { createApp } from '../src/app';

const base = { corsOrigins: ['http://localhost:4200'], logLevel: 'silent' };

describe('GET /api/v1/health', () => {
  it('returns 200 when the database is reachable', async () => {
    const app = createApp({ ...base, checkDb: async () => {} });
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok' });
  });

  it('returns 503 when the database is down', async () => {
    const app = createApp({
      ...base,
      checkDb: async () => {
        throw new Error('connection refused');
      },
    });
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: 'degraded', db: 'down' });
  });
});

describe('error handling', () => {
  const app = createApp({ ...base, checkDb: async () => {} });

  it('returns the spec error shape for unknown routes', async () => {
    const res = await request(app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{bad json');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_JSON');
  });

  it('sets security headers and hides x-powered-by', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});
