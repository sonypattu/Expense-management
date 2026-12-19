import { Types } from 'mongoose';
import { canDecide, levelOf } from '../src/modules/approvals/rules';
import type { AuthContext } from '../src/middleware/auth';

const id = () => new Types.ObjectId();
const employee = id();
const manager = id();
const financeA = id();
const financeB = id();
const actor = (userId: Types.ObjectId, roles: AuthContext['roles']): AuthContext => ({ userId: String(userId), orgId: 'o', roles });

const submittedAt = new Date('2026-12-18T10:00:00Z');
const base = { employeeId: employee, submittedAt, approvals: [] as { level: string; decision: string; approverId: Types.ObjectId; at: Date }[] };

describe('levelOf', () => {
  it('uses the stored level, and derives it for older data', () => {
    expect(levelOf({ status: 'SUBMITTED', currentLevel: 'finance' })).toBe('finance');
    expect(levelOf({ status: 'SUBMITTED' })).toBe('manager');
    expect(levelOf({ status: 'MANAGER_APPROVED' })).toBe('finance');
    expect(levelOf({ status: 'DRAFT', currentLevel: 'manager' })).toBeNull();
  });
});

describe('canDecide', () => {
  const atManager = { ...base, status: 'SUBMITTED', currentLevel: 'manager', currentApproverId: manager };
  const atFinance = {
    ...base,
    status: 'MANAGER_APPROVED',
    currentLevel: 'finance',
    currentApproverId: financeA,
    approvals: [{ level: 'manager', decision: 'approved', approverId: manager, at: new Date('2026-12-18T12:00:00Z') }],
  };

  it('lets the assigned manager decide at the manager step, nobody else', () => {
    expect(canDecide(actor(manager, ['employee', 'manager']), atManager)).toEqual({ ok: true, level: 'manager' });
    expect(canDecide(actor(financeA, ['employee', 'finance']), atManager).ok).toBe(false);
    expect(canDecide(actor(id(), ['employee', 'manager']), atManager).ok).toBe(false);
  });

  it('lets any finance user decide at the finance step', () => {
    expect(canDecide(actor(financeA, ['employee', 'finance']), atFinance).ok).toBe(true);
    expect(canDecide(actor(financeB, ['employee', 'finance']), atFinance).ok).toBe(true);
    expect(canDecide(actor(id(), ['employee', 'manager']), atFinance).ok).toBe(false);
  });

  it('never lets employees decide on their own claims, whatever their roles', () => {
    const result = canDecide(actor(employee, ['employee', 'manager', 'finance', 'admin']), { ...atFinance, employeeId: employee });
    expect(result).toEqual({ ok: false, reason: 'You cannot approve your own claim' });
  });

  it('applies the four-eyes rule: the manager approver cannot also give the final approval', () => {
    const managerWithFinance = actor(manager, ['employee', 'manager', 'finance']);
    const result = canDecide(managerWithFinance, atFinance);
    expect(result.ok).toBe(false);
    expect((result as { reason: string }).reason).toMatch(/another finance user/);
  });

  it('only counts manager approvals from the current submission round', () => {
    const resubmitted = { ...atFinance, submittedAt: new Date('2026-12-19T09:00:00Z') }; // older approval is from before resubmission
    expect(canDecide(actor(manager, ['employee', 'manager', 'finance']), resubmitted).ok).toBe(true);
  });

  it('refuses claims that are no longer pending', () => {
    expect(canDecide(actor(financeA, ['finance']), { ...base, status: 'FINANCE_APPROVED' }).ok).toBe(false);
  });
});
