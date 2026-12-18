import { Schema } from 'mongoose';

/** Every tenant-owned document carries its organisation id (see docs/SPEC.md section 7). */
export const orgIdField = { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true } as const;

/** Money is always an integer number of paise. */
export const paiseField = {
  type: Number,
  required: true,
  min: 0,
  validate: { validator: Number.isInteger, message: 'Amount must be a whole number of paise' },
} as const;

export const optionalPaise = {
  type: Number,
  min: 0,
  validate: { validator: (v: unknown) => v == null || Number.isInteger(v), message: 'Amount must be a whole number of paise' },
} as const;

export const ROLES = ['employee', 'manager', 'finance', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const CLAIM_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'MANAGER_APPROVED',
  'FINANCE_APPROVED',
  'REIMBURSED',
  'RETURNED',
  'REJECTED',
  'CANCELLED',
] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];
