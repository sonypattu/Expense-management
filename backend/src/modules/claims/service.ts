import { Types } from 'mongoose';
import { AppError } from '../../middleware/errors';
import { Category, Claim, ClaimEvent, Receipt, User, type ClaimStatus } from '../../models';
import { reimbursableOf } from '../../models/claim';
import { evaluateClaim, type CategoryForPolicy, type HistoryItem, type Violation } from '../policy/evaluate';
import { toReceiptDto, type ReceiptDto } from '../receipts/routes';
import { nextClaimNumber } from './numbering';
import type { AuthContext } from '../../middleware/auth';
import { canDecide, levelOf, type Level } from '../approvals/rules';
import { notify, notifySubmitted } from '../notifications/service';
import { checkAlertsForClaim } from '../budgets/service';
import type { ClaimInput } from './schemas';
import { autoMatch, cardLinksForClaim, carryLinks, releaseForClaim } from '../cards/service';

export const EDITABLE: ClaimStatus[] = ['DRAFT', 'RETURNED'];
/** Claims that count towards day/month limits. */
const ACTIVE_FOR_LIMITS: ClaimStatus[] = ['SUBMITTED', 'MANAGER_APPROVED', 'FINANCE_APPROVED', 'REIMBURSED'];

type ClaimLean = Awaited<ReturnType<typeof loadClaim>>;

export async function loadClaim(orgId: Types.ObjectId, id: Types.ObjectId) {
  const claim = await Claim.findOne({ _id: id, orgId }).lean();
  if (!claim) throw new AppError(404, 'NOT_FOUND', 'Claim not found');
  return claim;
}

export async function categoryMap(orgId: Types.ObjectId): Promise<Map<string, CategoryForPolicy & { active: boolean }>> {
  const cats = await Category.find({ orgId }).lean();
  return new Map(cats.map((c) => [String(c._id), { id: String(c._id), name: c.name, policy: c.policy as CategoryForPolicy['policy'], active: c.active !== false }]));
}

/** The employee's bills in other submitted/approved claims, for daily and monthly limits. */
export async function limitHistory(orgId: Types.ObjectId, employeeId: Types.ObjectId, excludeClaimId?: Types.ObjectId): Promise<HistoryItem[]> {
  const claims = await Claim.find(
    { orgId, employeeId, status: { $in: ACTIVE_FOR_LIMITS }, ...(excludeClaimId ? { _id: { $ne: excludeClaimId } } : {}) },
    { items: 1 },
  ).lean();
  return claims.flatMap((c) => c.items.map((i) => ({ categoryId: String(i.categoryId), amountPaise: i.amountPaise, expenseDate: i.expenseDate })));
}

/** Checks categories and receipts belong to the organisation (and receipts to the employee), then evaluates policy. */
export async function prepareItems(
  orgId: Types.ObjectId,
  employeeId: Types.ObjectId,
  input: ClaimInput,
  existing: ClaimLean | null,
  now = new Date(),
) {
  const cats = await categoryMap(orgId);
  const fieldErrors: Record<string, string> = {};
  const existingCategoryIds = new Set(existing?.items.map((i) => String(i.categoryId)) ?? []);
  input.items.forEach((item, idx) => {
    const cat = cats.get(item.categoryId);
    // an archived category may stay on a bill that already used it, but can't be newly chosen
    if (!cat || (!cat.active && !existingCategoryIds.has(item.categoryId))) fieldErrors[`items.${idx}.categoryId`] = 'Choose a valid category';
  });

  const receiptIds = [...new Set(input.items.flatMap((i) => i.receiptIds))];
  if (receiptIds.length) {
    const attachedHere = new Set(existing?.items.flatMap((i) => i.receiptIds.map(String)) ?? []);
    const owned = await Receipt.find({ orgId, _id: { $in: receiptIds } }, { uploadedBy: 1 }).lean();
    const ok = new Set(owned.filter((r) => r.uploadedBy.equals(employeeId) || attachedHere.has(String(r._id))).map((r) => String(r._id)));
    input.items.forEach((item, idx) => {
      if (item.receiptIds.some((r) => !ok.has(r))) fieldErrors[`items.${idx}.receiptIds`] = 'Receipt not found';
    });
  }
  if (Object.keys(fieldErrors).length) throw new AppError(400, 'VALIDATION_ERROR', 'Some bills need attention', fieldErrors);

  const history = await limitHistory(orgId, employeeId, existing?._id);
  const violations = evaluateClaim(
    {
      projectCode: input.projectCode,
      items: input.items.map((i) => ({ categoryId: i.categoryId, amountPaise: i.amountPaise, expenseDate: i.expenseDate, receiptCount: i.receiptIds.length })),
    },
    cats,
    history,
    now,
  );

  const items = input.items.map((i, idx) => ({
    _id: i._id ? new Types.ObjectId(i._id) : new Types.ObjectId(),
    categoryId: new Types.ObjectId(i.categoryId),
    merchant: i.merchant,
    description: i.description || undefined,
    expenseDate: i.expenseDate,
    amountPaise: i.amountPaise,
    taxPaise: i.taxPaise ?? undefined,
    gstin: i.gstin || undefined,
    paymentMode: i.paymentMode,
    receiptIds: i.receiptIds.map((r) => new Types.ObjectId(r)),
    violations: violations[idx],
    // a justification is only kept while there is a soft violation to justify
    justification: violations[idx].some((v) => v.severity === 'soft') ? i.justification || undefined : undefined,
  }));
  return { items, violations };
}

export async function createDraft(orgId: Types.ObjectId, employeeId: Types.ObjectId, input: ClaimInput) {
  const employee = await User.findOne({ _id: employeeId, orgId }).lean();
  if (!employee) throw new AppError(401, 'UNAUTHORIZED', 'Please sign in again');
  const { items } = await prepareItems(orgId, employeeId, input, null);
  const claim = await Claim.create({
    orgId,
    number: await nextClaimNumber(orgId),
    employeeId,
    departmentId: employee.departmentId,
    title: input.title,
    purpose: input.purpose || undefined,
    projectCode: input.projectCode || undefined,
    status: 'DRAFT',
    items,
  });
  await ClaimEvent.create({ orgId, claimId: claim._id, actorId: employeeId, type: 'created', toStatus: 'DRAFT', at: new Date() });
  return claim._id;
}

export async function updateDraft(orgId: Types.ObjectId, actorId: Types.ObjectId, id: Types.ObjectId, input: ClaimInput) {
  const claim = await loadClaim(orgId, id);
  assertOwner(claim, actorId);
  if (!EDITABLE.includes(claim.status as ClaimStatus)) {
    throw new AppError(409, 'NOT_EDITABLE', 'Only draft or returned claims can be edited');
  }
  const prepared = await prepareItems(orgId, actorId, input, claim);
  // card charges stay linked to bills whose amount, date and payment mode did not change
  const items = carryLinks(claim.items, prepared.items);
  const updated = await Claim.findOneAndUpdate(
    { _id: id, orgId, status: { $in: EDITABLE } },
    {
      // updates skip the model's validate hook, so the totals are set here
      $set: {
        title: input.title,
        purpose: input.purpose || undefined,
        projectCode: input.projectCode || undefined,
        items,
        totalPaise: items.reduce((sum, i) => sum + i.amountPaise, 0),
        reimbursablePaise: reimbursableOf(items),
      },
    },
    { new: true, runValidators: true },
  );
  if (!updated) throw new AppError(409, 'NOT_EDITABLE', 'This claim changed meanwhile; reload and try again');
  await releaseForClaim(orgId, id, actorId, 'the bill was changed or removed', items.filter((i) => i.cardTransactionId).map((i) => ({ itemId: String(i._id), txnId: String(i.cardTransactionId) })));
  if (claim.status === 'RETURNED') {
    await ClaimEvent.create({ orgId, claimId: id, actorId, type: 'updated', at: new Date() });
  }
}

/** Approver for a newly submitted claim: the employee's manager, or else the finance step. */
export async function firstApprover(orgId: Types.ObjectId, employeeId: Types.ObjectId): Promise<{ id: Types.ObjectId; level: Level }> {
  const employee = await User.findOne({ _id: employeeId, orgId }).lean();
  if (employee?.managerId) {
    const manager = await User.findOne({ _id: employee.managerId, orgId, status: 'active' }).lean();
    if (manager && !manager._id.equals(employeeId) && manager.roles.some((r) => r === 'manager' || r === 'admin')) return { id: manager._id, level: 'manager' };
  }
  return { id: await financeApprover(orgId, employeeId), level: 'finance' };
}

export async function financeApprover(orgId: Types.ObjectId, employeeId: Types.ObjectId): Promise<Types.ObjectId> {
  const finance = await User.findOne({ orgId, status: 'active', roles: 'finance', _id: { $ne: employeeId } }).sort({ name: 1 }).lean();
  if (!finance) {
    throw new AppError(409, 'NO_APPROVER', 'Nobody else in your organisation can approve this claim yet. Ask an admin to give someone the finance role.');
  }
  return finance._id;
}

export async function submitClaim(orgId: Types.ObjectId, actorId: Types.ObjectId, id: Types.ObjectId, now = new Date()) {
  const claim = await loadClaim(orgId, id);
  assertOwner(claim, actorId);
  if (claim.status === 'SUBMITTED') return; // double-click: already done
  if (!EDITABLE.includes(claim.status as ClaimStatus)) throw new AppError(409, 'NOT_SUBMITTABLE', 'This claim has already been submitted');
  if (claim.items.length === 0) throw new AppError(422, 'NO_ITEMS', 'Add at least one bill before submitting');

  // Re-check policy now: rules, limits or dates may have changed since the draft was saved.
  const cats = await categoryMap(orgId);
  const violations = evaluateClaim(
    {
      projectCode: claim.projectCode,
      items: claim.items.map((i) => ({ categoryId: String(i.categoryId), amountPaise: i.amountPaise, expenseDate: i.expenseDate, receiptCount: i.receiptIds.length })),
    },
    cats,
    await limitHistory(orgId, claim.employeeId, claim._id),
    now,
  );
  const items = claim.items.map((i, idx) => ({ ...i, violations: violations[idx] }));
  const hard = violations.flatMap((vs, idx) => vs.filter((v) => v.severity === 'hard').map((v) => ({ item: idx, ...v })));
  if (hard.length) {
    await Claim.updateOne({ _id: id, orgId }, { $set: { items } });
    throw new AppError(422, 'POLICY_VIOLATION', 'Fix the highlighted problems before submitting', itemFieldErrors(violations, 'hard'));
  }
  const unjustified = items.filter((i) => i.violations.some((v) => v.severity === 'soft') && !i.justification?.trim());
  if (unjustified.length) {
    await Claim.updateOne({ _id: id, orgId }, { $set: { items } });
    throw new AppError(422, 'JUSTIFICATION_REQUIRED', 'Explain why the bills over policy limits should be reimbursed', Object.fromEntries(
      items.flatMap((i, idx) => (unjustified.includes(i) ? [[`items.${idx}.justification`, 'Add a short justification']] : [])),
    ));
  }

  const approver = await firstApprover(orgId, claim.employeeId);
  const updated = await Claim.findOneAndUpdate(
    { _id: id, orgId, status: { $in: EDITABLE } },
    { $set: { status: 'SUBMITTED', submittedAt: now, currentApproverId: approver.id, currentLevel: approver.level, items } },
    { new: true },
  ).lean();
  if (!updated) return; // a concurrent submit won
  await ClaimEvent.create({ orgId, claimId: id, actorId, type: 'submitted', fromStatus: claim.status, toStatus: 'SUBMITTED', at: now });
  await notifySubmitted(orgId, updated);
  await checkAlertsForClaim(orgId, updated);
  if (updated.items.some((i) => i.paymentMode === 'corporate_card')) await autoMatch(orgId, { holderIds: [updated.employeeId] });
}

export async function cancelClaim(orgId: Types.ObjectId, actorId: Types.ObjectId, id: Types.ObjectId, comment?: string) {
  const claim = await loadClaim(orgId, id);
  assertOwner(claim, actorId);
  if (claim.status === 'CANCELLED') return;
  const cancellable: ClaimStatus[] = ['DRAFT', 'RETURNED', 'SUBMITTED'];
  if (!cancellable.includes(claim.status as ClaimStatus)) {
    throw new AppError(409, 'NOT_CANCELLABLE', 'Claims cannot be withdrawn once a manager has approved them');
  }
  const updated = await Claim.findOneAndUpdate(
    { _id: id, orgId, status: { $in: cancellable } },
    { $set: { status: 'CANCELLED' }, $unset: { currentApproverId: 1, currentLevel: 1 } },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'NOT_CANCELLABLE', 'This claim changed meanwhile; reload and try again');
  await releaseForClaim(orgId, id, actorId, 'the claim was withdrawn');
  if (claim.status === 'SUBMITTED' && claim.currentApproverId) {
    const employee = await User.findById(claim.employeeId, { name: 1 }).lean();
    await notify(orgId, [claim.currentApproverId], {
      type: 'claim_withdrawn',
      title: `${employee?.name ?? 'An employee'} withdrew a claim`,
      body: `${claim.number} “${claim.title}” no longer needs your approval.`,
      claimId: claim._id,
    });
  }
  await ClaimEvent.create({ orgId, claimId: id, actorId, type: 'cancelled', fromStatus: claim.status, toStatus: 'CANCELLED', comment: comment || undefined, at: new Date() });
}

/** Drafts that were never submitted can be deleted outright (with their audit events). */
export async function deleteDraft(orgId: Types.ObjectId, actorId: Types.ObjectId, id: Types.ObjectId) {
  const claim = await loadClaim(orgId, id);
  assertOwner(claim, actorId);
  if (claim.status !== 'DRAFT' || claim.submittedAt) {
    throw new AppError(409, 'NOT_DELETABLE', 'Only drafts that were never submitted can be deleted; withdraw it instead');
  }
  await Claim.deleteOne({ _id: id, orgId, status: 'DRAFT' });
  await ClaimEvent.deleteMany({ orgId, claimId: id });
}

function assertOwner(claim: ClaimLean, actorId: Types.ObjectId) {
  // 404 rather than 403, so other people's claim ids can't be probed
  if (!claim.employeeId.equals(actorId)) throw new AppError(404, 'NOT_FOUND', 'Claim not found');
}

function itemFieldErrors(violations: Violation[][], severity: 'hard' | 'soft') {
  const out: Record<string, string> = {};
  violations.forEach((vs, idx) => {
    const msgs = vs.filter((v) => v.severity === severity).map((v) => v.message);
    if (msgs.length) out[`items.${idx}`] = msgs.join('; ');
  });
  return out;
}

// ---------- read models ----------

export async function claimDetail(orgId: Types.ObjectId, claim: ClaimLean, viewer?: AuthContext) {
  const userIds = new Set<string>([String(claim.employeeId)]);
  if (claim.currentApproverId) userIds.add(String(claim.currentApproverId));
  claim.approvals.forEach((a) => userIds.add(String(a.approverId)));
  const [events, cats, cardLinks] = await Promise.all([
    ClaimEvent.find({ orgId, claimId: claim._id }).sort({ at: 1 }).lean(),
    Category.find({ orgId }, { name: 1, icon: 1 }).lean(),
    cardLinksForClaim(orgId, claim._id),
  ]);
  events.forEach((e) => userIds.add(String(e.actorId)));
  const receiptIds = claim.items.flatMap((i) => i.receiptIds);
  const [users, receipts] = await Promise.all([
    User.find({ orgId, _id: { $in: [...userIds] } }, { name: 1 }).lean(),
    Receipt.find({ orgId, _id: { $in: receiptIds } }).lean(),
  ]);
  const name = new Map(users.map((u) => [String(u._id), u.name]));
  const catById = new Map(cats.map((c) => [String(c._id), c]));
  const receiptById = new Map(receipts.map((r) => [String(r._id), toReceiptDto(r)]));

  return {
    id: String(claim._id),
    number: claim.number,
    title: claim.title,
    purpose: claim.purpose ?? '',
    projectCode: claim.projectCode ?? '',
    status: claim.status,
    currentLevel: levelOf(claim),
    /** What the viewer may do as an approver right now. */
    myActions: viewer && canDecide(viewer, claim).ok ? ['approve', 'return', 'reject'] : [],
    totalPaise: claim.totalPaise,
    reimbursablePaise: claim.reimbursablePaise ?? claim.totalPaise,
    cardPaise: claim.totalPaise - (claim.reimbursablePaise ?? claim.totalPaise),
    currency: claim.currency,
    employee: { id: String(claim.employeeId), name: name.get(String(claim.employeeId)) ?? '' },
    currentApprover: claim.currentApproverId ? { id: String(claim.currentApproverId), name: name.get(String(claim.currentApproverId)) ?? '' } : null,
    submittedAt: claim.submittedAt ?? null,
    reimbursedAt: claim.reimbursedAt ?? null,
    createdAt: claim.createdAt,
    updatedAt: claim.updatedAt,
    items: claim.items.map((i) => ({
      id: String(i._id),
      categoryId: String(i.categoryId),
      categoryName: catById.get(String(i.categoryId))?.name ?? 'Unknown',
      categoryIcon: catById.get(String(i.categoryId))?.icon ?? 'receipt',
      merchant: i.merchant,
      description: i.description ?? '',
      expenseDate: i.expenseDate,
      amountPaise: i.amountPaise,
      taxPaise: i.taxPaise ?? null,
      gstin: i.gstin ?? '',
      paymentMode: i.paymentMode,
      card: cardLinks.get(String(i._id)) ?? null,
      receipts: i.receiptIds.map((r) => receiptById.get(String(r))).filter((r): r is ReceiptDto => !!r),
      violations: i.violations,
      justification: i.justification ?? '',
    })),
    approvals: claim.approvals.map((a) => ({ level: a.level, decision: a.decision, comment: a.comment ?? '', at: a.at, approver: { id: String(a.approverId), name: name.get(String(a.approverId)) ?? '' } })),
    events: events.map((e) => ({ type: e.type, fromStatus: e.fromStatus ?? null, toStatus: e.toStatus ?? null, comment: e.comment ?? '', at: e.at, actor: { id: String(e.actorId), name: name.get(String(e.actorId)) ?? '' } })),
  };
}

export function claimSummary(c: Awaited<ReturnType<typeof loadClaim>>, approverName?: string) {
  const violations = c.items.flatMap((i) => i.violations);
  return {
    id: String(c._id),
    number: c.number,
    title: c.title,
    status: c.status,
    totalPaise: c.totalPaise,
    reimbursablePaise: c.reimbursablePaise ?? c.totalPaise,
    itemCount: c.items.length,
    firstExpenseDate: c.items.length ? new Date(Math.min(...c.items.map((i) => new Date(i.expenseDate).getTime()))) : null,
    softViolations: violations.filter((v) => v.severity === 'soft').length,
    hardViolations: violations.filter((v) => v.severity === 'hard').length,
    currentApproverName: approverName ?? null,
    submittedAt: c.submittedAt ?? null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

/**
 * Older claims have no reimbursablePaise, and drafts edited before this fix could hold a stale
 * total. Recomputes both from the bills, once per claim (idempotent).
 */
export async function backfillClaimTotals() {
  await Claim.updateMany({ reimbursablePaise: { $exists: false } }, [
    {
      $set: {
        totalPaise: { $sum: '$items.amountPaise' },
        reimbursablePaise: {
          $sum: { $map: { input: '$items', as: 'i', in: { $cond: [{ $eq: ['$$i.paymentMode', 'corporate_card'] }, 0, '$$i.amountPaise'] } } },
        },
      },
    },
  ], { updatePipeline: true }); // Mongoose 9 refuses pipeline updates without this
}
