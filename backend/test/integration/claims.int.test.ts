/**
 * Categories, receipts and claims API against a real MongoDB (set MONGODB_URI_TEST; CI does).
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
import { ALL_MODELS, Category, Claim, ClaimEvent, User } from '../../src/models';

const uri = process.env.MONGODB_URI_TEST;

// smallest valid files of each type
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ffbf1e0005fe02fe0dbd9e6d0000000049454e44ae426082', 'hex');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() + 330 * 60_000 - n * 86_400_000).toISOString().slice(0, 10);

describe('categories, receipts and claims API (MongoDB)', { skip: !uri && 'set MONGODB_URI_TEST to run' }, () => {
  const dbName = `expense_claims_test_${Date.now()}`;
  let app: Express;
  const tokens: Record<string, string> = {};
  let cat: Record<string, string>; // code -> id

  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const login = async (who: string, email: string) => {
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: DEFAULT_DEMO_PASSWORD });
    assert.equal(res.status, 200);
    tokens[who] = res.body.accessToken;
  };
  const uploadPng = async (who: string, buf = PNG) => {
    const res = await request(app).post('/api/v1/receipts').set(as(who)).attach('file', buf, 'bill.png');
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body as { id: string; duplicateOf: unknown };
  };
  const meal = (amountPaise: number, extra: Record<string, unknown> = {}) => ({
    categoryId: cat.MEALS,
    merchant: 'Green Leaf Cafe',
    expenseDate: today(),
    amountPaise,
    receiptIds: [],
    ...extra,
  });

  before(async () => {
    await connectDb({ uri: uri!, dbName });
    await Promise.all(ALL_MODELS.map((m) => m.syncIndexes()));
    await seedDemo();
    app = createApp({
      checkDb: pingDb,
      corsOrigins: ['http://localhost:4200'],
      logLevel: 'silent',
      auth: { jwtSecret: 'test-secret-test-secret-test-secret-1234', accessTtlMin: 15, refreshDays: 7, inviteTtlDays: 7, appUrl: 'http://localhost:4200', demoLoginEnabled: true, cookieSecure: false, rateLimitPerMin: 1000 },
    });
    await Promise.all([
      login('sneha', 'sneha.iyer@acme.example'), // employee, reports to Rahul
      login('arjun', 'arjun.nair@acme.example'), // employee, reports to Rahul
      login('rahul', 'rahul.mehta@acme.example'), // manager
      login('kavya', 'kavya.reddy@acme.example'), // manager of Sales
      login('anita', 'anita.rao@acme.example'), // finance + admin
    ]);
    cat = Object.fromEntries((await Category.find().lean()).map((c) => [c.code, String(c._id)]));
  });

  after(async () => {
    await mongoose.connection.dropDatabase();
    await disconnectDb();
  });

  describe('categories', () => {
    it('lists active categories with their policy rules for everyone', async () => {
      const res = await request(app).get('/api/v1/categories').set(as('sneha'));
      assert.equal(res.status, 200);
      const meals = res.body.items.find((c: { code: string }) => c.code === 'MEALS');
      assert.equal(meals.policy.maxPerItemPaise, 150_000);
      assert.equal(meals.policy.receiptRequiredAbovePaise, 50_000);
    });

    it('lets finance change rules and clear limits; others cannot', async () => {
      assert.equal((await request(app).patch(`/api/v1/categories/${cat.MOBILE}`).set(as('rahul')).send({ policy: { maxPerMonthPaise: 1 } })).status, 403);
      const res = await request(app)
        .patch(`/api/v1/categories/${cat.SUPPLIES}`)
        .set(as('anita'))
        .send({ policy: { maxPerItemPaise: 400_000, receiptRequiredAbovePaise: null } });
      assert.equal(res.status, 200);
      assert.equal(res.body.policy.maxPerItemPaise, 400_000);
      assert.equal(res.body.policy.receiptRequiredAbovePaise, null);
    });

    it('creates categories, rejects duplicate codes, hides archived ones from the claim form', async () => {
      const created = await request(app).post('/api/v1/categories').set(as('anita')).send({ name: 'Internet at home', code: 'wfh', policy: { maxPerMonthPaise: 80_000 } });
      assert.equal(created.status, 201);
      assert.equal(created.body.code, 'WFH');
      assert.equal((await request(app).post('/api/v1/categories').set(as('anita')).send({ name: 'Dup', code: 'WFH' })).status, 409);
      await request(app).patch(`/api/v1/categories/${created.body.id}`).set(as('anita')).send({ active: false }).expect(200);
      const forEmployee = await request(app).get('/api/v1/categories').set(as('sneha'));
      assert.ok(!forEmployee.body.items.some((c: { code: string }) => c.code === 'WFH'));
      const forFinance = await request(app).get('/api/v1/categories?all=true').set(as('anita'));
      assert.ok(forFinance.body.items.some((c: { code: string }) => c.code === 'WFH'));
    });
  });

  describe('receipts', () => {
    it('accepts PNG and PDF, detected from the file content', async () => {
      await uploadPng('sneha');
      const pdf = await request(app).post('/api/v1/receipts').set(as('sneha')).attach('file', PDF, 'invoice.pdf');
      assert.equal(pdf.status, 201);
      assert.equal(pdf.body.contentType, 'application/pdf');
    });

    it('rejects other files even when they claim to be images', async () => {
      const res = await request(app).post('/api/v1/receipts').set(as('sneha')).attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'evil.png', contentType: 'image/png' });
      assert.equal(res.status, 415);
    });

    it('rejects files over 5 MB', async () => {
      const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024 + 1)]);
      const res = await request(app).post('/api/v1/receipts').set(as('sneha')).attach('file', big, 'huge.png');
      assert.equal(res.status, 413);
    });

    it('flags a receipt that was already uploaded in the organisation', async () => {
      const unique = Buffer.concat([PNG, Buffer.from('arjun-unique')]);
      const first = await uploadPng('arjun', unique);
      assert.equal(first.duplicateOf, null);
      const again = await uploadPng('sneha', unique);
      assert.ok(again.duplicateOf);
      assert.equal((again.duplicateOf as { uploadedBy: string }).uploadedBy, 'Arjun Nair');
    });

    it('serves the file only to people allowed to see it', async () => {
      const r = await uploadPng('sneha', Buffer.concat([PNG, Buffer.from('private')]));
      const own = await request(app).get(`/api/v1/receipts/${r.id}/file`).set(as('sneha'));
      assert.equal(own.status, 200);
      assert.equal(own.headers['content-type'], 'image/png');
      assert.ok(Buffer.from(own.body).subarray(0, 8).equals(PNG.subarray(0, 8)));
      assert.equal((await request(app).get(`/api/v1/receipts/${r.id}/file`).set(as('arjun'))).status, 404);
      assert.equal((await request(app).get(`/api/v1/receipts/${r.id}/file`).set(as('kavya'))).status, 404);
    });
  });

  describe('claims', () => {
    it('creates a draft with live policy results and a claim number after the seeded ones', async () => {
      const res = await request(app)
        .post('/api/v1/claims')
        .set(as('sneha'))
        .send({ title: 'Team lunch', items: [meal(180_000, { receiptIds: [(await uploadPng('sneha', Buffer.concat([PNG, Buffer.from('lunch')]))).id] })] });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.status, 'DRAFT');
      assert.equal(res.body.totalPaise, 180_000);
      assert.deepEqual(res.body.items[0].violations.map((v: { rule: string }) => v.rule), ['MAX_PER_ITEM']);

      const seededMax = (await Claim.find({ number: { $regex: `^EXP-${new Date().getFullYear()}-` } }).lean())
        .filter((c) => String(c._id) !== res.body.id)
        .map((c) => Number(c.number.slice(-6)))
        .reduce((a, b) => Math.max(a, b), 0);
      assert.equal(Number(res.body.number.slice(-6)), seededMax + 1);
    });

    it('checks policy without saving (live feedback)', async () => {
      const res = await request(app)
        .post('/api/v1/claims/policy-check')
        .set(as('sneha'))
        .send({ items: [{ categoryId: cat.MEALS, expenseDate: today(), amountPaise: 60_000, receiptCount: 0 }, { categoryId: cat.ALCOHOL, expenseDate: today(), amountPaise: 1000 }, { categoryId: null }] });
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.items.map((vs: { rule: string }[]) => vs.map((v) => v.rule)), [['RECEIPT_REQUIRED'], ['BLOCKED_CATEGORY'], []]);
    });

    it('blocks submission while a hard rule is broken', async () => {
      const draft = await request(app).post('/api/v1/claims').set(as('sneha')).send({ title: 'No receipt', items: [meal(90_000)] });
      const res = await request(app).post(`/api/v1/claims/${draft.body.id}/submit`).set(as('sneha'));
      assert.equal(res.status, 422);
      assert.equal(res.body.error.code, 'POLICY_VIOLATION');
      assert.equal((await Claim.findById(draft.body.id).lean())!.status, 'DRAFT');
    });

    it('requires a justification for soft violations, then routes the claim to the manager', async () => {
      const receipt = await uploadPng('sneha', Buffer.concat([PNG, Buffer.from('dinner')]));
      const draft = await request(app).post('/api/v1/claims').set(as('sneha')).send({ title: 'Client dinner', items: [meal(170_000, { receiptIds: [receipt.id] })] });

      const noReason = await request(app).post(`/api/v1/claims/${draft.body.id}/submit`).set(as('sneha'));
      assert.equal(noReason.status, 422);
      assert.equal(noReason.body.error.code, 'JUSTIFICATION_REQUIRED');

      const items = [{ ...meal(170_000, { receiptIds: [receipt.id] }), _id: draft.body.items[0].id, justification: 'Client meeting ran late' }];
      await request(app).put(`/api/v1/claims/${draft.body.id}`).set(as('sneha')).send({ title: 'Client dinner', items }).expect(200);
      const submitted = await request(app).post(`/api/v1/claims/${draft.body.id}/submit`).set(as('sneha'));
      assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
      assert.equal(submitted.body.status, 'SUBMITTED');
      assert.equal(submitted.body.currentApprover.name, 'Rahul Mehta');
      assert.deepEqual(submitted.body.events.map((e: { type: string }) => e.type), ['created', 'submitted']);

      // double-click safe
      assert.equal((await request(app).post(`/api/v1/claims/${draft.body.id}/submit`).set(as('sneha'))).status, 200);
      assert.equal(await ClaimEvent.countDocuments({ claimId: draft.body.id, type: 'submitted' }), 1);

      // locked once submitted
      assert.equal((await request(app).put(`/api/v1/claims/${draft.body.id}`).set(as('sneha')).send({ title: 'Changed', items })).status, 409);
    });

    it('sends claims from people without a manager straight to finance', async () => {
      const r = await uploadPng('rahul', Buffer.concat([PNG, Buffer.from('rahul')]));
      const draft = await request(app).post('/api/v1/claims').set(as('rahul')).send({ title: 'Cab', items: [{ categoryId: cat.CAB, merchant: 'CityRide Cabs', expenseDate: today(), amountPaise: 45_000, receiptIds: [r.id] }] });
      const res = await request(app).post(`/api/v1/claims/${draft.body.id}/submit`).set(as('rahul'));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.currentApprover.name, 'Anita Rao');
    });

    it('counts already-submitted claims towards daily limits', async () => {
      // Sneha's submitted 'Client dinner' already has ₹1,700 of meals today; ₹500 more breaks the ₹2,000 daily limit
      const res = await request(app)
        .post('/api/v1/claims/policy-check')
        .set(as('sneha'))
        .send({ items: [{ categoryId: cat.MEALS, expenseDate: today(), amountPaise: 40_000, receiptCount: 0 }] });
      assert.deepEqual(res.body.items[0].map((v: { rule: string }) => v.rule), ['MAX_PER_DAY']);
    });

    it('validates bills: dates, categories and other people’s receipts', async () => {
      const arjunReceipt = await uploadPng('arjun', Buffer.concat([PNG, Buffer.from('arjun-own')]));
      const res = await request(app)
        .post('/api/v1/claims')
        .set(as('sneha'))
        .send({ title: 'Bad', items: [meal(10_000, { receiptIds: [arjunReceipt.id] }), meal(10_000, { categoryId: new mongoose.Types.ObjectId().toHexString() })] });
      assert.equal(res.status, 400);
      assert.ok(res.body.error.fields['items.0.receiptIds']);
      assert.ok(res.body.error.fields['items.1.categoryId']);

      const badDate = await request(app).post('/api/v1/claims').set(as('sneha')).send({ title: 'Bad date', items: [meal(10_000, { expenseDate: '18/12/2026' })] });
      assert.equal(badDate.status, 400);
    });

    it('rejects fractional amounts', async () => {
      const res = await request(app).post('/api/v1/claims').set(as('sneha')).send({ title: 'Paise', items: [meal(100.5)] });
      assert.equal(res.status, 400);
    });

    it('only the employee, their manager and finance can see a claim', async () => {
      const mine = await request(app).get('/api/v1/claims').set(as('sneha'));
      const id = mine.body.items.find((c: { status: string }) => c.status === 'SUBMITTED').id;
      assert.equal((await request(app).get(`/api/v1/claims/${id}`).set(as('sneha'))).status, 200);
      assert.equal((await request(app).get(`/api/v1/claims/${id}`).set(as('rahul'))).status, 200);
      assert.equal((await request(app).get(`/api/v1/claims/${id}`).set(as('anita'))).status, 200);
      assert.equal((await request(app).get(`/api/v1/claims/${id}`).set(as('arjun'))).status, 404);
      assert.equal((await request(app).get(`/api/v1/claims/${id}`).set(as('kavya'))).status, 404);
      // and only the employee can act on it
      assert.equal((await request(app).post(`/api/v1/claims/${id}/cancel`).set(as('rahul'))).status, 404);
    });

    it('lists only my claims, with counts per status', async () => {
      const res = await request(app).get('/api/v1/claims?status=OPEN').set(as('sneha'));
      assert.equal(res.status, 200);
      const sneha = String((await User.findOne({ email: 'sneha.iyer@acme.example' }).lean())!._id);
      const all = await Claim.find({ employeeId: sneha }).lean();
      // claims paid fully on the company card are finished at final approval, so not "open"
      const open = all.filter((c) => ['DRAFT', 'RETURNED', 'SUBMITTED', 'MANAGER_APPROVED', 'FINANCE_APPROVED'].includes(c.status) && !(c.status === 'FINANCE_APPROVED' && c.reimbursablePaise === 0));
      assert.equal(res.body.total, open.length);
      assert.equal(Object.values(res.body.byStatus as Record<string, { count: number }>).reduce((s, v) => s + v.count, 0), all.length);
    });

    it('withdraws a submitted claim, and deletes drafts that were never submitted', async () => {
      const r = await uploadPng('arjun', Buffer.concat([PNG, Buffer.from('arjun-withdraw')]));
      const draft = await request(app).post('/api/v1/claims').set(as('arjun')).send({ title: 'Course', items: [{ categoryId: cat.TRAINING, merchant: 'LearnPro Online', expenseDate: daysAgo(3), amountPaise: 499_900, receiptIds: [r.id] }] });
      await request(app).post(`/api/v1/claims/${draft.body.id}/submit`).set(as('arjun')).expect(200);
      assert.equal((await request(app).delete(`/api/v1/claims/${draft.body.id}`).set(as('arjun'))).status, 409);
      const cancelled = await request(app).post(`/api/v1/claims/${draft.body.id}/cancel`).set(as('arjun')).send({ comment: 'Company will pay directly' });
      assert.equal(cancelled.body.status, 'CANCELLED');
      assert.equal(cancelled.body.currentApprover, null);

      const scrap = await request(app).post('/api/v1/claims').set(as('arjun')).send({ title: 'Oops', items: [] });
      assert.equal((await request(app).delete(`/api/v1/claims/${scrap.body.id}`).set(as('arjun'))).status, 204);
      assert.equal(await ClaimEvent.countDocuments({ claimId: scrap.body.id }), 0);
    });

    it('cannot submit an empty claim', async () => {
      const empty = await request(app).post('/api/v1/claims').set(as('arjun')).send({ title: 'Empty', items: [] });
      const res = await request(app).post(`/api/v1/claims/${empty.body.id}/submit`).set(as('arjun'));
      assert.equal(res.status, 422);
      assert.equal(res.body.error.code, 'NO_ITEMS');
    });

    it('does not let receipts of a submitted claim be deleted', async () => {
      const claim = await Claim.findOne({ status: 'SUBMITTED', 'items.receiptIds.0': { $exists: true }, title: 'Client dinner' }).lean();
      const receiptId = String(claim!.items[0].receiptIds[0]);
      assert.equal((await request(app).delete(`/api/v1/receipts/${receiptId}`).set(as('sneha'))).status, 409);
    });
  });
});
