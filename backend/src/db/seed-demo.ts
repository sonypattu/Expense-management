import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
import {
  Budget,
  Category,
  Claim,
  ClaimEvent,
  Department,
  Organization,
  Receipt,
  ReimbursementBatch,
  Counter,
  TENANT_MODELS,
  User,
  type ClaimStatus,
  type Role,
} from '../models';
import { evaluateClaim, hasHardViolation, type CategoryForPolicy, type HistoryItem, type PolicyRules } from '../modules/policy/evaluate';
import { DEFAULT_CATEGORIES } from '../modules/categories/defaults';

/**
 * Seeds a fictional demo company, "Acme Technologies (Demo)", so every screen and AI feature
 * has realistic data: 3 departments, 8 users across all roles, 10 categories with policies,
 * monthly budgets, and ~3 months of claims in every workflow state, checked by the real policy engine.
 *
 * Idempotent: does nothing if the demo company exists, unless `reset` is true, in which case
 * only the demo company's data is deleted and recreated.
 */

export const DEMO_ORG_SLUG = 'acme-demo';
export const DEFAULT_DEMO_PASSWORD = 'Demo@12345';

export interface SeedOptions {
  reset?: boolean;
  now?: Date;
  password?: string;
  log?: (msg: string) => void;
}

export interface SeedResult {
  created: boolean;
  orgId: string;
  counts: Record<string, number>;
  logins: { email: string; roles: Role[] }[];
}

const rupees = (r: number) => Math.round(r * 100);
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

/** Small deterministic PRNG so the demo data is identical on every run. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEPARTMENTS = [
  { code: 'ENG', name: 'Engineering', costCentre: 'CC-100', budgetRupees: 60_000 },
  { code: 'SAL', name: 'Sales', costCentre: 'CC-200', budgetRupees: 90_000 },
  { code: 'FIN', name: 'Finance', costCentre: 'CC-300', budgetRupees: 20_000 },
] as const;

type DeptCode = (typeof DEPARTMENTS)[number]['code'];

const USERS: { key: string; name: string; email: string; roles: Role[]; dept: DeptCode; manager?: string; code: string }[] = [
  { key: 'anita', name: 'Anita Rao', email: 'anita.rao@acme.example', roles: ['employee', 'finance', 'admin'], dept: 'FIN', code: 'AC001' },
  { key: 'deepak', name: 'Deepak Kumar', email: 'deepak.kumar@acme.example', roles: ['employee', 'finance'], dept: 'FIN', manager: 'anita', code: 'AC002' },
  { key: 'rahul', name: 'Rahul Mehta', email: 'rahul.mehta@acme.example', roles: ['employee', 'manager'], dept: 'ENG', code: 'AC010' },
  { key: 'sneha', name: 'Sneha Iyer', email: 'sneha.iyer@acme.example', roles: ['employee'], dept: 'ENG', manager: 'rahul', code: 'AC011' },
  { key: 'arjun', name: 'Arjun Nair', email: 'arjun.nair@acme.example', roles: ['employee'], dept: 'ENG', manager: 'rahul', code: 'AC012' },
  { key: 'kavya', name: 'Kavya Reddy', email: 'kavya.reddy@acme.example', roles: ['employee', 'manager'], dept: 'SAL', code: 'AC020' },
  { key: 'vikram', name: 'Vikram Singh', email: 'vikram.singh@acme.example', roles: ['employee'], dept: 'SAL', manager: 'kavya', code: 'AC021' },
  { key: 'meera', name: 'Meera Joshi', email: 'meera.joshi@acme.example', roles: ['employee'], dept: 'SAL', manager: 'kavya', code: 'AC022' },
];

interface CategorySeed {
  code: string;
  name: string;
  icon: string;
  glCode: string;
  policy: PolicyRules;
  /** typical amount range in rupees, and how often employees in each department use it */
  range: [number, number];
  weight: Partial<Record<DeptCode, number>>;
  merchants: string[];
}

/** Demo-only details per category: typical amounts, which departments use it, merchants. */
const CATEGORY_EXTRAS: Record<string, { range: [number, number]; weight: Partial<Record<DeptCode, number>>; merchants: string[] }> = {
  MEALS: { range: [250, 1400], weight: { ENG: 5, SAL: 6, FIN: 4 }, merchants: ['Spice Route Kitchen', 'Green Leaf Cafe', 'Biryani House', 'Udupi Tiffins', 'The Daily Grind'] },
  CAB: { range: [120, 900], weight: { ENG: 4, SAL: 7, FIN: 2 }, merchants: ['CityRide Cabs', 'MetroGo Rides', 'QuickAuto'] },
  FLIGHT: { range: [3500, 9500], weight: { ENG: 1, SAL: 3 }, merchants: ['SkyLine Airways', 'BlueJet Air', 'IndiFly'] },
  HOTEL: { range: [2800, 6500], weight: { ENG: 1, SAL: 3 }, merchants: ['Residency Comforts', 'Lakeview Suites', 'Business Inn'] },
  MOBILE: { range: [399, 999], weight: { ENG: 2, SAL: 2, FIN: 2 }, merchants: ['Telecom Postpaid', 'FibreNet Broadband'] },
  SUPPLIES: { range: [150, 2800], weight: { ENG: 2, SAL: 1, FIN: 2 }, merchants: ['Stationery World', 'TechKart Accessories', 'Office Depot India'] },
  CLIENT: { range: [1500, 5500], weight: { SAL: 3 }, merchants: ['The Grand Pavilion', 'Coastal Kitchen', 'Rooftop Grill'] },
  TRAINING: { range: [1999, 12000], weight: { ENG: 1, FIN: 1 }, merchants: ['LearnPro Online', 'CloudSkills Academy', 'Finance Institute'] },
  FUEL: { range: [500, 2500], weight: { SAL: 3, ENG: 1 }, merchants: ['Highway Fuels', 'City Petro'] },
  ALCOHOL: { range: [0, 0], weight: {}, merchants: [] },
};

const CATEGORIES: CategorySeed[] = DEFAULT_CATEGORIES.map((c) => ({ ...c, ...CATEGORY_EXTRAS[c.code] }));

const PROJECTS = ['ACME-BLR-01', 'ACME-HYD-02', 'ACME-MUM-03'];

/** This month's claims cycle through these states so every workflow state is on screen whatever the date. */
const CURRENT_MONTH_STATES: ClaimStatus[] = [
  'SUBMITTED', 'MANAGER_APPROVED', 'DRAFT', 'RETURNED', 'SUBMITTED', 'FINANCE_APPROVED',
  'MANAGER_APPROVED', 'SUBMITTED', 'REJECTED', 'DRAFT', 'RETURNED', 'MANAGER_APPROVED',
];
/** Same for people whose claims go straight to finance (no manager stage). */
const CURRENT_MONTH_STATES_NO_MANAGER: ClaimStatus[] = ['SUBMITTED', 'DRAFT', 'FINANCE_APPROVED', 'RETURNED', 'SUBMITTED'];
const PURPOSES: Record<string, string> = {
  MEALS: 'Team lunch during release week',
  CAB: 'Client visits and office commute for late shift',
  FLIGHT: 'Client workshop travel',
  HOTEL: 'Stay for client workshop',
  MOBILE: 'Monthly mobile and internet bill',
  SUPPLIES: 'Desk and accessories for new joiners',
  CLIENT: 'Client dinner after quarterly review',
  TRAINING: 'Certification course',
  FUEL: 'Field sales travel',
};

export async function seedDemo(opts: SeedOptions = {}): Promise<SeedResult> {
  const now = opts.now ?? new Date();
  const log = opts.log ?? (() => {});
  const rand = mulberry32(42);
  const pick = <T>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];
  const between = (min: number, max: number) => min + rand() * (max - min);

  const existing = await Organization.findOne({ slug: DEMO_ORG_SLUG });
  if (existing && !opts.reset) {
    log('Demo company already exists; nothing to do (use --reset to recreate it).');
    return { created: false, orgId: existing.id, counts: {}, logins: [] };
  }
  if (existing) {
    log('Removing the existing demo company...');
    await Promise.all(TENANT_MODELS.map((m) => (m as typeof Claim).deleteMany({ orgId: existing._id })));
    await Organization.deleteOne({ _id: existing._id });
  }

  // ---- organisation, departments, users ----
  const org = await Organization.create({ name: 'Acme Technologies (Demo)', slug: DEMO_ORG_SLUG, isDemo: true });
  const orgId = org._id;

  const deptIds = {} as Record<DeptCode, Types.ObjectId>;
  for (const d of DEPARTMENTS) {
    const dept = await Department.create({ orgId, code: d.code, name: d.name, costCentre: d.costCentre });
    deptIds[d.code] = dept._id;
  }

  const passwordHash = await bcrypt.hash(opts.password ?? DEFAULT_DEMO_PASSWORD, 12);
  const userIds: Record<string, Types.ObjectId> = {};
  for (const u of USERS) userIds[u.key] = new Types.ObjectId();
  await User.insertMany(
    USERS.map((u) => ({
      _id: userIds[u.key],
      orgId,
      email: u.email,
      name: u.name,
      roles: u.roles,
      departmentId: deptIds[u.dept],
      managerId: u.manager ? userIds[u.manager] : undefined,
      employeeCode: u.code,
      status: 'active',
      passwordHash,
    })),
  );
  await Department.updateOne({ _id: deptIds.ENG }, { headUserId: userIds.rahul });
  await Department.updateOne({ _id: deptIds.SAL }, { headUserId: userIds.kavya });
  await Department.updateOne({ _id: deptIds.FIN }, { headUserId: userIds.anita });

  // ---- categories ----
  const catDocs = await Category.insertMany(
    CATEGORIES.map((c) => ({ orgId, code: c.code, name: c.name, icon: c.icon, glCode: c.glCode, policy: c.policy })),
  );
  const catByCode = new Map(catDocs.map((c) => [c.code, c]));
  const policyCats = new Map<string, CategoryForPolicy>(
    catDocs.map((c) => [c.id, { id: c.id, name: c.name, policy: c.policy as CategoryForPolicy['policy'] }]),
  );

  // ---- months: three full months before this one, plus this month to date (IST) ----
  const istNow = new Date(now.getTime() + 330 * 60 * 1000);
  const monthStart = (offset: number) =>
    new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth() - offset, 1) - 330 * 60 * 1000);
  const months = [3, 2, 1, 0].map((offset) => ({ offset, start: monthStart(offset), end: offset === 0 ? now : monthStart(offset - 1) }));

  // ---- budgets ----
  await Budget.insertMany(
    months.flatMap((m) =>
      DEPARTMENTS.map((d) => ({
        orgId,
        departmentId: deptIds[d.code],
        categoryId: null,
        period: { type: 'month', start: m.start },
        amountPaise: rupees(d.budgetRupees),
      })),
    ),
  );

  // ---- claims ----
  const finance = userIds.anita;
  const claimants = USERS.filter((u) => u.key !== 'anita');
  const history = new Map<string, HistoryItem[]>(); // per employee, active items only
  const receipts: Record<string, unknown>[] = [];
  const claims: Record<string, unknown>[] = [];
  const events: Record<string, unknown>[] = [];

  let rotation = 0;
  let rotationNoManager = 0;

  const weightedCategory = (dept: DeptCode) => {
    const options = CATEGORIES.filter((c) => (c.weight[dept] ?? 0) > 0);
    const total = options.reduce((s, c) => s + (c.weight[dept] ?? 0), 0);
    let r = rand() * total;
    for (const c of options) {
      r -= c.weight[dept] ?? 0;
      if (r <= 0) return c;
    }
    return options[options.length - 1];
  };

  for (const m of months) {
    for (const u of claimants) {
      // this month is busier so the approvals inbox and drafts have plenty to show
      const claimCount = m.offset === 0 ? 3 + Math.floor(rand() * 2) : 2 + Math.floor(rand() * 2);
      for (let n = 0; n < claimCount; n++) {
        const employeeId = userIds[u.key];
        const managerId = u.manager ? userIds[u.manager] : undefined;
        const firstApprover = managerId && !managerId.equals(employeeId) ? managerId : finance;
        const managerStage = !firstApprover.equals(finance);
        const intended: ClaimStatus | undefined =
          m.offset !== 0
            ? undefined
            : managerStage
              ? CURRENT_MONTH_STATES[rotation++ % CURRENT_MONTH_STATES.length]
              : CURRENT_MONTH_STATES_NO_MANAGER[rotationNoManager++ % CURRENT_MONTH_STATES_NO_MANAGER.length];

        // spread expense dates inside the month, never in the future
        const span = Math.max(DAY, m.end.getTime() - m.start.getTime() - 2 * DAY);
        const baseDate = new Date(m.start.getTime() + rand() * span + 10 * HOUR);
        const mainCat = weightedCategory(u.dept);
        const itemCount = mainCat.code === 'FLIGHT' ? 2 : 1 + Math.floor(rand() * 3);

        const items = [] as Record<string, unknown>[];
        for (let i = 0; i < itemCount; i++) {
          // a flight claim comes with its hotel stay; other claims mix categories
          const cat = i === 0 ? mainCat : mainCat.code === 'FLIGHT' ? CATEGORIES.find((c) => c.code === 'HOTEL')! : weightedCategory(u.dept);
          const catDoc = catByCode.get(cat.code)!;
          const overLimit = rand() < 0.12 && cat.policy.maxPerItemPaise != null;
          let amount = rupees(Math.round(between(cat.range[0], cat.range[1])));
          if (overLimit) amount = Math.round((cat.policy.maxPerItemPaise as number) * between(1.1, 1.4) / 100) * 100;
          const expenseDate = new Date(Math.min(baseDate.getTime() + i * DAY * Math.floor(rand() * 2), now.getTime() - HOUR));

          const needsReceipt = cat.policy.receiptRequiredAbovePaise != null && amount > (cat.policy.receiptRequiredAbovePaise as number);
          const receiptIds: Types.ObjectId[] = [];
          // some drafts are still missing a receipt, like real life
          const missingReceipt = intended === 'DRAFT' && needsReceipt && rand() < 0.5;
          if (needsReceipt && !missingReceipt) {
            const rid = new Types.ObjectId();
            receiptIds.push(rid);
            receipts.push({
              _id: rid,
              orgId,
              uploadedBy: employeeId,
              filename: `${cat.code.toLowerCase()}-${expenseDate.toISOString().slice(0, 10)}.jpg`,
              contentType: 'image/jpeg',
              sizeBytes: 180_000 + Math.floor(rand() * 900_000),
              sha256: createHash('sha256').update(rid.toHexString()).digest('hex'),
              storage: { kind: 'demo' },
            });
          }
          items.push({
            _id: new Types.ObjectId(),
            categoryId: catDoc._id,
            merchant: pick(cat.merchants),
            description: PURPOSES[cat.code],
            expenseDate,
            amountPaise: amount,
            taxPaise: Math.round(amount * 0.05),
            paymentMode: 'personal',
            receiptIds,
          });
        }

        // project-bound categories get a project code; some drafts haven't added it yet
        const needsProject = items.some((it) => catDocs.find((cd) => cd._id.equals(it.categoryId as Types.ObjectId))?.policy?.requiresProject);
        const forgotProject = intended === 'DRAFT' && rand() < 0.5;
        const projectCode = needsProject && !forgotProject ? pick(PROJECTS) : undefined;

        // ---- decide the workflow state from how old the claim is ----
        const lastExpense = Math.max(...items.map((it) => (it.expenseDate as Date).getTime()));
        const createdAt = new Date(Math.min(lastExpense + between(2, 30) * HOUR, now.getTime() - HOUR));
        const submittedAt = new Date(Math.min(createdAt.getTime() + between(1, 20) * HOUR, now.getTime() - 30 * 60 * 1000));

        const empHistory = history.get(u.key) ?? [];
        const violations = evaluateClaim(
          {
            projectCode,
            items: items.map((it) => ({
              categoryId: String(it.categoryId),
              amountPaise: it.amountPaise as number,
              expenseDate: it.expenseDate as Date,
              receiptCount: (it.receiptIds as unknown[]).length,
            })),
          },
          policyCats,
          empHistory,
          submittedAt,
        );
        items.forEach((it, idx) => {
          it.violations = violations[idx];
          if (violations[idx].some((v) => v.severity === 'soft')) {
            it.justification = pick([
              'Client meeting ran late; only option nearby.',
              'Prices were higher due to the festival season.',
              'Booked last minute at the client\'s request.',
              'Shared with two colleagues; split not possible on the bill.',
            ]);
          }
        });

        const roll = rand();
        let status: ClaimStatus;
        if (hasHardViolation(violations)) status = 'DRAFT';
        else if (m.offset >= 2) status = roll < 0.06 ? 'REJECTED' : 'REIMBURSED';
        else if (m.offset === 1) status = roll < 0.05 ? 'REJECTED' : roll < 0.45 ? 'FINANCE_APPROVED' : 'REIMBURSED';
        else status = intended!;

        // ---- build approvals and the audit trail consistently with the state ----
        const claimId = new Types.ObjectId();
        const approvals: Record<string, unknown>[] = [];
        const claimEvents: Record<string, unknown>[] = [];
        const ev = (type: string, actorId: Types.ObjectId, at: Date, fromStatus?: ClaimStatus, toStatus?: ClaimStatus, comment?: string) =>
          claimEvents.push({ orgId, claimId, actorId, type, at, fromStatus, toStatus, comment });
        const step = (prev: Date, minH: number, maxH: number) => new Date(Math.min(prev.getTime() + between(minH, maxH) * HOUR, now.getTime() - 10 * 60 * 1000));

        ev('created', employeeId, createdAt, undefined, 'DRAFT');
        let t = submittedAt;
        let currentApproverId: Types.ObjectId | undefined;
        let reimbursedAt: Date | undefined;

        if (status !== 'DRAFT') {
          ev('submitted', employeeId, t, 'DRAFT', 'SUBMITTED');

          if (status === 'SUBMITTED') currentApproverId = firstApprover;
          else if (status === 'RETURNED' || (status === 'REJECTED' && managerStage)) {
            t = step(t, 3, 30);
            const decision = status === 'RETURNED' ? 'returned' : 'rejected';
            const comment =
              status === 'RETURNED'
                ? 'Please attach the itemised bill, not the card slip.'
                : 'Personal expense; not covered by company policy.';
            approvals.push({ level: managerStage ? 'manager' : 'finance', approverId: firstApprover, decision, comment, at: t });
            ev(decision, firstApprover, t, 'SUBMITTED', status, comment);
          } else {
            if (managerStage) {
              t = step(t, 3, 36);
              approvals.push({ level: 'manager', approverId: firstApprover, decision: 'approved', at: t });
              ev('approved', firstApprover, t, 'SUBMITTED', 'MANAGER_APPROVED');
            }
            if (status === 'MANAGER_APPROVED') currentApproverId = finance;
            else if (status === 'REJECTED') {
              t = step(t, 3, 48);
              const comment = 'Duplicate of an earlier claim.';
              approvals.push({ level: 'finance', approverId: finance, decision: 'rejected', comment, at: t });
              ev('rejected', finance, t, managerStage ? 'MANAGER_APPROVED' : 'SUBMITTED', 'REJECTED', comment);
            } else {
              t = step(t, 3, 48);
              approvals.push({ level: 'finance', approverId: finance, decision: 'approved', at: t });
              ev('approved', finance, t, managerStage ? 'MANAGER_APPROVED' : 'SUBMITTED', 'FINANCE_APPROVED');
              if (status === 'REIMBURSED') {
                t = step(t, 24, 120);
                reimbursedAt = t;
                ev('reimbursed', finance, t, 'FINANCE_APPROVED', 'REIMBURSED');
              }
            }
          }
        }

        // employees' active spend feeds the day/month limits of their later claims
        if (status !== 'REJECTED') {
          empHistory.push(
            ...items.map((it) => ({ categoryId: String(it.categoryId), amountPaise: it.amountPaise as number, expenseDate: it.expenseDate as Date })),
          );
          history.set(u.key, empHistory);
        }

        const mainItem = items[0];
        claims.push({
          _id: claimId,
          orgId,
          employeeId,
          departmentId: deptIds[u.dept],
          title: `${CATEGORIES.find((c) => c.code === mainCat.code)!.name} – ${(mainItem.expenseDate as Date).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}`,
          purpose: PURPOSES[mainCat.code],
          projectCode,
          status,
          items,
          totalPaise: items.reduce((s, it) => s + (it.amountPaise as number), 0),
          approvals,
          currentApproverId,
          currentLevel: status === 'SUBMITTED' ? (managerStage ? 'manager' : 'finance') : status === 'MANAGER_APPROVED' ? 'finance' : undefined,
          submittedAt: status === 'DRAFT' ? undefined : submittedAt,
          reimbursedAt,
          createdAt,
          updatedAt: (claimEvents[claimEvents.length - 1] as { at: Date }).at,
        });
        events.push(...claimEvents);
      }
    }
  }

  // claim numbers in creation order: EXP-<year>-000001
  claims.sort((a, b) => (a.createdAt as Date).getTime() - (b.createdAt as Date).getTime());
  const perYear = new Map<number, number>();
  for (const c of claims) {
    const year = new Date((c.createdAt as Date).getTime() + 330 * 60 * 1000).getUTCFullYear();
    const next = (perYear.get(year) ?? 0) + 1;
    perYear.set(year, next);
    c.number = `EXP-${year}-${String(next).padStart(6, '0')}`;
  }

  // reimbursed claims were paid in monthly payout batches
  const batches: Record<string, unknown>[] = [];
  const payoutSeq = new Map<number, number>();
  const reimbursedByMonth = new Map<string, Record<string, unknown>[]>();
  for (const c of claims.filter((x) => x.status === 'REIMBURSED')) {
    const key = new Date((c.reimbursedAt as Date).getTime() + 330 * 60 * 1000).toISOString().slice(0, 7);
    reimbursedByMonth.set(key, [...(reimbursedByMonth.get(key) ?? []), c]);
  }
  for (const [, group] of [...reimbursedByMonth.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const paidAt = new Date(Math.max(...group.map((c) => (c.reimbursedAt as Date).getTime())));
    const year = new Date(paidAt.getTime() + 330 * 60 * 1000).getUTCFullYear();
    const seq = (payoutSeq.get(year) ?? 0) + 1;
    payoutSeq.set(year, seq);
    const batchId = new Types.ObjectId();
    group.forEach((c) => (c.reimbursementBatchId = batchId));
    batches.push({
      _id: batchId,
      orgId,
      number: `PAY-${year}-${String(seq).padStart(4, '0')}`,
      claimIds: group.map((c) => c._id),
      claimCount: group.length,
      employeeCount: new Set(group.map((c) => String(c.employeeId))).size,
      totalPaise: group.reduce((sum, c) => sum + (c.totalPaise as number), 0),
      status: 'paid',
      createdBy: finance,
      paidBy: finance,
      paidAt,
      paymentReference: `UTR${String(240000000000 + Math.floor(rand() * 9_999_999)).padStart(12, '0')}`,
      createdAt: paidAt,
      updatedAt: paidAt,
    });
  }

  await Receipt.insertMany(receipts);
  await Claim.insertMany(claims, { timestamps: false } as never);
  await ReimbursementBatch.insertMany(batches, { timestamps: false } as never);
  await Counter.insertMany([...payoutSeq.entries()].map(([year, seq]) => ({ orgId, key: `payout-${year}`, seq })));
  await ClaimEvent.insertMany(events);

  const counts = {
    departments: DEPARTMENTS.length,
    users: USERS.length,
    categories: CATEGORIES.length,
    budgets: months.length * DEPARTMENTS.length,
    claims: claims.length,
    claimEvents: events.length,
    receipts: receipts.length,
    payoutBatches: batches.length,
  };
  log(`Demo company created: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')}`);
  return { created: true, orgId: orgId.toHexString(), counts, logins: USERS.map((u) => ({ email: u.email, roles: u.roles })) };
}
