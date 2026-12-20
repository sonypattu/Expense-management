/**
 * Policy engine (docs/SPEC.md section 5).
 * Pure functions: no database access, so they are easy to test and reuse
 * (live checks while editing, on submit, at each approval, and later by AI tools).
 */

export interface PolicyRules {
  maxPerItemPaise?: number | null;
  maxPerDayPaise?: number | null;
  maxPerMonthPaise?: number | null;
  receiptRequiredAbovePaise?: number | null;
  blocked?: boolean | null;
  maxAgeDays?: number | null;
  requiresProject?: boolean | null;
}

export interface CategoryForPolicy {
  id: string;
  name: string;
  policy?: PolicyRules | null;
}

export interface ItemForPolicy {
  categoryId: string;
  amountPaise: number;
  expenseDate: Date;
  receiptCount: number;
}

/** A line item from the employee's other active claims (not rejected/cancelled). */
export interface HistoryItem {
  categoryId: string;
  amountPaise: number;
  expenseDate: Date;
}

export type Severity = 'soft' | 'hard';

export interface Violation {
  rule:
    | 'BLOCKED_CATEGORY'
    | 'RECEIPT_REQUIRED'
    | 'TOO_OLD'
    | 'FUTURE_DATE'
    | 'PROJECT_REQUIRED'
    | 'MAX_PER_ITEM'
    | 'MAX_PER_DAY'
    | 'MAX_PER_MONTH'
    | 'UNKNOWN_CATEGORY';
  severity: Severity;
  message: string;
}

export interface ClaimForPolicy {
  projectCode?: string | null;
  items: ItemForPolicy[];
}

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Calendar day in India Standard Time, e.g. "2026-12-18". */
export const istDay = (d: Date) => new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
/** Calendar month in India Standard Time, e.g. "2026-12". */
export const istMonth = (d: Date) => istDay(d).slice(0, 7);

/** ₹1,50,000 or ₹1,499.50: paise only when there are any, and then always two digits. */
export const formatInr = (paise: number) => {
  const digits = paise % 100 === 0 ? 0 : 2;
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};

/**
 * Evaluates every line item of a claim. Returns one violation list per item, in item order.
 * Day and month limits count this claim's earlier items plus the employee's history.
 */
export function evaluateClaim(
  claim: ClaimForPolicy,
  categories: Map<string, CategoryForPolicy>,
  history: HistoryItem[] = [],
  now: Date = new Date(),
): Violation[][] {
  const seen: HistoryItem[] = [...history];

  return claim.items.map((item) => {
    const category = categories.get(item.categoryId);
    if (!category) {
      return [{ rule: 'UNKNOWN_CATEGORY', severity: 'hard', message: 'Choose a valid expense category' }];
    }
    const p = category.policy ?? {};
    const v: Violation[] = [];

    if (p.blocked) {
      v.push({ rule: 'BLOCKED_CATEGORY', severity: 'hard', message: `${category.name} is not reimbursable` });
    }

    if (item.expenseDate.getTime() > now.getTime() + DAY_MS) {
      v.push({ rule: 'FUTURE_DATE', severity: 'hard', message: 'Expense date cannot be in the future' });
    }

    if (p.maxAgeDays != null) {
      const ageDays = Math.floor((now.getTime() - item.expenseDate.getTime()) / DAY_MS);
      if (ageDays > p.maxAgeDays) {
        v.push({
          rule: 'TOO_OLD',
          severity: 'hard',
          message: `Bills older than ${p.maxAgeDays} days cannot be claimed (this one is ${ageDays} days old)`,
        });
      }
    }

    if (p.receiptRequiredAbovePaise != null && item.amountPaise > p.receiptRequiredAbovePaise && item.receiptCount === 0) {
      v.push({
        rule: 'RECEIPT_REQUIRED',
        severity: 'hard',
        message: `A receipt is required for ${category.name} above ${formatInr(p.receiptRequiredAbovePaise)}`,
      });
    }

    if (p.requiresProject && !claim.projectCode?.trim()) {
      v.push({ rule: 'PROJECT_REQUIRED', severity: 'hard', message: `${category.name} must be charged to a project` });
    }

    if (p.maxPerItemPaise != null && item.amountPaise > p.maxPerItemPaise) {
      v.push({
        rule: 'MAX_PER_ITEM',
        severity: 'soft',
        message: `${formatInr(item.amountPaise)} is over the ${formatInr(p.maxPerItemPaise)} limit per bill for ${category.name}`,
      });
    }

    const sameCategory = seen.filter((h) => h.categoryId === item.categoryId);

    if (p.maxPerDayPaise != null) {
      const day = istDay(item.expenseDate);
      const total = sameCategory.filter((h) => istDay(h.expenseDate) === day).reduce((s, h) => s + h.amountPaise, 0) + item.amountPaise;
      if (total > p.maxPerDayPaise) {
        v.push({
          rule: 'MAX_PER_DAY',
          severity: 'soft',
          message: `${category.name} on ${day} totals ${formatInr(total)}, over the ${formatInr(p.maxPerDayPaise)} daily limit`,
        });
      }
    }

    if (p.maxPerMonthPaise != null) {
      const month = istMonth(item.expenseDate);
      const total = sameCategory.filter((h) => istMonth(h.expenseDate) === month).reduce((s, h) => s + h.amountPaise, 0) + item.amountPaise;
      if (total > p.maxPerMonthPaise) {
        v.push({
          rule: 'MAX_PER_MONTH',
          severity: 'soft',
          message: `${category.name} in ${month} totals ${formatInr(total)}, over the ${formatInr(p.maxPerMonthPaise)} monthly limit`,
        });
      }
    }

    seen.push({ categoryId: item.categoryId, amountPaise: item.amountPaise, expenseDate: item.expenseDate });
    return v;
  });
}

/** True if any item has a hard violation (submission must be blocked). */
export const hasHardViolation = (violations: Violation[][]) => violations.some((vs) => vs.some((v) => v.severity === 'hard'));
