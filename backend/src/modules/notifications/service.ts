import { Types } from 'mongoose';
import { Notification, User, type NotificationDoc } from '../../models';
import { formatInr } from '../policy/evaluate';

type NotificationType = NotificationDoc['type'];

export interface NotifyInput {
  type: NotificationType;
  title: string;
  body?: string;
  claimId?: Types.ObjectId;
  /** Where clicking the notification goes; defaults to the claim. */
  link?: string;
}

/** Creates one notification per recipient (duplicates and empty lists are ignored). */
export async function notify(orgId: Types.ObjectId, userIds: (Types.ObjectId | string | null | undefined)[], input: NotifyInput) {
  const unique = [...new Set(userIds.filter(Boolean).map(String))];
  if (!unique.length) return;
  await Notification.insertMany(
    unique.map((userId) => ({
      orgId,
      userId: new Types.ObjectId(userId),
      type: input.type,
      title: input.title.slice(0, 200),
      body: input.body?.slice(0, 500),
      claimId: input.claimId,
      link: input.link ?? (input.claimId ? `/claims/${input.claimId}` : undefined),
    })),
  );
}

/** Active finance users, optionally excluding some people (the employee, the manager who approved). */
export async function financeUserIds(orgId: Types.ObjectId, exclude: (Types.ObjectId | string)[] = []): Promise<Types.ObjectId[]> {
  const excluded = exclude.map((id) => new Types.ObjectId(String(id)));
  const users = await User.find({ orgId, status: 'active', roles: 'finance', _id: { $nin: excluded } }, { _id: 1 }).lean();
  return users.map((u) => u._id);
}

export const claimLabel = (c: { number: string; title: string; totalPaise: number }) => `${c.number} “${c.title}” (${formatInr(c.totalPaise)})`;

/** Notifications when an employee submits (called from the claims service). */
export async function notifySubmitted(orgId: Types.ObjectId, claim: { _id: Types.ObjectId; employeeId: Types.ObjectId; currentLevel?: string | null; currentApproverId?: Types.ObjectId | null; number: string; title: string; totalPaise: number }) {
  const employee = await User.findById(claim.employeeId, { name: 1 }).lean();
  const recipients = claim.currentLevel === 'finance' ? await financeUserIds(orgId, [claim.employeeId]) : [claim.currentApproverId];
  await notify(orgId, recipients, {
    type: 'approval_requested',
    title: `${employee?.name ?? 'An employee'} submitted a claim for your approval`,
    body: claimLabel(claim),
    claimId: claim._id,
  });
}

