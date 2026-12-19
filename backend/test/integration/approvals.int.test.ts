/**
 * Approval workflow, inbox and notifications against a real MongoDB (set MONGODB_URI_TEST; CI does).
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../../src/app';
import { connectDb, disconnectDb, pingDb } from '../../src/db/connection';
import { DEFAULT_DEMO_PASSWORD, seedDemo } from '../../src/db/seed-demo';
import { ALL_MODELS, Category, Claim, ClaimEvent, Notification, User } from '../../src/models';
import { backfillCurrentLevel } from '../../src/modules/approvals/service';

const uri = process.env.MONGODB_URI_TEST;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ffbf1e0005fe02fe0dbd9e6d0000000049454e44ae426082', 'hex');
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

describe('approvals and notifications (MongoDB)', { skip: !uri && 'set MONGODB_URI_TEST to run' }, () => {
  const dbName = `expense_approvals_test_${Date.now()}`;
  let app: Express;
  const tokens: Record<string, string> = {};
  let cat: Record<string, string>;
  let n = 0;

  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const login = async (who: string, email: string) => {
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: DEFAULT_DEMO_PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.accessToken;
  };
  /** Creates and submits a compliant claim for `who`; returns its id. */
  const submitted = async (who: string, amountPaise = 45_000) => {
    const receipt = await request(app).post('/api/v1/receipts').set(as(who)).attach('file', Buffer.concat([PNG, Buffer.from(`r${++n}`)]), 'r.png');
    const draft = await request(app)
      .post('/api/v1/claims')
      .set(as(who))
      .send({ title: `Cab ${n}`, items: [{ categoryId: cat.CAB, merchant: 'CityRide Cabs', expenseDate: today(), amountPaise, receiptIds: [receipt.body.id] }] });
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    const res = await request(app).post(`/api/v1/claims/${draft.body.id}/submit`).set(as(who));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return draft.body.id as string;
  };
  const inboxIds = async (who: string) => (await request(app).get('/api/v1/approvals/inbox').set(as(who))).body.items.map((c: { id: string }) => c.id);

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
      login('sneha', 'sneha.iyer@acme.example'),
      login('arjun', 'arjun.nair@acme.example'),
      login('rahul', 'rahul.mehta@acme.example'),
      login('kavya', 'kavya.reddy@acme.example'),
      login('anita', 'anita.rao@acme.example'),
      login('deepak', 'deepak.kumar@acme.example'),
    ]);
    cat = Object.fromEntries((await Category.find().lean()).map((c) => [c.code, String(c._id)]));
  });

  after(async () => {
    await mongoose.connection.dropDatabase();
    await disconnectDb();
  });

  it('seeded pending claims have an approval step', async () => {
    assert.equal(await Claim.countDocuments({ status: { $in: ['SUBMITTED', 'MANAGER_APPROVED'] }, currentLevel: { $exists: false } }), 0);
  });

  it('backfills the approval step for older data', async () => {
    const c = await Claim.findOne({ status: 'SUBMITTED', currentLevel: 'manager' }).lean();
    await Claim.updateOne({ _id: c!._id }, { $unset: { currentLevel: 1 } });
    await backfillCurrentLevel();
    assert.equal((await Claim.findById(c!._id).lean())!.currentLevel, 'manager');
  });

  it('runs the full path: employee → manager → finance, with history and notifications', async () => {
    const id = await submitted('sneha');
    // Rahul is notified and sees it; Kavya (another team) does not
    assert.ok((await inboxIds('rahul')).includes(id));
    assert.ok(!(await inboxIds('kavya')).includes(id));
    assert.ok(await Notification.exists({ claimId: id, type: 'approval_requested', userId: (await User.findOne({ email: 'rahul.mehta@acme.example' }))!._id }));

    const viewByRahul = await request(app).get(`/api/v1/claims/${id}`).set(as('rahul'));
    assert.deepEqual(viewByRahul.body.myActions, ['approve', 'return', 'reject']);
    const viewBySneha = await request(app).get(`/api/v1/claims/${id}`).set(as('sneha'));
    assert.deepEqual(viewBySneha.body.myActions, []);

    const approved = await request(app).post(`/api/v1/claims/${id}/approve`).set(as('rahul')).send({ comment: 'OK' });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(approved.body.status, 'MANAGER_APPROVED');
    assert.equal(approved.body.currentLevel, 'finance');
    assert.ok(!(await inboxIds('rahul')).includes(id));
    // both finance users see it in the shared queue
    assert.ok((await inboxIds('anita')).includes(id));
    assert.ok((await inboxIds('deepak')).includes(id));

    const final = await request(app).post(`/api/v1/claims/${id}/approve`).set(as('deepak'));
    assert.equal(final.status, 200, JSON.stringify(final.body));
    assert.equal(final.body.status, 'FINANCE_APPROVED');
    assert.equal(final.body.currentApprover, null);
    assert.deepEqual(final.body.events.map((e: { type: string }) => e.type), ['created', 'submitted', 'approved', 'approved']);
    assert.deepEqual(final.body.approvals.map((a: { level: string; approver: { name: string } }) => `${a.level}:${a.approver.name}`), ['manager:Rahul Mehta', 'finance:Deepak Kumar']);
    assert.ok(!(await inboxIds('anita')).includes(id));

    const notes = await request(app).get('/api/v1/notifications').set(as('sneha'));
    assert.ok(notes.body.unread >= 2);
    assert.deepEqual(
      notes.body.items.filter((x: { link: string }) => x.link === `/claims/${id}`).map((x: { type: string }) => x.type),
      ['claim_finance_approved', 'claim_approved'],
    );
  });

  it('requires a comment to return or reject, and lets the employee fix and resubmit', async () => {
    const id = await submitted('arjun');
    const noComment = await request(app).post(`/api/v1/claims/${id}/return`).set(as('rahul')).send({});
    assert.equal(noComment.status, 400);

    const returned = await request(app).post(`/api/v1/claims/${id}/return`).set(as('rahul')).send({ comment: 'Attach the itemised bill' });
    assert.equal(returned.body.status, 'RETURNED');
    const note = await Notification.findOne({ claimId: id, type: 'claim_returned' }).lean();
    assert.match(note!.body!, /Attach the itemised bill/);

    // employee edits and resubmits; it goes back to the manager
    const detail = (await request(app).get(`/api/v1/claims/${id}`).set(as('arjun'))).body;
    const items = detail.items.map((i: { id: string; categoryId: string; merchant: string; expenseDate: string; amountPaise: number; receipts: { id: string }[] }) => ({
      _id: i.id, categoryId: i.categoryId, merchant: i.merchant, expenseDate: new Date(i.expenseDate).toISOString().slice(0, 10), amountPaise: i.amountPaise, receiptIds: i.receipts.map((r) => r.id), description: 'itemised bill attached',
    }));
    await request(app).put(`/api/v1/claims/${id}`).set(as('arjun')).send({ title: detail.title, items }).expect(200);
    const again = await request(app).post(`/api/v1/claims/${id}/submit`).set(as('arjun'));
    assert.equal(again.body.status, 'SUBMITTED');
    assert.equal(again.body.currentApprover.name, 'Rahul Mehta');
    assert.ok((await inboxIds('rahul')).includes(id));
  });

  it('rejects with a reason and notifies the employee', async () => {
    const id = await submitted('sneha');
    const res = await request(app).post(`/api/v1/claims/${id}/reject`).set(as('rahul')).send({ comment: 'Personal travel' });
    assert.equal(res.body.status, 'REJECTED');
    assert.ok(await Notification.exists({ claimId: id, type: 'claim_rejected' }));
    assert.equal((await request(app).post(`/api/v1/claims/${id}/approve`).set(as('anita'))).status, 409);
  });

  it('does not let people act out of turn', async () => {
    const id = await submitted('sneha');
    // finance cannot skip the manager step
    assert.equal((await request(app).post(`/api/v1/claims/${id}/approve`).set(as('anita'))).status, 409);
    // a manager from another team cannot even see it
    assert.equal((await request(app).post(`/api/v1/claims/${id}/approve`).set(as('kavya'))).status, 404);
    // the employee cannot approve their own claim
    const own = await request(app).post(`/api/v1/claims/${id}/approve`).set(as('sneha'));
    assert.equal(own.status, 409);
    assert.match(own.body.error.message, /your own claim/);
    // only one of two simultaneous decisions wins
    const [a, b] = await Promise.all([
      request(app).post(`/api/v1/claims/${id}/approve`).set(as('rahul')),
      request(app).post(`/api/v1/claims/${id}/reject`).set(as('rahul')).send({ comment: 'no' }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal(await ClaimEvent.countDocuments({ claimId: id, type: { $in: ['approved', 'rejected'] } }), 1);
  });

  it('applies the four-eyes rule at the finance step', async () => {
    // give Rahul the finance role too: he may approve as manager but not also give the final approval
    const anitaToken = tokens.anita;
    const rahul = await User.findOne({ email: 'rahul.mehta@acme.example' }).lean();
    await request(app).patch(`/api/v1/users/${rahul!._id}`).set({ Authorization: `Bearer ${anitaToken}` }).send({ roles: ['employee', 'manager', 'finance'] }).expect(200);
    await login('rahul', 'rahul.mehta@acme.example'); // new roles apply at next sign-in

    const id = await submitted('sneha');
    await request(app).post(`/api/v1/claims/${id}/approve`).set(as('rahul')).expect(200);
    assert.ok(!(await inboxIds('rahul')).includes(id));
    const second = await request(app).post(`/api/v1/claims/${id}/approve`).set(as('rahul'));
    assert.equal(second.status, 409);
    assert.match(second.body.error.message, /another finance user/);

    await request(app).patch(`/api/v1/users/${rahul!._id}`).set({ Authorization: `Bearer ${anitaToken}` }).send({ roles: ['employee', 'manager'] }).expect(200);
    await login('rahul', 'rahul.mehta@acme.example');
  });

  it('re-checks policy before approving', async () => {
    const id = await submitted('arjun', 45_000);
    // finance blocks the category after submission
    await request(app).patch(`/api/v1/categories/${cat.CAB}`).set(as('anita')).send({ policy: { blocked: true } }).expect(200);
    const res = await request(app).post(`/api/v1/claims/${id}/approve`).set(as('rahul'));
    assert.equal(res.status, 422);
    assert.equal((await Claim.findById(id).lean())!.status, 'SUBMITTED');
    await request(app).patch(`/api/v1/categories/${cat.CAB}`).set(as('anita')).send({ policy: { blocked: false } }).expect(200);
  });

  it('bulk-approves and reports each result', async () => {
    const ids = [await submitted('sneha'), await submitted('arjun')];
    const kavyaTeamClaim = (await Claim.findOne({ status: 'SUBMITTED', currentLevel: 'manager', currentApproverId: (await User.findOne({ email: 'kavya.reddy@acme.example' }))!._id }).lean())!;
    const res = await request(app)
      .post('/api/v1/approvals/bulk-approve')
      .set(as('rahul'))
      .send({ claimIds: [...ids, String(kavyaTeamClaim._id)] });
    assert.equal(res.status, 200);
    assert.equal(res.body.approved, 2);
    assert.equal(res.body.failed, 1);
    assert.equal(res.body.results.find((r: { id: string }) => r.id === String(kavyaTeamClaim._id)).ok, false);
  });

  it('lists what I decided, newest first', async () => {
    const res = await request(app).get('/api/v1/approvals/history').set(as('rahul'));
    assert.equal(res.status, 200);
    assert.ok(res.body.items.length >= 5);
    const times = res.body.items.map((c: { myDecision: { at: string } }) => new Date(c.myDecision.at).getTime());
    assert.deepEqual(times, [...times].sort((a, b) => b - a));
  });

  it('employees have no approvals inbox', async () => {
    assert.equal((await request(app).get('/api/v1/approvals/inbox').set(as('sneha'))).status, 403);
  });

  it('marks notifications as read', async () => {
    const before = await request(app).get('/api/v1/notifications').set(as('sneha'));
    const first = before.body.items.find((x: { read: boolean }) => !x.read);
    await request(app).post(`/api/v1/notifications/${first.id}/read`).set(as('sneha')).expect(204);
    const mid = await request(app).get('/api/v1/notifications').set(as('sneha'));
    assert.equal(mid.body.unread, before.body.unread - 1);
    // cannot touch someone else's notification
    assert.equal((await request(app).post(`/api/v1/notifications/${first.id}/read`).set(as('arjun'))).status, 404);
    await request(app).post('/api/v1/notifications/read-all').set(as('sneha')).expect(204);
    assert.equal((await request(app).get('/api/v1/notifications').set(as('sneha'))).body.unread, 0);
  });

  it('tells the approver when a claim is withdrawn', async () => {
    const id = await submitted('sneha');
    await request(app).post(`/api/v1/claims/${id}/cancel`).set(as('sneha')).expect(200);
    assert.ok(await Notification.exists({ claimId: id, type: 'claim_withdrawn' }));
    assert.ok(!(await inboxIds('rahul')).includes(id));
  });
});
