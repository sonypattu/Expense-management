import type { Request } from 'express';
import { Types } from 'mongoose';
import { User } from '../../models';
import { authOf, hasRole } from '../../middleware/auth';

/**
 * Who may see an employee's claims and receipts:
 * the employee, their direct manager, and finance or admin users of the same organisation.
 * (The caller has already scoped the claim to the organisation.)
 */
export async function canViewEmployeeData(req: Request, employeeId: Types.ObjectId | string): Promise<boolean> {
  const { userId, orgId } = authOf(req);
  if (String(employeeId) === userId) return true;
  if (hasRole(req, 'finance', 'admin')) return true;
  if (!hasRole(req, 'manager')) return false;
  return !!(await User.exists({ _id: employeeId, orgId, managerId: new Types.ObjectId(userId) }));
}
