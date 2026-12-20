import { Types } from 'mongoose';
import { AppError } from '../../middleware/errors';
import { Claim, ClaimEvent, Counter, Department, ReimbursementBatch, User } from '../../models';
import { istYear } from '../claims/numbering';
import { notify } from '../notifications/service';
import { formatInr } from '../policy/evaluate';
import { paiseToDecimal, toCsv } from '../../lib/csv';

/** What the company owes for a claim: its own-money bills. Company card bills are already paid. */
const payable = (c: { totalPaise: number; reimbursablePaise?: number | null }) => c.reimbursablePaise ?? c.totalPaise;


/** Next payout batch number for the organisation, e.g. PAY-2026-0007. */
export async function nextBatchNumber(orgId: Types.ObjectId, now = new Date()): Promise<string> {
  const year = istYear(now);
  const counter = await Counter.findOneAndUpdate({ orgId, key: `payout-${year}` }, { $inc: { seq: 1 } }, { new: true, upsert: true }).lean();
  return `PAY-${year}-${String(counter!.seq).padStart(4, '0')}`;
}

/** Approved claims not yet in a payout batch, grouped by employee. */
export async function readyToPay(orgId: Types.ObjectId) {
  const claims = await Claim.find({ orgId, status: 'FINANCE_APPROVED', reimbursementBatchId: null, reimbursablePaise: { $gt: 0 } }).sort({ submittedAt: 1 }).lean();
  const users = await User.find({ orgId, _id: { $in: [...new Set(claims.map((c) => String(c.employeeId)))] } }, { name: 1, email: 1, employeeCode: 1, departmentId: 1 }).lean();
  const depts = await Department.find({ orgId }, { name: 1 }).lean();
  const deptName = new Map(depts.map((d) => [String(d._id), d.name]));
  const userById = new Map(users.map((u) => [String(u._id), u]));
  const byEmployee = new Map<string, { employee: { id: string; name: string; email: string; employeeCode: string | null; departmentName: string }; totalPaise: number; claims: { id: string; number: string; title: string; totalPaise: number; approvedAt: Date | null }[] }>();
  for (const c of claims) {
    const key = String(c.employeeId);
    const u = userById.get(key);
    if (!byEmployee.has(key)) {
      byEmployee.set(key, {
        employee: { id: key, name: u?.name ?? '', email: u?.email ?? '', employeeCode: u?.employeeCode ?? null, departmentName: u ? (deptName.get(String(u.departmentId)) ?? '') : '' },
        totalPaise: 0,
        claims: [],
      });
    }
    const g = byEmployee.get(key)!;
    const approvedAt = [...c.approvals].reverse().find((a) => a.level === 'finance' && a.decision === 'approved')?.at ?? null;
    g.claims.push({ id: String(c._id), number: c.number, title: c.title, totalPaise: payable(c), approvedAt });
    g.totalPaise += payable(c);
  }
  const groups = [...byEmployee.values()].sort((a, b) => a.employee.name.localeCompare(b.employee.name));
  return { groups, totalPaise: groups.reduce((s, g) => s + g.totalPaise, 0), claimCount: claims.length };
}

export async function createBatch(orgId: Types.ObjectId, actorId: Types.ObjectId, claimIds: string[], note?: string) {
  const ids = [...new Set(claimIds)].map((id) => new Types.ObjectId(id));
  const batchId = new Types.ObjectId();
  // Claim each claim for this batch atomically, so two finance users can't pay the same claim twice.
  const reserved = await Claim.updateMany(
    { orgId, _id: { $in: ids }, status: 'FINANCE_APPROVED', reimbursementBatchId: null, reimbursablePaise: { $gt: 0 } },
    { $set: { reimbursementBatchId: batchId } },
  );
  if (reserved.modifiedCount === 0) {
    throw new AppError(409, 'NOTHING_TO_PAY', 'None of these claims are waiting for payment any more; reload the list');
  }
  const claims = await Claim.find({ orgId, reimbursementBatchId: batchId }, { totalPaise: 1, reimbursablePaise: 1, employeeId: 1 }).lean();
  try {
    const batch = await ReimbursementBatch.create({
      _id: batchId,
      orgId,
      number: await nextBatchNumber(orgId),
      claimIds: claims.map((c) => c._id),
      claimCount: claims.length,
      employeeCount: new Set(claims.map((c) => String(c.employeeId))).size,
      totalPaise: claims.reduce((s, c) => s + payable(c), 0),
      createdBy: actorId,
      note: note || undefined,
    });
    return { batch, skipped: ids.length - claims.length };
  } catch (err) {
    await Claim.updateMany({ orgId, reimbursementBatchId: batchId }, { $unset: { reimbursementBatchId: 1 } });
    throw err;
  }
}

/** Deletes a draft batch and puts its claims back in the "ready to pay" list. */
export async function deleteDraftBatch(orgId: Types.ObjectId, id: Types.ObjectId) {
  const batch = await ReimbursementBatch.findOneAndDelete({ _id: id, orgId, status: 'draft' }).lean();
  if (!batch) {
    if (await ReimbursementBatch.exists({ _id: id, orgId })) throw new AppError(409, 'ALREADY_PAID', 'Paid batches cannot be deleted');
    throw new AppError(404, 'NOT_FOUND', 'Batch not found');
  }
  await Claim.updateMany({ orgId, reimbursementBatchId: id, status: 'FINANCE_APPROVED' }, { $unset: { reimbursementBatchId: 1 } });
}

/** Records the bank payment: claims become reimbursed and employees are told. */
export async function markPaid(orgId: Types.ObjectId, actorId: Types.ObjectId, id: Types.ObjectId, paymentReference: string, paidAt: Date) {
  const batch = await ReimbursementBatch.findOneAndUpdate(
    { _id: id, orgId, status: 'draft' },
    { $set: { status: 'paid', paymentReference, paidAt, paidBy: actorId } },
    { new: true },
  ).lean();
  if (!batch) {
    if (await ReimbursementBatch.exists({ _id: id, orgId })) throw new AppError(409, 'ALREADY_PAID', 'This batch is already marked as paid');
    throw new AppError(404, 'NOT_FOUND', 'Batch not found');
  }
  const claims = await Claim.find({ orgId, reimbursementBatchId: id, status: 'FINANCE_APPROVED' }).lean();
  await Claim.updateMany({ orgId, reimbursementBatchId: id, status: 'FINANCE_APPROVED' }, { $set: { status: 'REIMBURSED', reimbursedAt: paidAt } });
  if (claims.length) {
    await ClaimEvent.insertMany(
      claims.map((c) => ({ orgId, claimId: c._id, actorId, type: 'reimbursed', fromStatus: 'FINANCE_APPROVED', toStatus: 'REIMBURSED', comment: `Paid in ${batch.number}, reference ${paymentReference}`, at: paidAt })),
    );
  }
  // one notification per employee, summing their claims in this batch
  const perEmployee = new Map<string, { total: number; numbers: string[]; firstClaim: Types.ObjectId }>();
  for (const c of claims) {
    const k = String(c.employeeId);
    const e = perEmployee.get(k) ?? { total: 0, numbers: [], firstClaim: c._id };
    e.total += payable(c);
    e.numbers.push(c.number);
    perEmployee.set(k, e);
  }
  for (const [employeeId, e] of perEmployee) {
    await notify(orgId, [employeeId], {
      type: 'claim_reimbursed',
      title: `${formatInr(e.total)} has been paid to you`,
      body: `${e.numbers.join(', ')} reimbursed (payment reference ${paymentReference}).`,
      claimId: e.numbers.length === 1 ? e.firstClaim : undefined,
      link: e.numbers.length === 1 ? undefined : '/claims?status=REIMBURSED',
    });
  }
  return batch;
}

interface BatchLike {
  _id: Types.ObjectId;
  number: string;
  status: string;
  claimCount: number;
  employeeCount: number;
  totalPaise: number;
  createdAt?: Date;
  createdBy: Types.ObjectId;
  paidAt?: Date | null;
  paidBy?: Types.ObjectId | null;
  paymentReference?: string | null;
}

export async function batchDetail(orgId: Types.ObjectId, id: Types.ObjectId) {
  const batch = await ReimbursementBatch.findOne({ _id: id, orgId }).lean();
  if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch not found');
  const claims = await Claim.find({ orgId, _id: { $in: batch.claimIds } }, { number: 1, title: 1, totalPaise: 1, reimbursablePaise: 1, employeeId: 1, status: 1 }).sort({ number: 1 }).lean();
  const users = await User.find({ orgId, _id: { $in: [...new Set([...claims.map((c) => String(c.employeeId)), String(batch.createdBy), ...(batch.paidBy ? [String(batch.paidBy)] : [])])] } }, { name: 1, email: 1, employeeCode: 1, departmentId: 1 }).lean();
  const depts = await Department.find({ orgId }, { name: 1 }).lean();
  const deptName = new Map(depts.map((d) => [String(d._id), d.name]));
  const userById = new Map(users.map((u) => [String(u._id), u]));
  const lines = new Map<string, { employee: { id: string; name: string; email: string; employeeCode: string | null; departmentName: string }; totalPaise: number; claims: { id: string; number: string; title: string; totalPaise: number; status: string }[] }>();
  for (const c of claims) {
    const k = String(c.employeeId);
    const u = userById.get(k);
    if (!lines.has(k)) lines.set(k, { employee: { id: k, name: u?.name ?? '', email: u?.email ?? '', employeeCode: u?.employeeCode ?? null, departmentName: u ? (deptName.get(String(u.departmentId)) ?? '') : '' }, totalPaise: 0, claims: [] });
    const l = lines.get(k)!;
    l.claims.push({ id: String(c._id), number: c.number, title: c.title, totalPaise: payable(c), status: c.status });
    l.totalPaise += payable(c);
  }
  return {
    ...batchSummary(batch, userById),
    note: batch.note ?? '',
    lines: [...lines.values()].sort((a, b) => a.employee.name.localeCompare(b.employee.name)),
  };
}

export function batchSummary(batch: BatchLike, users?: Map<string, { name: string }>) {
  return {
    id: String(batch._id),
    number: batch.number,
    status: batch.status,
    claimCount: batch.claimCount,
    employeeCount: batch.employeeCount,
    totalPaise: batch.totalPaise,
    createdAt: batch.createdAt,
    createdBy: users?.get(String(batch.createdBy))?.name ?? null,
    paidAt: batch.paidAt ?? null,
    paidBy: batch.paidBy ? (users?.get(String(batch.paidBy))?.name ?? null) : null,
    paymentReference: batch.paymentReference ?? null,
  };
}

/** Payout file for the bank or payroll team: one row per employee. */
export async function payoutCsv(orgId: Types.ObjectId, id: Types.ObjectId): Promise<{ filename: string; csv: string }> {
  const d = await batchDetail(orgId, id);
  const rows = d.lines.map((l) => [d.number, l.employee.employeeCode ?? '', l.employee.name, l.employee.email, l.employee.departmentName, paiseToDecimal(l.totalPaise), 'INR', l.claims.length, l.claims.map((c) => c.number).join(' ')]);
  rows.push(['TOTAL', '', '', '', '', paiseToDecimal(d.totalPaise), 'INR', d.claimCount, '']);
  return {
    filename: `${d.number}-payout.csv`,
    csv: toCsv(['Batch', 'Employee code', 'Employee name', 'Email', 'Department', 'Amount', 'Currency', 'Claims', 'Claim numbers'], rows),
  };
}
