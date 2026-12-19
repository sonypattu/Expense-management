import type { Types } from 'mongoose';
import type { AuthContext } from '../../middleware/auth';
import type { ClaimStatus } from '../../models';

/** Pure approval rules (no database access), shared by the claims and approvals modules. */

export type Level = 'manager' | 'finance';

interface ClaimForRules {
  status: string;
  currentLevel?: string | null;
  employeeId: Types.ObjectId;
  currentApproverId?: Types.ObjectId | null;
  submittedAt?: Date | null;
  approvals: { level: string; decision: string; approverId: Types.ObjectId; at: Date }[];
}

export const PENDING: ClaimStatus[] = ['SUBMITTED', 'MANAGER_APPROVED'];

/** The approval step a pending claim is at (older data may lack currentLevel). */
export function levelOf(claim: Pick<ClaimForRules, 'status' | 'currentLevel'>): Level | null {
  if (!PENDING.includes(claim.status as ClaimStatus)) return null;
  if (claim.currentLevel === 'manager' || claim.currentLevel === 'finance') return claim.currentLevel;
  return claim.status === 'MANAGER_APPROVED' ? 'finance' : 'manager';
}

/** Who approved at manager level since the claim was last submitted (for the four-eyes rule). */
function managerApproverThisRound(claim: ClaimForRules): Types.ObjectId | null {
  const since = claim.submittedAt ? new Date(claim.submittedAt).getTime() : 0;
  const a = [...claim.approvals].reverse().find((x) => x.level === 'manager' && x.decision === 'approved' && new Date(x.at).getTime() >= since);
  return a ? a.approverId : null;
}

/**
 * Whether this user may decide on the claim now, and if not, why.
 * Managers decide on claims assigned to them; any finance user decides at the finance step,
 * except the employee themselves and the person who already approved it as manager.
 */
export function canDecide(actor: AuthContext, claim: ClaimForRules): { ok: true; level: Level } | { ok: false; reason: string } {
  const level = levelOf(claim);
  if (!level) return { ok: false, reason: 'This claim is no longer waiting for approval' };
  if (String(claim.employeeId) === actor.userId) return { ok: false, reason: 'You cannot approve your own claim' };
  if (level === 'manager') {
    return String(claim.currentApproverId) === actor.userId ? { ok: true, level } : { ok: false, reason: 'This claim is waiting for another approver' };
  }
  if (!actor.roles.includes('finance')) return { ok: false, reason: 'This claim is waiting for finance' };
  const mgr = managerApproverThisRound(claim);
  if (mgr && String(mgr) === actor.userId) {
    return { ok: false, reason: 'You approved this claim as manager; another finance user must give the final approval' };
  }
  return { ok: true, level };
}

