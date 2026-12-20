export { Organization } from './organization';
export { Department } from './department';
export { User } from './user';
export { Category } from './category';
export { Receipt } from './receipt';
export { Claim } from './claim';
export { ClaimEvent } from './claim-event';
export { Budget } from './budget';
export { RefreshToken } from './refresh-token';
export { Counter } from './counter';
export { Notification } from './notification';
export type { NotificationDoc } from './notification';
export { ReimbursementBatch } from './reimbursement-batch';
export { CardImport } from './card-import';
export { CardTransaction, CARD_TXN_STATUSES, type CardTxnStatus } from './card-transaction';
export * from './common';

import { Organization } from './organization';
import { Department } from './department';
import { User } from './user';
import { Category } from './category';
import { Receipt } from './receipt';
import { Claim } from './claim';
import { ClaimEvent } from './claim-event';
import { Budget } from './budget';
import { RefreshToken } from './refresh-token';
import { Counter } from './counter';
import { Notification } from './notification';
import { ReimbursementBatch } from './reimbursement-batch';
import { CardImport } from './card-import';
import { CardTransaction } from './card-transaction';

/** All models, for index syncing and tenant-wide cleanup. Later milestones add the rest. */
export const ALL_MODELS = [Organization, Department, User, Category, Receipt, Claim, ClaimEvent, Budget, RefreshToken, Counter, Notification, ReimbursementBatch, CardImport, CardTransaction];

/** Tenant-owned models (every document has orgId). */
export const TENANT_MODELS = [Department, User, Category, Receipt, Claim, ClaimEvent, Budget, RefreshToken, Counter, Notification, ReimbursementBatch, CardImport, CardTransaction];
