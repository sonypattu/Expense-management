/**
 * Integration tests against a real MongoDB (CI starts one; locally set MONGODB_URI_TEST).
 * Each run uses a fresh, uniquely named database and drops it afterwards.
 *
 * Runs on Node's built-in test runner (npm run test:integration), not Jest: the MongoDB
 * driver's connection handshake fails inside Jest's module sandbox.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { connectDb, disconnectDb, pingDb } from '../../src/db/connection';
import { seedDemo, DEMO_ORG_SLUG, DEFAULT_DEMO_PASSWORD } from '../../src/db/seed-demo';
import { ALL_MODELS, Budget, Category, Claim, ClaimEvent, Organization, User } from '../../src/models';
import { evaluateClaim, hasHardViolation } from '../../src/modules/policy/evaluate';
import bcrypt from 'bcryptjs';

const uri = process.env.MONGODB_URI_TEST;
const NOW = new Date('2026-12-18T10:00:00+05:30');

describe('demo seed (MongoDB)', { skip: !uri && 'set MONGODB_URI_TEST to run' }, () => {
  const dbName = `expense_test_${Date.now()}`;

  before(async () => {
    await connectDb({ uri: uri!, dbName });
    await Promise.all(ALL_MODELS.map((m) => m.syncIndexes()));
  });

  after(async () => {
    await mongoose.connection.dropDatabase();
    await disconnectDb();
  });

  it('pings the database', async () => {
    await pingDb();
  });

  it('creates a complete demo company', async () => {
    const result = await seedDemo({ now: NOW });
    assert.equal(result.created, true);
    assert.equal(result.counts.users, 8);
    assert.ok(result.counts.claims > 40);

    const org = await Organization.findOne({ slug: DEMO_ORG_SLUG });
    assert.equal(org?.isDemo, true);
    assert.equal(await Category.countDocuments({ orgId: org!._id }), 10);
    assert.equal(await Budget.countDocuments({ orgId: org!._id }), 12);
  });

  it('is idempotent unless reset is requested', async () => {
    const before = await Claim.countDocuments();
    assert.equal((await seedDemo({ now: NOW })).created, false);
    assert.equal(await Claim.countDocuments(), before);

    const again = await seedDemo({ now: NOW, reset: true });
    assert.equal(again.created, true);
    assert.equal(await Organization.countDocuments({ slug: DEMO_ORG_SLUG }), 1);
    assert.equal(await Claim.countDocuments(), before); // deterministic data
  });

  it('covers every active workflow state', async () => {
    const statuses = await Claim.distinct('status');
    for (const s of ['DRAFT', 'SUBMITTED', 'MANAGER_APPROVED', 'FINANCE_APPROVED', 'REIMBURSED', 'RETURNED', 'REJECTED']) {
      assert.ok((statuses as string[]).includes(s), `missing status ${s}`);
    }
  });

  it('keeps claims consistent with the workflow rules', async () => {
    const claims = await Claim.find().lean();
    const users = new Map((await User.find().lean()).map((u) => [String(u._id), u]));
    for (const c of claims) {
      // totals match items, amounts are whole paise
      assert.equal(c.totalPaise, c.items.reduce((s, i) => s + i.amountPaise, 0));
      for (const i of c.items) assert.ok(Number.isInteger(i.amountPaise));
      // nobody approves their own claim
      for (const a of c.approvals) assert.notEqual(String(a.approverId), String(c.employeeId));
      // claims with hard violations never leave DRAFT
      const hard = c.items.some((i) => i.violations.some((v) => v.severity === 'hard'));
      if (hard) assert.equal(c.status, 'DRAFT');
      // pending claims have an approver; finished ones don't
      if (c.status === 'SUBMITTED' || c.status === 'MANAGER_APPROVED') assert.ok(c.currentApproverId);
      if (c.status === 'MANAGER_APPROVED') assert.ok(users.get(String(c.currentApproverId))?.roles.includes('finance'));
      // nothing in the future
      assert.ok(new Date(c.createdAt!).getTime() <= NOW.getTime());
    }
  });

  it('records an audit trail that ends in the claim status', async () => {
    const claims = await Claim.find({ status: { $ne: 'DRAFT' } }).lean();
    for (const c of claims.slice(0, 25)) {
      const events = await ClaimEvent.find({ claimId: c._id }).sort({ at: 1 }).lean();
      assert.equal(events[0].type, 'created');
      assert.equal(events[events.length - 1].toStatus, c.status);
    }
  });

  it('stores violations that the policy engine reproduces', async () => {
    const cats = await Category.find().lean();
    const map = new Map(cats.map((c) => [String(c._id), { id: String(c._id), name: c.name, policy: c.policy }]));
    const flagged = await Claim.find({ 'items.violations.0': { $exists: true }, status: 'DRAFT' }).lean();
    for (const c of flagged) {
      const result = evaluateClaim(
        { projectCode: c.projectCode, items: c.items.map((i) => ({ categoryId: String(i.categoryId), amountPaise: i.amountPaise, expenseDate: i.expenseDate, receiptCount: i.receiptIds.length })) },
        map,
        [],
        new Date(c.createdAt!.getTime() + 24 * 3600 * 1000),
      );
      const storedHard = c.items.some((i) => i.violations.some((v) => v.severity === 'hard'));
      if (storedHard) assert.equal(hasHardViolation(result), true);
    }
  });

  it('stores hashed demo passwords that verify', async () => {
    const anita = await User.findOne({ email: 'anita.rao@acme.example' }).select('+passwordHash');
    assert.match(anita?.passwordHash ?? '', /^\$2[aby]\$12\$/);
    assert.equal(await bcrypt.compare(DEFAULT_DEMO_PASSWORD, anita!.passwordHash!), true);
    assert.ok(!JSON.stringify(anita!.toJSON()).includes('passwordHash'));
  });

  it('enforces unique emails per organisation', async () => {
    const anita = await User.findOne({ email: 'anita.rao@acme.example' }).lean();
    await assert.rejects(
      User.create({ orgId: anita!.orgId, email: 'ANITA.RAO@acme.example', name: 'Dup', departmentId: anita!.departmentId }),
      /duplicate key/,
    );
  });

  it('rejects fractional paise', async () => {
    const c = await Claim.findOne().lean();
    const bad = new Claim({ ...c, _id: undefined, number: 'EXP-TEST-1', items: [{ ...c!.items[0], _id: undefined, amountPaise: 10.5 }] });
    await assert.rejects(bad.validate(), /whole number of paise/);
  });
});
