/**
 * Corporate card statements: import, automatic and manual matching, and how card bills
 * affect reimbursement, against a real MongoDB (set MONGODB_URI_TEST; CI does).
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../../src/app';
import { connectDb, disconnectDb, pingDb } from '../../src/db/connection';
import { DEFAULT_DEMO_PASSWORD, seedDemo } from '../../src/db/seed-demo';
import { ALL_MODELS, CardTransaction, Category, Claim, Notification, ReimbursementBatch, User } from '../../src/models';
import { backfillClaimTotals } from '../../src/modules/claims/service';

const uri = process.env.MONGODB_URI_TEST;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ffbf1e0005fe02fe0dbd9e6d0000000049454e44ae426082', 'hex');
const istDay = (back = 0) => new Date(Date.now() + 330 * 60_000 - back * 86_400_000).toISOString().slice(0, 10);
const dmy = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`;

describe('corporate card statements (MongoDB)', { skip: !uri && 'set MONGODB_URI_TEST to run' }, () => {
  const dbName = `expense_cards_test_${Date.now()}`;
  let app: Express;
  const tokens: Record<string, string> = {};
  let n = 0;
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const login = async (who: string, email: string) => {
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: DEFAULT_DEMO_PASSWORD });
    assert.equal(res.status, 200);
    tokens[who] = res.body.accessToken;
  };
  const upload = (path: string, who: string, csv: string, name = 'statement.csv') =>
    request(app).post(path).set(as(who)).attach('file', Buffer.from(csv, 'utf8'), { filename: name, contentType: 'text/csv' });
  const statement = (rows: [string, string, string, number][]) =>
    ['Txn Date,Card No,Narration,Ref No,Amount,Dr/Cr', ...rows.map(([date, card, merchant, paise]) => `${dmy(date)},XXXX XXXX XXXX ${card},${merchant},R${++n},${(paise / 100).toFixed(2)},DR`)].join('\n');
  const receipt = async (who: string) => (await request(app).post('/api/v1/receipts').set(as(who)).attach('file', Buffer.concat([PNG, Buffer.from(`c${++n}`)]), 'r.png')).body.id as string;
  const flightClaim = async (who: string, amountPaise: number, date: string, paymentMode = 'corporate_card') => {
    const flight = await Category.findOne({ code: 'FLIGHT' }).lean();
    const res = await request(app).post('/api/v1/claims').set(as(who)).send({
      title: 'Client visit',
      projectCode: 'ACME-HYD-02',
      items: [{ categoryId: String(flight!._id), merchant: 'SkyLine Airways', expenseDate: date, amountPaise, paymentMode, receiptIds: [await receipt(who)] }],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body;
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
      login('rahul', 'rahul.mehta@acme.example'),
      login('sneha', 'sneha.iyer@acme.example'),
      login('arjun', 'arjun.nair@acme.example'),
    ]);
  });

  after(async () => {
    await mongoose.connection.dropDatabase();
    await disconnectDb();
  });

  describe('demo data', () => {
    it('links seeded charges and card bills both ways, and never pays card bills back', async () => {
      const matched = await CardTransaction.find({ status: 'matched' }).lean();
      assert.ok(matched.length > 0);
      for (const t of matched) {
        const claim = await Claim.findById(t.matchedClaimId).lean();
        const item = claim!.items.find((i) => i._id.equals(t.matchedItemId!));
        assert.ok(item?.cardTransactionId?.equals(t._id), 'the bill points back at its charge');
        assert.equal(item!.amountPaise, t.amountPaise);
      }
      const cardOnly = await Claim.find({ reimbursablePaise: 0, status: 'REIMBURSED' }).countDocuments();
      assert.equal(cardOnly, 0, 'a claim paid fully on the card has nothing to reimburse');
      for (const b of await ReimbursementBatch.find().lean()) {
        const claims = await Claim.find({ _id: { $in: b.claimIds } }).lean();
        assert.equal(b.totalPaise, claims.reduce((s, c) => s + c.reimbursablePaise, 0));
      }
    });

    it('summarises unmatched charges per person and unassigned cards for finance', async () => {
      const res = await request(app).get('/api/v1/card-transactions/summary').set(as('anita'));
      assert.equal(res.status, 200);
      assert.ok(res.body.unmatched.count >= 5);
      assert.deepEqual(res.body.unassignedCards.map((c: { cardLast4: string }) => c.cardLast4), ['2290']);
      assert.ok(res.body.holdersWithOpen.length >= 4);
      assert.equal((await request(app).get('/api/v1/card-transactions/summary').set(as('sneha'))).status, 403);
    });
  });

  describe('import', () => {
    it('previews the sample statement, imports it with automatic matches, and ignores a second upload', async () => {
      const sample = await request(app).get('/api/v1/card-transactions/sample.csv').set(as('anita'));
      assert.equal(sample.status, 200);
      const csv = sample.text;

      const preview = await upload('/api/v1/card-transactions/import/preview', 'anita', csv);
      assert.equal(preview.status, 200, JSON.stringify(preview.body));
      assert.equal(preview.body.columns.date, 'Transaction Date');
      assert.deepEqual(preview.body.unknownCards, ['6650']);
      assert.equal(preview.body.skipped.length, 1); // the refund
      assert.equal(await CardTransaction.countDocuments({ cardLast4: '6650' }), 0, 'a preview saves nothing');

      const pendingCardBills = await Claim.countDocuments({ status: { $in: ['SUBMITTED', 'MANAGER_APPROVED', 'FINANCE_APPROVED'] }, items: { $elemMatch: { paymentMode: 'corporate_card', cardTransactionId: null } } });
      const imported = await upload('/api/v1/card-transactions/import', 'anita', csv, 'december.csv');
      assert.equal(imported.status, 201, JSON.stringify(imported.body));
      assert.equal(imported.body.importedCount, preview.body.newCount);
      if (pendingCardBills > 0) assert.ok(imported.body.autoMatchedCount > 0, 'this month’s card bills match automatically');
      assert.deepEqual(imported.body.unknownCards, ['6650']);
      assert.ok(await Notification.exists({ type: 'card_charges' }), 'cardholders are told about charges without a claim');

      const again = await upload('/api/v1/card-transactions/import', 'anita', csv);
      assert.equal(again.body.importedCount, 0);
      assert.equal(again.body.duplicateCount, imported.body.importedCount + imported.body.duplicateCount);
    });

    it('rejects workbooks and files it cannot read, with a helpful message', async () => {
      const xlsx = await request(app).post('/api/v1/card-transactions/import/preview').set(as('anita')).attach('file', Buffer.from('PK\u0003\u0004xxxx'), 'statement.xlsx');
      assert.equal(xlsx.status, 415);
      assert.match(xlsx.body.error.message, /Save it as CSV/);
      const bad = await upload('/api/v1/card-transactions/import/preview', 'anita', 'name,value\na,1');
      assert.equal(bad.status, 422);
      assert.equal(bad.body.error.code, 'BAD_STATEMENT');
    });

    it('lets finance give an unknown card to someone, which assigns its charges', async () => {
      const arjun = await User.findOne({ email: 'arjun.nair@acme.example' }).lean();
      const res = await request(app).post('/api/v1/card-transactions/assign-card').set(as('anita')).send({ cardLast4: '2290', userId: String(arjun!._id) });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.assigned, 1);
      assert.deepEqual((await User.findById(arjun!._id).lean())!.cardLast4s, ['2290']);
      const taken = await request(app).post('/api/v1/card-transactions/assign-card').set(as('anita')).send({ cardLast4: '4021', userId: String(arjun!._id) });
      assert.equal(taken.status, 409);
      assert.match(taken.body.error.message, /Rahul Mehta/);
    });
  });

  describe('matching', () => {
    it('matches a charge when the cardholder submits the claim, and keeps card bills out of reimbursement', async () => {
      const date = istDay(2);
      await upload('/api/v1/card-transactions/import', 'anita', statement([[date, '3186', 'SKYLINE AIRWAYS WEB', 777_700]]));
      const txn = await CardTransaction.findOne({ amountPaise: 777_700 }).lean();
      assert.equal(txn!.status, 'unmatched');

      const mine = await request(app).get('/api/v1/card-transactions/mine?status=unmatched').set(as('sneha'));
      assert.ok(mine.body.items.some((t: { id: string }) => t.id === String(txn!._id)));
      assert.ok(mine.body.items.every((t: { cardLast4: string }) => t.cardLast4 === '3186'), 'people only see their own card');

      const claim = await flightClaim('sneha', 777_700, date);
      assert.equal(claim.reimbursablePaise, 0);
      assert.equal(claim.cardPaise, 777_700);
      const sub = await request(app).post(`/api/v1/claims/${claim.id}/submit`).set(as('sneha'));
      assert.equal(sub.status, 200, JSON.stringify(sub.body));

      const after = await CardTransaction.findById(txn!._id).lean();
      assert.equal(after!.status, 'matched');
      assert.equal(after!.matchedBy, 'auto');
      const detail = await request(app).get(`/api/v1/claims/${claim.id}`).set(as('sneha'));
      assert.equal(detail.body.items[0].card.cardLast4, '3186');
      assert.ok(detail.body.events.some((e: { type: string }) => e.type === 'card_matched'));

      // approved all the way: nothing to pay out, so it is not in "ready to pay"
      assert.equal((await request(app).post(`/api/v1/claims/${claim.id}/approve`).set(as('rahul')).send({})).status, 200);
      assert.equal((await request(app).post(`/api/v1/claims/${claim.id}/approve`).set(as('anita')).send({})).status, 200);
      const ready = await request(app).get('/api/v1/reimbursements/ready').set(as('anita'));
      assert.ok(!ready.body.groups.some((g: { claims: { id: string }[] }) => g.claims.some((c) => c.id === claim.id)));
    });

    it('releases the charge when a returned claim’s card bill is changed', async () => {
      const date = istDay(3);
      await upload('/api/v1/card-transactions/import', 'anita', statement([[date, '3186', 'BLUEJET AIR', 555_500]]));
      const claim = await flightClaim('sneha', 555_500, date);
      await request(app).post(`/api/v1/claims/${claim.id}/submit`).set(as('sneha')).expect(200);
      const txn = await CardTransaction.findOne({ amountPaise: 555_500 }).lean();
      assert.equal(txn!.status, 'matched');

      await request(app).post(`/api/v1/claims/${claim.id}/return`).set(as('rahul')).send({ comment: 'Add the boarding pass' }).expect(200);
      assert.equal((await CardTransaction.findById(txn!._id).lean())!.status, 'matched', 'a returned claim keeps its links');

      const current = (await request(app).get(`/api/v1/claims/${claim.id}`).set(as('sneha'))).body;
      const items = current.items.map((i: { id: string; categoryId: string; merchant: string; receipts: { id: string }[] }) => ({
        _id: i.id, categoryId: i.categoryId, merchant: i.merchant, expenseDate: date, amountPaise: 560_000, paymentMode: 'corporate_card', receiptIds: i.receipts.map((r) => r.id),
      }));
      const upd = await request(app).put(`/api/v1/claims/${claim.id}`).set(as('sneha')).send({ title: current.title, projectCode: current.projectCode, items });
      assert.equal(upd.status, 200, JSON.stringify(upd.body));
      assert.equal(upd.body.totalPaise, 560_000, 'the total follows the edited bill');
      const released = await CardTransaction.findById(txn!._id).lean();
      assert.equal(released!.status, 'unmatched');
      const stored = await Claim.findById(claim.id).lean();
      assert.equal(stored!.items[0].cardTransactionId ?? null, null);
    });

    it('lets finance match, unmatch, ignore and restore by hand, with the rules enforced', async () => {
      const date = istDay(5);
      await upload('/api/v1/card-transactions/import', 'anita', statement([[date, '3186', 'LAKEVIEW SUITES', 410_000]]));
      const txn = await CardTransaction.findOne({ amountPaise: 410_000 }).lean();
      // the bill was entered as ₹4,000 (the charge has a ₹100 fee): suggested, not matched automatically
      const claim = await flightClaim('sneha', 400_000, date);
      await request(app).post(`/api/v1/claims/${claim.id}/submit`).set(as('sneha')).expect(200);
      assert.equal((await CardTransaction.findById(txn!._id).lean())!.status, 'unmatched');

      const cands = await request(app).get(`/api/v1/card-transactions/${txn!._id}/candidates`).set(as('anita'));
      const top = cands.body.matchable[0];
      assert.equal(top.claimId, claim.id);
      assert.equal(top.exactAmount, false);

      // someone else's claim can't take Sneha's charge
      const arjunClaim = await flightClaim('arjun', 410_000, date);
      await request(app).post(`/api/v1/claims/${arjunClaim.id}/submit`).set(as('arjun')).expect(200);
      const wrong = await request(app).post(`/api/v1/card-transactions/${txn!._id}/match`).set(as('anita')).send({ claimId: arjunClaim.id, itemId: arjunClaim.items[0].id });
      assert.equal(wrong.status, 409);
      assert.equal(wrong.body.error.code, 'WRONG_PERSON');

      const m = await request(app).post(`/api/v1/card-transactions/${txn!._id}/match`).set(as('anita')).send({ claimId: claim.id, itemId: top.itemId });
      assert.equal(m.status, 200, JSON.stringify(m.body));
      assert.equal(m.body.match.by, 'manual');
      assert.equal(m.body.match.claimNumber, claim.number);
      const twice = await request(app).post(`/api/v1/card-transactions/${txn!._id}/match`).set(as('anita')).send({ claimId: claim.id, itemId: top.itemId });
      assert.equal(twice.status, 409);

      assert.equal((await request(app).post(`/api/v1/card-transactions/${txn!._id}/ignore`).set(as('anita')).send({ reason: 'Personal' })).status, 409, 'matched charges must be unmatched first');
      const un = await request(app).post(`/api/v1/card-transactions/${txn!._id}/unmatch`).set(as('anita'));
      assert.equal(un.body.status, 'unmatched');
      assert.equal((await Claim.findById(claim.id).lean())!.items[0].cardTransactionId ?? null, null);

      assert.equal((await request(app).post(`/api/v1/card-transactions/${txn!._id}/ignore`).set(as('anita')).send({ reason: '' })).status, 400);
      const ig = await request(app).post(`/api/v1/card-transactions/${txn!._id}/ignore`).set(as('anita')).send({ reason: 'Hotel deposit, refunded next day' });
      assert.equal(ig.body.status, 'ignored');
      const rs = await request(app).post(`/api/v1/card-transactions/${txn!._id}/restore`).set(as('anita'));
      assert.equal(rs.body.status, 'unmatched');

      assert.equal((await request(app).post(`/api/v1/card-transactions/${txn!._id}/match`).set(as('sneha')).send({ claimId: claim.id, itemId: top.itemId })).status, 403);
    });

    it('releases a rejected claim’s charges and sends reminders at most once a day', async () => {
      const date = istDay(1);
      await upload('/api/v1/card-transactions/import', 'anita', statement([[date, '3186', 'INDIFLY', 333_300]]));
      const claim = await flightClaim('sneha', 333_300, date);
      await request(app).post(`/api/v1/claims/${claim.id}/submit`).set(as('sneha')).expect(200);
      const txn = await CardTransaction.findOne({ amountPaise: 333_300 }).lean();
      assert.equal(txn!.status, 'matched');
      await request(app).post(`/api/v1/claims/${claim.id}/reject`).set(as('rahul')).send({ comment: 'Trip was cancelled' }).expect(200);
      assert.equal((await CardTransaction.findById(txn!._id).lean())!.status, 'unmatched');

      const first = await request(app).post('/api/v1/card-transactions/remind').set(as('anita')).send({});
      assert.ok(first.body.reminded >= 1);
      const second = await request(app).post('/api/v1/card-transactions/remind').set(as('anita')).send({});
      assert.equal(second.body.reminded, 0);
    });
  });

  describe('my claims list', () => {
    it('leaves claims paid fully on the card out of "Open" and counts only own money as owed', async () => {
      const rahul = await User.findOne({ email: 'rahul.mehta@acme.example' }).lean();
      const all = await Claim.find({ employeeId: rahul!._id }).lean();
      const res = await request(app).get('/api/v1/claims?pageSize=100').set(as('rahul'));
      const fa = res.body.byStatus.FINANCE_APPROVED;
      const approved = all.filter((c) => c.status === 'FINANCE_APPROVED');
      assert.equal(fa.reimbursablePaise, approved.reduce((s, c) => s + c.reimbursablePaise, 0));
      assert.equal(fa.cardOnly, approved.filter((c) => c.reimbursablePaise === 0).length);
      const open = await request(app).get('/api/v1/claims?status=OPEN&pageSize=100').set(as('rahul'));
      assert.ok(open.body.items.every((c: { status: string; reimbursablePaise: number }) => !(c.status === 'FINANCE_APPROVED' && c.reimbursablePaise === 0)));
    });
  });

  describe('start-up backfill', () => {
    it('fills in missing reimbursable totals and repairs stale totals, once', async () => {
      const claim = await Claim.findOne({ 'items.paymentMode': 'corporate_card', 'items.1': { $exists: true } }).lean();
      assert.ok(claim, 'the seed has a claim with several bills including a card bill');
      await Claim.collection.updateOne({ _id: claim!._id }, { $unset: { reimbursablePaise: '' }, $set: { totalPaise: 1 } });
      await backfillClaimTotals();
      const fixed = await Claim.findById(claim!._id).lean();
      assert.equal(fixed!.totalPaise, claim!.items.reduce((s, i) => s + i.amountPaise, 0));
      assert.equal(fixed!.reimbursablePaise, claim!.reimbursablePaise);
      await backfillClaimTotals(); // idempotent
      assert.equal((await Claim.findById(claim!._id).lean())!.reimbursablePaise, claim!.reimbursablePaise);
    });
  });

  describe('reports', () => {
    it('splits approved spend into reimbursed, awaiting payment and company card', async () => {
      const from = istDay(120);
      const res = await request(app).get(`/api/v1/reports/summary?from=${from}&to=${istDay()}`).set(as('anita'));
      assert.equal(res.body.approvedPaise, res.body.reimbursedPaise + res.body.awaitingPaymentPaise + res.body.cardPaise);
      assert.ok(res.body.cardPaise > 0);
    });
  });
});
