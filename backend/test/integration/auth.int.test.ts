/**
 * Auth, users and departments API against a real MongoDB (set MONGODB_URI_TEST; CI does).
 * Node test runner, not Jest (see seed.int.test.ts).
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../../src/app';
import { connectDb, disconnectDb, pingDb } from '../../src/db/connection';
import { DEFAULT_DEMO_PASSWORD, seedDemo } from '../../src/db/seed-demo';
import { ALL_MODELS, RefreshToken, User } from '../../src/models';

const uri = process.env.MONGODB_URI_TEST;
const PW = DEFAULT_DEMO_PASSWORD;

describe('auth, users and departments API (MongoDB)', { skip: !uri && 'set MONGODB_URI_TEST to run' }, () => {
  const dbName = `expense_auth_test_${Date.now()}`;
  let app: Express;

  const login = async (email: string, password = PW) => {
    const res = await request(app).post('/api/v1/auth/login').send({ email, password });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const cookie = String(res.headers['set-cookie']?.[0] ?? '').split(';')[0];
    return { token: res.body.accessToken as string, cookie, user: res.body.user };
  };
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const idOf = async (email: string) => String((await User.findOne({ email }).lean())!._id);

  before(async () => {
    await connectDb({ uri: uri!, dbName });
    await Promise.all(ALL_MODELS.map((m) => m.syncIndexes()));
    await seedDemo();
    app = createApp({
      checkDb: pingDb,
      corsOrigins: ['http://localhost:4200'],
      logLevel: 'silent',
      auth: {
        jwtSecret: 'test-secret-test-secret-test-secret-1234',
        accessTtlMin: 15,
        refreshDays: 7,
        inviteTtlDays: 7,
        appUrl: 'http://localhost:4200',
        demoLoginEnabled: true,
        cookieSecure: false,
        rateLimitPerMin: 1000,
      },
    });
  });

  after(async () => {
    await mongoose.connection.dropDatabase();
    await disconnectDb();
  });

  describe('login and sessions', () => {
    it('signs in a demo user and returns their profile', async () => {
      const { token, cookie, user } = await login('anita.rao@acme.example');
      assert.ok(token.split('.').length === 3);
      assert.match(cookie, /^em_refresh=/);
      assert.equal(user.name, 'Anita Rao');
      assert.deepEqual([...user.roles].sort(), ['admin', 'employee', 'finance']);
      assert.equal(user.department.name, 'Finance');
      assert.equal(user.org.isDemo, true);

      const me = await request(app).get('/api/v1/me').set(bearer(token));
      assert.equal(me.status, 200);
      assert.equal(me.body.email, 'anita.rao@acme.example');
    });

    it('sets the refresh cookie as httpOnly, SameSite=Strict, scoped to /api/v1/auth', async () => {
      const res = await request(app).post('/api/v1/auth/login').send({ email: 'sneha.iyer@acme.example', password: PW });
      const raw = String(res.headers['set-cookie']?.[0]);
      assert.match(raw, /HttpOnly/i);
      assert.match(raw, /SameSite=Strict/i);
      assert.match(raw, /Path=\/api\/v1\/auth/);
      assert.ok(!JSON.stringify(res.body).includes('em_refresh'), 'refresh token must not be in the body');
    });

    it('rejects wrong passwords and unknown emails with the same message', async () => {
      const wrong = await request(app).post('/api/v1/auth/login').send({ email: 'anita.rao@acme.example', password: 'nope-nope' });
      const unknown = await request(app).post('/api/v1/auth/login').send({ email: 'nobody@acme.example', password: 'nope-nope' });
      assert.equal(wrong.status, 401);
      assert.equal(unknown.status, 401);
      assert.equal(wrong.body.error.message, unknown.body.error.message);
    });

    it('treats MongoDB operators in the body as invalid input (no NoSQL injection)', async () => {
      const res = await request(app).post('/api/v1/auth/login').send({ email: { $gt: '' }, password: { $gt: '' } });
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    });

    it('requires a valid access token', async () => {
      assert.equal((await request(app).get('/api/v1/me')).status, 401);
      assert.equal((await request(app).get('/api/v1/me').set(bearer('not.a.token'))).status, 401);
    });

    it('rotates refresh tokens and ends all sessions when an old one is reused', async () => {
      const { cookie: first } = await login('arjun.nair@acme.example');
      const r1 = await request(app).post('/api/v1/auth/refresh').set('Cookie', first);
      assert.equal(r1.status, 200);
      const second = String(r1.headers['set-cookie']?.[0]).split(';')[0];
      assert.notEqual(second, first);

      // replaying the first (already rotated) token looks like theft
      const replay = await request(app).post('/api/v1/auth/refresh').set('Cookie', first);
      assert.equal(replay.status, 401);
      assert.equal(replay.body.error.code, 'SESSION_REVOKED');
      // ...so the legitimate newer token is revoked too
      assert.equal((await request(app).post('/api/v1/auth/refresh').set('Cookie', second)).status, 401);
    });

    it('logs out by revoking the refresh token', async () => {
      const { cookie } = await login('vikram.singh@acme.example');
      assert.equal((await request(app).post('/api/v1/auth/logout').set('Cookie', cookie)).status, 204);
      assert.equal((await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie)).status, 401);
    });

    it('stores refresh tokens only as hashes', async () => {
      const { cookie } = await login('meera.joshi@acme.example');
      const raw = cookie.split('=')[1];
      assert.equal(await RefreshToken.countDocuments({ tokenHash: raw }), 0);
    });

    it('lists demo accounts for one-click sign-in', async () => {
      const res = await request(app).get('/api/v1/auth/demo-accounts');
      assert.equal(res.status, 200);
      assert.equal(res.body.accounts.length, 8);
      assert.equal(res.body.password, PW);
    });
  });

  describe('company sign-up and tenant isolation', () => {
    let globex: { token: string; cookie: string; user: { id: string; org: { id: string } } };

    it('creates a company with a General department, default categories and an all-roles admin', async () => {
      const res = await request(app)
        .post('/api/v1/auth/signup-org')
        .send({ companyName: 'Globex Corp', name: 'Grace Hopper', email: 'grace@globex.example', password: 'correct horse battery' });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.deepEqual([...res.body.user.roles].sort(), ['admin', 'employee', 'finance', 'manager']);
      assert.equal(res.body.user.department.name, 'General');
      globex = { token: res.body.accessToken, cookie: '', user: res.body.user };

      const depts = await request(app).get('/api/v1/departments').set(bearer(globex.token));
      assert.deepEqual(depts.body.items.map((d: { name: string }) => d.name), ['General']);
    });

    it('rejects a second account with the same email (any case)', async () => {
      const res = await request(app)
        .post('/api/v1/auth/signup-org')
        .send({ companyName: 'Dup Inc', name: 'Dup', email: 'GRACE@globex.example', password: 'another password' });
      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, 'EMAIL_TAKEN');
    });

    it("never shows one company's users to another", async () => {
      const list = await request(app).get('/api/v1/users').set(bearer(globex.token));
      assert.equal(list.status, 200);
      assert.deepEqual(list.body.items.map((u: { email: string }) => u.email), ['grace@globex.example']);

      const anitaId = await idOf('anita.rao@acme.example');
      assert.equal((await request(app).get(`/api/v1/users/${anitaId}`).set(bearer(globex.token))).status, 404);
      assert.equal(
        (await request(app).patch(`/api/v1/users/${anitaId}`).set(bearer(globex.token)).send({ name: 'Hacked' })).status,
        404,
      );
    });

    it('keeps at least one admin', async () => {
      const res = await request(app)
        .patch(`/api/v1/users/${globex.user.id}`)
        .set(bearer(globex.token))
        .send({ roles: ['employee', 'finance'] });
      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, 'LAST_ADMIN');
    });
  });

  describe('roles and users', () => {
    it('limits the users list by role', async () => {
      const employee = await login('sneha.iyer@acme.example');
      assert.equal((await request(app).get('/api/v1/users').set(bearer(employee.token))).status, 403);

      const manager = await login('rahul.mehta@acme.example');
      const team = await request(app).get('/api/v1/users').set(bearer(manager.token));
      assert.deepEqual(team.body.items.map((u: { name: string }) => u.name).sort(), ['Arjun Nair', 'Rahul Mehta', 'Sneha Iyer']);

      const finance = await login('anita.rao@acme.example');
      const all = await request(app).get('/api/v1/users').set(bearer(finance.token));
      assert.equal(all.body.items.length, 8);
      assert.ok(!JSON.stringify(all.body).includes('passwordHash'));
    });

    it('only admins can invite or edit users', async () => {
      const manager = await login('rahul.mehta@acme.example');
      const res = await request(app).post('/api/v1/users/invite').set(bearer(manager.token)).send({});
      assert.equal(res.status, 403);
    });

    it('invites a user who then sets a password and signs in', async () => {
      const admin = await login('anita.rao@acme.example');
      const engId = String((await User.findOne({ email: 'rahul.mehta@acme.example' }).lean())!.departmentId);
      const rahulId = await idOf('rahul.mehta@acme.example');

      const invite = await request(app)
        .post('/api/v1/users/invite')
        .set(bearer(admin.token))
        .send({ email: 'Nikhil.Das@acme.example', name: 'Nikhil Das', roles: ['employee'], departmentId: engId, managerId: rahulId });
      assert.equal(invite.status, 201, JSON.stringify(invite.body));
      assert.equal(invite.body.user.status, 'invited');
      assert.equal(invite.body.user.email, 'nikhil.das@acme.example');
      const token = new URL(invite.body.inviteUrl).searchParams.get('token')!;

      // invited users can't sign in yet
      assert.equal((await request(app).post('/api/v1/auth/login').send({ email: 'nikhil.das@acme.example', password: 'whatever1' })).status, 401);

      const preview = await request(app).get(`/api/v1/auth/invite/${token}`);
      assert.equal(preview.body.orgName, 'Acme Technologies (Demo)');

      const accept = await request(app).post('/api/v1/auth/accept-invite').send({ token, password: 'nikhils-new-password' });
      assert.equal(accept.status, 200, JSON.stringify(accept.body));
      assert.equal(accept.body.user.manager.name, 'Rahul Mehta');

      // the link works only once
      assert.equal((await request(app).post('/api/v1/auth/accept-invite').send({ token, password: 'again-again' })).status, 400);
      await login('nikhil.das@acme.example', 'nikhils-new-password');
    });

    it('rejects duplicate invites', async () => {
      const admin = await login('anita.rao@acme.example');
      const dept = String((await User.findOne({ email: 'anita.rao@acme.example' }).lean())!.departmentId);
      const res = await request(app)
        .post('/api/v1/users/invite')
        .set(bearer(admin.token))
        .send({ email: 'sneha.iyer@acme.example', name: 'Sneha Again', roles: ['employee'], departmentId: dept });
      assert.equal(res.status, 409);
    });

    it('prevents reporting loops', async () => {
      const admin = await login('anita.rao@acme.example');
      const rahul = await idOf('rahul.mehta@acme.example');
      const sneha = await idOf('sneha.iyer@acme.example');

      // Sneha reports to Rahul; making Rahul report to Sneha would be a loop
      await request(app).patch(`/api/v1/users/${sneha}`).set(bearer(admin.token)).send({ roles: ['employee', 'manager'] }).expect(200);
      const loop = await request(app).patch(`/api/v1/users/${rahul}`).set(bearer(admin.token)).send({ managerId: sneha });
      assert.equal(loop.status, 409);
      assert.equal(loop.body.error.code, 'INVALID_MANAGER');

      const self = await request(app).patch(`/api/v1/users/${rahul}`).set(bearer(admin.token)).send({ managerId: rahul });
      assert.equal(self.status, 409);
    });

    it('disabling a user blocks sign-in and ends their sessions', async () => {
      const admin = await login('anita.rao@acme.example');
      const target = await login('deepak.kumar@acme.example');
      const id = await idOf('deepak.kumar@acme.example');

      await request(app).patch(`/api/v1/users/${id}`).set(bearer(admin.token)).send({ status: 'disabled' }).expect(200);
      const res = await request(app).post('/api/v1/auth/login').send({ email: 'deepak.kumar@acme.example', password: PW });
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'ACCOUNT_DISABLED');
      assert.equal((await request(app).post('/api/v1/auth/refresh').set('Cookie', target.cookie)).status, 401);
    });

    it('cannot disable yourself', async () => {
      const admin = await login('anita.rao@acme.example');
      const res = await request(app).patch(`/api/v1/users/${admin.user.id}`).set(bearer(admin.token)).send({ status: 'disabled' });
      assert.equal(res.status, 409);
    });
  });

  describe('departments', () => {
    it('lists departments with head counts', async () => {
      const { token } = await login('sneha.iyer@acme.example'); // any role can list
      const res = await request(app).get('/api/v1/departments').set(bearer(token));
      const eng = res.body.items.find((d: { code: string }) => d.code === 'ENG');
      assert.ok(eng.userCount >= 3);
    });

    it('creates, renames and deletes departments, with checks', async () => {
      const { token } = await login('anita.rao@acme.example');
      const created = await request(app).post('/api/v1/departments').set(bearer(token)).send({ name: 'Marketing', code: 'mkt' });
      assert.equal(created.status, 201);
      assert.equal(created.body.code, 'MKT');

      const dup = await request(app).post('/api/v1/departments').set(bearer(token)).send({ name: 'Other', code: 'MKT' });
      assert.equal(dup.status, 409);

      const renamed = await request(app).patch(`/api/v1/departments/${created.body.id}`).set(bearer(token)).send({ name: 'Brand & Marketing' });
      assert.equal(renamed.body.name, 'Brand & Marketing');

      const eng = (await request(app).get('/api/v1/departments').set(bearer(token))).body.items.find((d: { code: string }) => d.code === 'ENG');
      assert.equal((await request(app).delete(`/api/v1/departments/${eng.id}`).set(bearer(token))).status, 409);
      assert.equal((await request(app).delete(`/api/v1/departments/${created.body.id}`).set(bearer(token))).status, 204);
    });

    it('only admins can change departments', async () => {
      const { token } = await login('rahul.mehta@acme.example');
      assert.equal((await request(app).post('/api/v1/departments').set(bearer(token)).send({ name: 'X', code: 'XX' })).status, 403);
    });
  });
});
