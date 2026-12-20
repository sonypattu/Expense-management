import { Types, type PipelineStage } from 'mongoose';
import { Category, Claim, Department, User, type ClaimStatus } from '../../models';
import { istDayStart } from '../../lib/period';
import { COMMITTED, SPENT } from '../budgets/service';

export type GroupBy = 'month' | 'category' | 'department' | 'employee' | 'merchant';
export type Scope = 'approved' | 'all';

export interface ReportFilter {
  orgId: Types.ObjectId;
  from: string; // YYYY-MM-DD, inclusive (IST)
  to: string; // YYYY-MM-DD, inclusive (IST)
  /** Restrict to these employees (managers see their team); undefined = whole organisation. */
  employeeIds?: Types.ObjectId[];
  departmentId?: Types.ObjectId;
}

const range = (f: ReportFilter) => {
  const start = istDayStart(f.from);
  const end = new Date(istDayStart(f.to).getTime() + 86_400_000);
  return { start, end };
};

/** Claims in scope, one row per bill dated inside the range. */
function billsPipeline(f: ReportFilter, statuses: ClaimStatus[]): PipelineStage[] {
  const { start, end } = range(f);
  return [
    {
      $match: {
        orgId: f.orgId,
        status: { $in: statuses },
        ...(f.employeeIds ? { employeeId: { $in: f.employeeIds } } : {}),
        ...(f.departmentId ? { departmentId: f.departmentId } : {}),
      },
    },
    { $unwind: '$items' },
    { $match: { 'items.expenseDate': { $gte: start, $lt: end } } },
  ];
}

export async function spendBy(f: ReportFilter, groupBy: GroupBy, scope: Scope) {
  const statuses = scope === 'approved' ? SPENT : [...SPENT, ...COMMITTED];
  const key: Record<GroupBy, unknown> = {
    month: { $dateToString: { date: '$items.expenseDate', format: '%Y-%m', timezone: '+05:30' } },
    category: '$items.categoryId',
    department: '$departmentId',
    employee: '$employeeId',
    merchant: { $toLower: { $trim: { input: '$items.merchant' } } },
  };
  const rows = await Claim.aggregate<{ _id: unknown; total: number; bills: number; claims: Types.ObjectId[]; label?: string }>([
    ...billsPipeline(f, statuses),
    {
      $group: {
        _id: key[groupBy],
        total: { $sum: '$items.amountPaise' },
        bills: { $sum: 1 },
        claims: { $addToSet: '$_id' },
        label: { $first: '$items.merchant' },
      },
    },
    { $sort: groupBy === 'month' ? { _id: 1 } : { total: -1 } },
    ...(groupBy === 'merchant' ? [{ $limit: 10 }] : []),
  ]);

  const labels = await labelsFor(f.orgId, groupBy, rows.map((r) => r._id));
  return rows.map((r) => ({
    key: String(r._id),
    label: groupBy === 'merchant' ? (r.label ?? String(r._id)) : (labels.get(String(r._id)) ?? 'Unknown'),
    totalPaise: r.total,
    billCount: r.bills,
    claimCount: r.claims.length,
  }));
}

async function labelsFor(orgId: Types.ObjectId, groupBy: GroupBy, ids: unknown[]): Promise<Map<string, string>> {
  const objectIds = ids.filter((i): i is Types.ObjectId => i instanceof Types.ObjectId);
  if (groupBy === 'category') return new Map((await Category.find({ orgId, _id: { $in: objectIds } }, { name: 1 }).lean()).map((c) => [String(c._id), c.name]));
  if (groupBy === 'department') return new Map((await Department.find({ orgId, _id: { $in: objectIds } }, { name: 1 }).lean()).map((d) => [String(d._id), d.name]));
  if (groupBy === 'employee') return new Map((await User.find({ orgId, _id: { $in: objectIds } }, { name: 1 }).lean()).map((u) => [String(u._id), u.name]));
  if (groupBy === 'month') {
    return new Map(
      ids.map((m) => [String(m), new Date(`${String(m)}-15T00:00:00Z`).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })]),
    );
  }
  return new Map();
}

/** Headline numbers for the period. */
export async function summary(f: ReportFilter) {
  const [byStatus, approvedBills, approvalTimes] = await Promise.all([
    Claim.aggregate<{ _id: { status: string; card: boolean }; total: number; bills: number; claims: Types.ObjectId[] }>([
      ...billsPipeline(f, [...SPENT, ...COMMITTED, 'REJECTED']),
      {
        $group: {
          _id: { status: '$status', card: { $eq: ['$items.paymentMode', 'corporate_card'] } },
          total: { $sum: '$items.amountPaise' },
          bills: { $sum: 1 },
          claims: { $addToSet: '$_id' },
        },
      },
    ]),
    Claim.aggregate<{ _id: null; bills: number; overLimit: number }>([
      ...billsPipeline(f, SPENT),
      {
        $group: {
          _id: null,
          bills: { $sum: 1 },
          overLimit: { $sum: { $cond: [{ $gt: [{ $size: { $filter: { input: '$items.violations', cond: { $eq: ['$$this.severity', 'soft'] } } } }, 0] }, 1, 0] } },
        },
      },
    ]),
    approvalDurations(f),
  ]);
  const get = (statuses: ClaimStatus[], card?: boolean) =>
    byStatus.filter((r) => statuses.includes(r._id.status as ClaimStatus) && (card === undefined || r._id.card === card));
  const total = (statuses: ClaimStatus[], card?: boolean) => get(statuses, card).reduce((s, r) => s + r.total, 0);
  const claims = (statuses: ClaimStatus[]) => new Set(get(statuses).flatMap((r) => r.claims.map(String))).size;
  const bills = approvedBills[0];
  return {
    from: f.from,
    to: f.to,
    approvedPaise: total(SPENT),
    // approved = reimbursed + awaiting payment (own money) + paid on company cards
    reimbursedPaise: total(['REIMBURSED'], false),
    awaitingPaymentPaise: total(['FINANCE_APPROVED'], false),
    cardPaise: total(SPENT, true),
    pendingApprovalPaise: total(COMMITTED),
    approvedClaims: claims(SPENT),
    rejectedClaims: claims(['REJECTED']),
    approvedBills: bills?.bills ?? 0,
    overLimitPercent: bills?.bills ? Math.round((bills.overLimit / bills.bills) * 1000) / 10 : 0,
    avgApprovalDays: approvalTimes.avg,
    approvalSampleSize: approvalTimes.n,
  };
}

/** Average days from submission to final approval, for claims finance-approved in the period. */
async function approvalDurations(f: ReportFilter): Promise<{ avg: number | null; n: number }> {
  const { start, end } = range(f);
  const claims = await Claim.find(
    {
      orgId: f.orgId,
      status: { $in: SPENT },
      submittedAt: { $ne: null },
      approvals: { $elemMatch: { level: 'finance', decision: 'approved', at: { $gte: start, $lt: end } } },
      ...(f.employeeIds ? { employeeId: { $in: f.employeeIds } } : {}),
      ...(f.departmentId ? { departmentId: f.departmentId } : {}),
    },
    { submittedAt: 1, approvals: 1 },
  ).lean();
  const days = claims
    .map((c) => {
      const fin = [...c.approvals].reverse().find((a) => a.level === 'finance' && a.decision === 'approved');
      return fin && c.submittedAt ? (new Date(fin.at).getTime() - new Date(c.submittedAt).getTime()) / 86_400_000 : null;
    })
    .filter((d): d is number => d != null && d >= 0);
  return { avg: days.length ? Math.round((days.reduce((s, d) => s + d, 0) / days.length) * 10) / 10 : null, n: days.length };
}

/** Managers report on their direct reports and themselves; finance and admins on everyone. */
export async function reportScope(orgId: Types.ObjectId, userId: string, roles: string[]): Promise<Types.ObjectId[] | undefined> {
  if (roles.includes('finance') || roles.includes('admin')) return undefined;
  const me = new Types.ObjectId(userId);
  const team = await User.find({ orgId, managerId: me }, { _id: 1 }).lean();
  return [me, ...team.map((u) => u._id)];
}
