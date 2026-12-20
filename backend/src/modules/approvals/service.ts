import { Types } from 'mongoose';
import type { AuthContext } from '../../middleware/auth';
import { AppError } from '../../middleware/errors';
import { Claim, ClaimEvent, Department, User, type ClaimStatus } from '../../models';
import { evaluateClaim } from '../policy/evaluate';
import { categoryMap, claimSummary, limitHistory, loadClaim } from '../claims/service';
import { claimLabel, financeUserIds, notify } from '../notifications/service';
import { PENDING, canDecide, levelOf, type Level } from './rules';
import { releaseForClaim } from '../cards/service';

export { canDecide, levelOf } from './rules';

export type Decision = 'approve' | 'reject' | 'return';
type ClaimLean = Awaited<ReturnType<typeof loadClaim>>;

export async function decide(orgId: Types.ObjectId, actor: AuthContext, id: Types.ObjectId, decision: Decision, comment: string, now = new Date()) {
  const claim = await loadClaim(orgId, id);
  const check = canDecide(actor, claim);
  if (!check.ok) throw new AppError(409, 'CANNOT_DECIDE', check.reason);
  const level = check.level;
  if ((decision === 'reject' || decision === 'return') && !comment.trim()) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Tell the employee why', { comment: decision === 'return' ? 'Say what needs to change' : 'Give a reason for rejecting' });
  }
  const actorId = new Types.ObjectId(actor.userId);

  let to: ClaimStatus;
  let set: Record<string, unknown> = {};
  let unset: Record<string, 1> = {};

  if (decision === 'approve') {
    // Policy may have changed since submission: re-check, with bill ages measured at submission time.
    const cats = await categoryMap(orgId);
    const violations = evaluateClaim(
      {
        projectCode: claim.projectCode,
        items: claim.items.map((i) => ({ categoryId: String(i.categoryId), amountPaise: i.amountPaise, expenseDate: i.expenseDate, receiptCount: i.receiptIds.length })),
      },
      cats,
      await limitHistory(orgId, claim.employeeId, claim._id),
      claim.submittedAt ?? now,
    );
    const items = claim.items.map((i, idx) => ({ ...i, violations: violations[idx] }));
    if (violations.some((vs) => vs.some((v) => v.severity === 'hard'))) {
      await Claim.updateOne({ _id: id, orgId }, { $set: { items } });
      throw new AppError(422, 'POLICY_VIOLATION', 'This claim now breaks a policy rule (shown on the bill). Return it to the employee to fix.');
    }
    set.items = items;
    if (level === 'manager') {
      to = 'MANAGER_APPROVED';
      const finance = await financeUserIds(orgId, [claim.employeeId, actorId]);
      if (!finance.length) {
        throw new AppError(409, 'NO_APPROVER', 'Nobody else with the finance role can give the final approval. Ask an admin to give someone the finance role.');
      }
      set = { ...set, status: to, currentLevel: 'finance', currentApproverId: finance[0] };
    } else {
      to = 'FINANCE_APPROVED';
      set = { ...set, status: to };
      unset = { currentLevel: 1, currentApproverId: 1 };
    }
  } else {
    to = decision === 'reject' ? 'REJECTED' : 'RETURNED';
    set = { status: to };
    unset = { currentLevel: 1, currentApproverId: 1 };
  }

  const approval = { level, approverId: actorId, decision: decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'returned', comment: comment.trim() || undefined, at: now };
  // Only one decision can win if two people act at the same moment.
  const updated = await Claim.findOneAndUpdate(
    { _id: id, orgId, status: claim.status, ...(claim.currentLevel ? { currentLevel: claim.currentLevel } : {}) },
    { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}), $push: { approvals: approval } },
    { new: true },
  ).lean();
  if (!updated) throw new AppError(409, 'CANNOT_DECIDE', 'Someone else just decided on this claim; reload to see the latest');

  await ClaimEvent.create({
    orgId,
    claimId: id,
    actorId,
    type: decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'returned',
    fromStatus: claim.status,
    toStatus: to,
    comment: comment.trim() || undefined,
    at: now,
  });
  if (decision === 'reject') await releaseForClaim(orgId, id, actorId, 'the claim was rejected');
  await notifyDecision(orgId, updated, actor, decision, level, comment.trim());
  return updated;
}

async function notifyDecision(orgId: Types.ObjectId, claim: ClaimLean, actor: AuthContext, decision: Decision, level: Level, comment: string) {
  const actorName = (await User.findById(actor.userId, { name: 1 }).lean())?.name ?? 'Your approver';
  const label = claimLabel(claim);
  if (decision === 'approve' && level === 'manager') {
    const employee = await User.findById(claim.employeeId, { name: 1 }).lean();
    await notify(orgId, [claim.employeeId], { type: 'claim_approved', title: `${actorName} approved your claim`, body: `${label} is now with finance.`, claimId: claim._id });
    await notify(orgId, await financeUserIds(orgId, [claim.employeeId, actor.userId]), {
      type: 'approval_requested',
      title: `${employee?.name ?? 'An employee'}'s claim needs final approval`,
      body: `${label}, approved by ${actorName}.`,
      claimId: claim._id,
    });
  } else if (decision === 'approve') {
    await notify(orgId, [claim.employeeId], { type: 'claim_finance_approved', title: 'Your claim is approved for reimbursement', body: `${actorName} gave the final approval for ${label}.`, claimId: claim._id });
  } else if (decision === 'return') {
    await notify(orgId, [claim.employeeId], { type: 'claim_returned', title: `${actorName} returned your claim for changes`, body: `${label}: “${comment}”`, claimId: claim._id });
  } else {
    await notify(orgId, [claim.employeeId], { type: 'claim_rejected', title: `${actorName} rejected your claim`, body: `${label}: “${comment}”`, claimId: claim._id });
  }
}

// ---------- read models ----------

/** Claims the user can decide on now: their own manager queue plus, for finance users, the shared finance queue. */
export async function inbox(orgId: Types.ObjectId, actor: AuthContext) {
  const me = new Types.ObjectId(actor.userId);
  const or: Record<string, unknown>[] = [{ status: 'SUBMITTED', currentLevel: 'manager', currentApproverId: me }];
  if (actor.roles.includes('finance')) {
    or.push({ status: { $in: PENDING }, currentLevel: 'finance', employeeId: { $ne: me } });
  }
  const claims = await Claim.find({ orgId, $or: or }).sort({ submittedAt: 1 }).limit(300).lean();
  const actionable = claims.filter((c) => canDecide(actor, c).ok);
  return decorate(orgId, actionable, (c) => ({ level: levelOf(c) }));
}

/** Claims the user has decided on, most recent decision first. */
export async function decidedByMe(orgId: Types.ObjectId, actor: AuthContext, limit = 50) {
  const me = new Types.ObjectId(actor.userId);
  const claims = await Claim.find({ orgId, 'approvals.approverId': me }).lean();
  const withMine = claims
    .map((c) => ({ c, mine: [...c.approvals].reverse().find((a) => String(a.approverId) === actor.userId)! }))
    .sort((a, b) => new Date(b.mine.at).getTime() - new Date(a.mine.at).getTime())
    .slice(0, limit);
  return decorate(
    orgId,
    withMine.map((x) => x.c),
    (c) => {
      const mine = withMine.find((x) => x.c._id.equals(c._id))!.mine;
      return { myDecision: { level: mine.level, decision: mine.decision, comment: mine.comment ?? '', at: mine.at } };
    },
  );
}

async function decorate<T extends Record<string, unknown>>(orgId: Types.ObjectId, claims: ClaimLean[], extra: (c: ClaimLean) => T) {
  const userIds = [...new Set(claims.flatMap((c) => [c.employeeId, c.currentApproverId]).filter(Boolean).map(String))];
  const deptIds = [...new Set(claims.map((c) => String(c.departmentId)))];
  const [users, depts] = await Promise.all([
    User.find({ orgId, _id: { $in: userIds } }, { name: 1 }).lean(),
    Department.find({ orgId, _id: { $in: deptIds } }, { name: 1 }).lean(),
  ]);
  const name = new Map(users.map((u) => [String(u._id), u.name]));
  const dept = new Map(depts.map((d) => [String(d._id), d.name]));
  return claims.map((c) => ({
    ...claimSummary(c, c.currentApproverId ? name.get(String(c.currentApproverId)) : undefined),
    employee: { id: String(c.employeeId), name: name.get(String(c.employeeId)) ?? '' },
    departmentName: dept.get(String(c.departmentId)) ?? '',
    ...extra(c),
  }));
}

/** Older data may lack currentLevel; fill it in once (idempotent). */
export async function backfillCurrentLevel() {
  await Claim.updateMany({ status: 'MANAGER_APPROVED', currentLevel: { $exists: false } }, { $set: { currentLevel: 'finance' } });
  const submitted = await Claim.find({ status: 'SUBMITTED', currentLevel: { $exists: false } }, { employeeId: 1, currentApproverId: 1, orgId: 1 }).lean();
  for (const c of submitted) {
    const employee = await User.findById(c.employeeId, { managerId: 1 }).lean();
    const level = employee?.managerId && c.currentApproverId && employee.managerId.equals(c.currentApproverId) ? 'manager' : 'finance';
    await Claim.updateOne({ _id: c._id, currentLevel: { $exists: false } }, { $set: { currentLevel: level } });
  }
}
