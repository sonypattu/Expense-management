import { Types } from 'mongoose';
import { Budget, Claim, Department, User, type ClaimStatus } from '../../models';
import { istMonthKey, monthRange } from '../../lib/period';
import { financeUserIds, notify } from '../notifications/service';
import { formatInr } from '../policy/evaluate';

/** Approved spend counts as spent; claims still in approval count as committed. */
export const SPENT: ClaimStatus[] = ['FINANCE_APPROVED', 'REIMBURSED'];
export const COMMITTED: ClaimStatus[] = ['SUBMITTED', 'MANAGER_APPROVED'];
export const WARN_AT = 0.8;

export type BudgetState = 'none' | 'ok' | 'warning' | 'over';

export const budgetState = (budgetPaise: number | null, usedPaise: number): BudgetState => {
  if (budgetPaise == null) return 'none';
  if (budgetPaise === 0) return usedPaise > 0 ? 'over' : 'ok';
  const ratio = usedPaise / budgetPaise;
  return ratio >= 1 ? 'over' : ratio >= WARN_AT ? 'warning' : 'ok';
};

/** Spent and committed per department for one month, by bill date (IST). */
async function usageByDepartment(orgId: Types.ObjectId, month: string, departmentIds?: Types.ObjectId[]) {
  const { start, end } = monthRange(month);
  const rows = await Claim.aggregate<{ _id: { dept: Types.ObjectId; bucket: string }; total: number }>([
    { $match: { orgId, status: { $in: [...SPENT, ...COMMITTED] }, ...(departmentIds ? { departmentId: { $in: departmentIds } } : {}) } },
    { $unwind: '$items' },
    { $match: { 'items.expenseDate': { $gte: start, $lt: end } } },
    {
      $group: {
        _id: { dept: '$departmentId', bucket: { $cond: [{ $in: ['$status', SPENT] }, 'spent', 'committed'] } },
        total: { $sum: '$items.amountPaise' },
      },
    },
  ]);
  const usage = new Map<string, { spent: number; committed: number }>();
  for (const r of rows) {
    const k = String(r._id.dept);
    const u = usage.get(k) ?? { spent: 0, committed: 0 };
    if (r._id.bucket === 'spent') u.spent += r.total;
    else u.committed += r.total;
    usage.set(k, u);
  }
  return usage;
}

export async function budgetSummary(orgId: Types.ObjectId, month: string, departmentIds?: Types.ObjectId[]) {
  const { start } = monthRange(month);
  const [departments, budgets, usage] = await Promise.all([
    Department.find({ orgId, ...(departmentIds ? { _id: { $in: departmentIds } } : {}) }).sort({ name: 1 }).lean(),
    Budget.find({ orgId, categoryId: null, 'period.type': 'month', 'period.start': start, ...(departmentIds ? { departmentId: { $in: departmentIds } } : {}) }).lean(),
    usageByDepartment(orgId, month, departmentIds),
  ]);
  const heads = await User.find({ orgId, _id: { $in: departments.map((d) => d.headUserId).filter(Boolean) } }, { name: 1 }).lean();
  const headName = new Map(heads.map((h) => [String(h._id), h.name]));
  const budgetByDept = new Map(budgets.map((b) => [String(b.departmentId), b]));

  const rows = departments.map((d) => {
    const b = budgetByDept.get(String(d._id));
    const u = usage.get(String(d._id)) ?? { spent: 0, committed: 0 };
    const budgetPaise = b ? b.amountPaise : null;
    const used = u.spent + u.committed;
    return {
      departmentId: String(d._id),
      departmentName: d.name,
      departmentCode: d.code,
      headName: d.headUserId ? (headName.get(String(d.headUserId)) ?? null) : null,
      budgetPaise,
      spentPaise: u.spent,
      committedPaise: u.committed,
      remainingPaise: budgetPaise == null ? null : budgetPaise - used,
      usedPercent: budgetPaise ? Math.round((used / budgetPaise) * 1000) / 10 : null,
      state: budgetState(budgetPaise, used),
    };
  });
  const sum = (f: (r: (typeof rows)[number]) => number | null) => rows.reduce((s, r) => s + (f(r) ?? 0), 0);
  return {
    month,
    departments: rows,
    totals: { budgetPaise: sum((r) => r.budgetPaise), spentPaise: sum((r) => r.spentPaise), committedPaise: sum((r) => r.committedPaise) },
  };
}

/**
 * Sends the 80% and 100% alerts for a department's month, each at most once
 * (an atomic "set if not set" decides who sends it). Recipients: finance and the department head.
 */
export async function checkBudgetAlerts(orgId: Types.ObjectId, departmentId: Types.ObjectId, month: string) {
  const { start } = monthRange(month);
  const budget = await Budget.findOne({ orgId, departmentId, categoryId: null, 'period.type': 'month', 'period.start': start }).lean();
  if (!budget || budget.amountPaise <= 0) return;
  const u = (await usageByDepartment(orgId, month, [departmentId])).get(String(departmentId)) ?? { spent: 0, committed: 0 };
  const used = u.spent + u.committed;
  const ratio = used / budget.amountPaise;
  const level = ratio >= 1 ? 'exceededAt' : ratio >= WARN_AT ? 'warnedAt' : null;
  if (!level) return;
  const won = await Budget.updateOne({ _id: budget._id, [`alerts.${level}`]: { $exists: false } }, { $set: { [`alerts.${level}`]: new Date() } });
  if (won.modifiedCount === 0) return;
  if (level === 'exceededAt') await Budget.updateOne({ _id: budget._id, 'alerts.warnedAt': { $exists: false } }, { $set: { 'alerts.warnedAt': new Date() } });

  const dept = await Department.findById(departmentId, { name: 1, headUserId: 1 }).lean();
  const monthLabel = new Date(`${month}-15T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  const pct = Math.round(ratio * 100);
  await notify(orgId, [...(await financeUserIds(orgId)), dept?.headUserId], {
    type: 'budget_alert',
    title: level === 'exceededAt' ? `${dept?.name} is over its ${monthLabel} budget` : `${dept?.name} has used ${pct}% of its ${monthLabel} budget`,
    body: `${formatInr(used)} of ${formatInr(budget.amountPaise)} spent or waiting for approval.`,
    link: `/budgets?month=${month}`,
  });
}

/** After a claim is submitted: check every month its bills fall in. */
export async function checkAlertsForClaim(orgId: Types.ObjectId, claim: { departmentId: Types.ObjectId; items: { expenseDate: Date }[] }) {
  const months = [...new Set(claim.items.map((i) => istMonthKey(new Date(i.expenseDate))))];
  for (const m of months) await checkBudgetAlerts(orgId, claim.departmentId, m);
}

/** Departments a user may see budgets for: all for finance and admins; managers see the ones they head or belong to. */
export async function visibleDepartmentIds(orgId: Types.ObjectId, userId: string, roles: string[]): Promise<Types.ObjectId[] | undefined> {
  if (roles.includes('finance') || roles.includes('admin')) return undefined;
  const me = await User.findOne({ _id: userId, orgId }, { departmentId: 1 }).lean();
  const headed = await Department.find({ orgId, headUserId: new Types.ObjectId(userId) }, { _id: 1 }).lean();
  return [...new Map([...(me ? [me.departmentId] : []), ...headed.map((d) => d._id)].map((id) => [String(id), id])).values()];
}
