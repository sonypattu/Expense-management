/**
 * Reimbursements, budgets and reports against a real MongoDB (set MONGODB_URI_TEST; CI does).
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../../src/app';
import { connectDb, disconnectDb, pingDb } from '../../src/db/connection';
import { DEFAULT_DEMO_PASSWORD, seedDemo } from '../../src/db/seed-demo';
import { ALL_MODELS, Budget, Category, Claim, ClaimEvent, Department, Notification, ReimbursementBatch, User } from '../../src/models';
import { istMonthKey } from '../../src/lib/period';

const uri = process.env.MONGODB_URI_TEST;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ffbf1e0005fe02fe0dbd9e6d0000000049454e44ae426082', 'hex');
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

describe('reimbursements, budgets and reports (MongoDB)', { skip: !uri && 'set MONGODB_URI_TEST to run' }, () => {
  const dbName = `expense_finance_test_${Date.now()}`;
  let app: Express;
  const tokens: Record<string, string> = {};
  let n = 0;
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const login = async (who: string, email: string) => {
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: DEFAULT_DEMO_PASSWORD });
    assert.equal(res.status, 200);
    tokens[who] = res.body.accessToken;
  };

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
      login('anita', 'anita.rao@acme.example'),
      login('deepak', 'deepak.kumar@acme.example'),
      login('rahul', 'rahul.mehta@acme.example'),
      login('sneha', 'sneha.iyer@acme.example'),
    ]);
  });

  after(async () => {
    await mongoose.connection.dropDatabase();
    await disconnectDb();
  });

  describe('reimbursements', () => {
    it('seeds paid monthly batches for reimbursed claims', async () => {
      const unbatched = await Claim.countDocuments({ status: 'REIMBURSED', reimbursementBatchId: null });
      assert.equal(unbatched, 0);
      const list = await request(app).get('/api/v1/reimbursements').set(as('anita'));
      assert.ok(list.body.items.length >= 2);
      assert.ok(list.body.items.every((b: { status: string; number: string }) => b.status === 'paid' && /^PAY-\d{4}-\d{4}$/.test(b.number)));
    });

    it('lists approved claims ready to pay, grouped by employee', async () => {
      const res = await request(app).get('/api/v1/reimbursements/ready').set(as('anita'));
      assert.equal(res.status, 200);
      // claims paid entirely on the company card have nothing to pay back
      const expected = await Claim.countDocuments({ status: 'FINANCE_APPROVED', reimbursablePaise: { $gt: 0 } });
      assert.equal(res.body.claimCount, expected);
      const owed = (await Claim.find({ status: 'FINANCE_APPROVED' }).lean()).reduce((s, c) => s + c.reimbursablePaise, 0);
      assert.equal(res.body.totalPaise, owed, 'only own-money bills are paid out');
      assert.equal(res.body.totalPaise, res.body.groups.reduce((s: number, g: { totalPaise: number }) => s + g.totalPaise, 0));
    });

    it('is for finance only', async () => {
      assert.equal((await request(app).get('/api/v1/reimbursements/ready').set(as('rahul'))).status, 403);
      assert.equal((await request(app).get('/api/v1/reimbursements/ready').set(as('sneha'))).status, 403);
    });

    it('creates a batch, exports the payout file, marks it paid and notifies employees', async () => {
      const ready = (await request(app).get('/api/v1/reimbursements/ready').set(as('anita'))).body;
      const claimIds = ready.groups.flatMap((g: { claims: { id: string }[] }) => g.claims.map((c) => c.id));
      assert.ok(claimIds.length >= 2, 'seed should have approved claims waiting for payment');

      const created = await request(app).post('/api/v1/reimbursements').set(as('anita')).send({ claimIds });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.equal(created.body.status, 'draft');
      assert.equal(created.body.claimCount, claimIds.length);
      assert.equal(created.body.totalPaise, ready.totalPaise);
      // the number continues after the seeded batches
      const seededNumbers = (await ReimbursementBatch.find({ status: 'paid' }).lean()).map((b) => b.number);
      assert.ok(!seededNumbers.includes(created.body.number));

      // the same claims cannot go into a second batch
      const twice = await request(app).post('/api/v1/reimbursements').set(as('deepak')).send({ claimIds });
      assert.equal(twice.status, 409);
      assert.equal((await request(app).get('/api/v1/reimbursements/ready').set(as('anita'))).body.claimCount, 0);

      const csv = await request(app).get(`/api/v1/reimbursements/${created.body.id}/export.csv`).set(as('anita'));
      assert.equal(csv.status, 200);
      assert.match(csv.headers['content-type'], /text\/csv/);
      assert.match(csv.headers['content-disposition'], new RegExp(`${created.body.number}-payout.csv`));
      const lines = csv.text.replace('\uFEFF', '').trim().split('\r\n');
      assert.equal(lines[0], 'Batch,Employee code,Employee name,Email,Department,Amount,Currency,Claims,Claim numbers');
      assert.equal(lines.length, created.body.employeeCount + 2); // header + one per employee + total
      assert.match(lines.at(-1)!, new RegExp(`^TOTAL,,,,,${(ready.totalPaise / 100).toFixed(2)},INR,${claimIds.length},`));

      const noRef = await request(app).post(`/api/v1/reimbursements/${created.body.id}/mark-paid`).set(as('anita')).send({ paymentReference: '' });
      assert.equal(noRef.status, 400);
      const paid = await request(app).post(`/api/v1/reimbursements/${created.body.id}/mark-paid`).set(as('anita')).send({ paymentReference: 'UTR123456789012', paidOn: today() });
      assert.equal(paid.status, 200, JSON.stringify(paid.body));
      assert.equal(paid.body.status, 'paid');
      assert.equal(await Claim.countDocuments({ _id: { $in: claimIds }, status: 'REIMBURSED' }), claimIds.length);
      assert.equal(await ClaimEvent.countDocuments({ claimId: { $in: claimIds }, type: 'reimbursed' }), claimIds.length);
      const notes = await Notification.find({ type: 'claim_reimbursed' }).lean();
      assert.equal(notes.length, created.body.employeeCount);
      assert.match(notes[0].body!, /UTR123456789012/);

      // paid is final
      assert.equal((await request(app).post(`/api/v1/reimbursements/${created.body.id}/mark-paid`).set(as('anita')).send({ paymentReference: 'AGAIN123' })).status, 409);
      assert.equal((await request(app).delete(`/api/v1/reimbursements/${created.body.id}`).set(as('anita'))).status, 409);
    });

    it('deleting a draft batch puts its claims back in the list', async () => {
      const claim = await Claim.findOne({ status: 'REIMBURSED' }).lean();
      // make one claim approved-but-unpaid again for this test
      await Claim.updateOne({ _id: claim!._id }, { $set: { status: 'FINANCE_APPROVED' }, $unset: { reimbursementBatchId: 1, reimbursedAt: 1 } });
      const created = await request(app).post('/api/v1/reimbursements').set(as('anita')).send({ claimIds: [String(claim!._id)] });
      assert.equal(created.status, 201);
      await request(app).delete(`/api/v1/reimbursements/${created.body.id}`).set(as('anita')).expect(204);
      assert.equal((await request(app).get('/api/v1/reimbursements/ready').set(as('anita'))).body.claimCount, 1);
    });
  });

  describe('budgets', () => {
    const month = istMonthKey();

    it('summarises budget, spent, committed and remaining per department', async () => {
      const res = await request(app).get(`/api/v1/budgets/summary?month=${month}`).set(as('anita'));
      assert.equal(res.status, 200);
      assert.equal(res.body.canEdit, true);
      assert.equal(res.body.departments.length, 3);
      for (const d of res.body.departments) {
        assert.ok(d.budgetPaise > 0);
        assert.equal(d.remainingPaise, d.budgetPaise - d.spentPaise - d.committedPaise);
      }
    });

    it('shows managers only their own department, read-only', async () => {
      const res = await request(app).get(`/api/v1/budgets/summary?month=${month}`).set(as('rahul'));
      assert.deepEqual(res.body.departments.map((d: { departmentName: string }) => d.departmentName), ['Engineering']);
      assert.equal(res.body.canEdit, false);
      const eng = res.body.departments[0];
      assert.equal((await request(app).put('/api/v1/budgets').set(as('rahul')).send({ departmentId: eng.departmentId, month, amountPaise: 1 })).status, 403);
      assert.equal((await request(app).get(`/api/v1/budgets/summary?month=${month}`).set(as('sneha'))).status, 403);
    });

    it('lets finance set, clear and copy budgets', async () => {
      const sales = await Department.findOne({ code: 'SAL' }).lean();
      const next = new Date(Date.now() + 40 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 7);
      const set = await request(app).put('/api/v1/budgets').set(as('anita')).send({ departmentId: String(sales!._id), month: next, amountPaise: 12_345_00 });
      assert.equal(set.status, 200);
      assert.equal(set.body.departments.find((d: { departmentCode: string }) => d.departmentCode === 'SAL').budgetPaise, 12_345_00);

      const copy = await request(app).post('/api/v1/budgets/copy').set(as('anita')).send({ from: month, to: next });
      assert.equal(copy.body.copied, 2); // Sales already had one for that month
      assert.equal(copy.body.departments.find((d: { departmentCode: string }) => d.departmentCode === 'SAL').budgetPaise, 12_345_00);

      await request(app).put('/api/v1/budgets').set(as('anita')).send({ departmentId: String(sales!._id), month: next, amountPaise: null }).expect(200);
      assert.equal(await Budget.countDocuments({ departmentId: sales!._id, 'period.start': new Date(`${next}-01T00:00:00+05:30`) }), 0);
    });

    it('alerts finance and the department head once at 80% and once at 100%', async () => {
      const eng = await Department.findOne({ code: 'ENG' }).lean();
      const summary = (await request(app).get(`/api/v1/budgets/summary?month=${month}`).set(as('anita'))).body;
      const engRow = summary.departments.find((d: { departmentCode: string }) => d.departmentCode === 'ENG');
      const used = engRow.spentPaise + engRow.committedPaise;
      const before = await Notification.countDocuments({ type: 'budget_alert' });

      // a budget where current use is 90%: one warning
      await request(app).put('/api/v1/budgets').set(as('anita')).send({ departmentId: String(eng!._id), month, amountPaise: Math.ceil(used / 0.9) }).expect(200);
      const warnings = await Notification.find({ type: 'budget_alert' }).sort({ createdAt: -1 }).lean();
      assert.ok(warnings.length > before);
      assert.match(warnings[0].title, /has used 9\d% of its/);
      const recipients = new Set(warnings.slice(0, warnings.length - before).map((x) => String(x.userId)));
      const rahul = await User.findOne({ email: 'rahul.mehta@acme.example' }).lean();
      assert.ok(recipients.has(String(rahul!._id)), 'department head is told');

      // submitting another claim pushes it over 100%: one "over budget" alert, and no repeat warning
      // flights have no amount limit (only a project code), so one bill can be large enough
      const flight = await Category.findOne({ code: 'FLIGHT' }).lean();
      const cab = await Category.findOne({ code: 'CAB' }).lean();
      const r = await request(app).post('/api/v1/receipts').set(as('sneha')).attach('file', Buffer.concat([PNG, Buffer.from(`b${++n}`)]), 'r.png');
      const draft = await request(app).post('/api/v1/claims').set(as('sneha')).send({ title: 'Client visit flights', projectCode: 'ACME-HYD-02', items: [{ categoryId: String(flight!._id), merchant: 'SkyLine Airways', expenseDate: today(), amountPaise: Math.ceil(used * 0.2) + 100, receiptIds: [r.body.id] }] });
      assert.equal(draft.status, 201, JSON.stringify(draft.body));
      const submitted = await request(app).post(`/api/v1/claims/${draft.body.id}/submit`).set(as('sneha'));
      assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
      const over = await Notification.find({ type: 'budget_alert', title: /is over its/ }).lean();
      assert.ok(over.length >= 1);
      const countAfter = await Notification.countDocuments({ type: 'budget_alert' });

      // another submission does not repeat either alert
      const r2 = await request(app).post('/api/v1/receipts').set(as('sneha')).attach('file', Buffer.concat([PNG, Buffer.from(`b${++n}`)]), 'r.png');
      const d2 = await request(app).post('/api/v1/claims').set(as('sneha')).send({ title: 'More cabs', items: [{ categoryId: String(cab!._id), merchant: 'CityRide', expenseDate: today(), amountPaise: 30_000, receiptIds: [r2.body.id] }] });
      const s2 = await request(app).post(`/api/v1/claims/${d2.body.id}/submit`).set(as('sneha'));
      assert.equal(s2.status, 200, JSON.stringify(s2.body));
      assert.equal(await Notification.countDocuments({ type: 'budget_alert' }), countAfter);
    });
  });

  describe('reports', () => {
    const from = new Date(Date.now() - 120 * 86_400_000).toISOString().slice(0, 10);
    const to = today();

    it('summarises approved, paid and pending spend with approval time and policy rate', async () => {
      const res = await request(app).get(`/api/v1/reports/summary?from=${from}&to=${to}`).set(as('anita'));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.ok(res.body.approvedPaise > 0);
      assert.equal(res.body.approvedPaise, res.body.reimbursedPaise + res.body.awaitingPaymentPaise + res.body.cardPaise);
      assert.ok(res.body.cardPaise > 0, "the demo company has company card spend");
      assert.ok(res.body.avgApprovalDays > 0);
      assert.ok(res.body.overLimitPercent >= 0 && res.body.overLimitPercent <= 100);
    });

    it('groups spend by month, category, department, employee and merchant, with consistent totals', async () => {
      const totals: number[] = [];
      for (const g of ['month', 'category', 'department', 'employee']) {
        const res = await request(app).get(`/api/v1/reports/spend?from=${from}&to=${to}&groupBy=${g}`).set(as('anita'));
        assert.equal(res.status, 200);
        assert.ok(res.body.rows.every((r: { label: string }) => r.label && r.label !== 'Unknown'));
        totals.push(res.body.rows.reduce((s: number, r: { totalPaise: number }) => s + r.totalPaise, 0));
      }
      assert.equal(new Set(totals).size, 1, `every grouping should add up to the same total: ${totals}`);
      const months = (await request(app).get(`/api/v1/reports/spend?from=${from}&to=${to}&groupBy=month`).set(as('anita'))).body.rows.map((r: { key: string }) => r.key);
      assert.deepEqual(months, [...months].sort());
      const merchants = await request(app).get(`/api/v1/reports/spend?from=${from}&to=${to}&groupBy=merchant`).set(as('anita'));
      assert.ok(merchants.body.rows.length <= 10);
    });

    it('limits managers to their team', async () => {
      const all = (await request(app).get(`/api/v1/reports/spend?from=${from}&to=${to}&groupBy=employee`).set(as('anita'))).body.rows;
      const team = (await request(app).get(`/api/v1/reports/spend?from=${from}&to=${to}&groupBy=employee`).set(as('rahul'))).body.rows;
      assert.ok(team.length < all.length);
      assert.ok(team.every((r: { label: string }) => ['Rahul Mehta', 'Sneha Iyer', 'Arjun Nair'].includes(r.label)));
      assert.equal((await request(app).get(`/api/v1/reports/summary?from=${from}&to=${to}`).set(as('sneha'))).status, 403);
    });

    it('validates the date range', async () => {
      assert.equal((await request(app).get(`/api/v1/reports/summary?from=${to}&to=${from}`).set(as('anita'))).status, 400);
      assert.equal((await request(app).get('/api/v1/reports/summary?from=2020-01-01&to=2026-12-31').set(as('anita'))).status, 400);
    });

    it('exports a CSV with every grouping', async () => {
      const res = await request(app).get(`/api/v1/reports/spend.csv?from=${from}&to=${to}`).set(as('anita'));
      assert.equal(res.status, 200);
      const text = res.text.replace('\uFEFF', '');
      assert.ok(text.startsWith('Grouped by,Name,Amount (INR),Bills,Claims'));
      for (const g of ['month', 'category', 'department', 'employee', 'merchant']) assert.ok(text.includes(`\r\n${g},`));
    });
  });
});
