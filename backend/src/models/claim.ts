import { Schema, model, type InferSchemaType } from 'mongoose';
import { CLAIM_STATUSES, optionalPaise, orgIdField, paiseField } from './common';

const violationSchema = new Schema(
  {
    rule: { type: String, required: true },
    severity: { type: String, enum: ['soft', 'hard'], required: true },
    message: { type: String, required: true },
  },
  { _id: false },
);

const itemSchema = new Schema({
  categoryId: { type: Schema.Types.ObjectId, ref: 'Category', required: true },
  merchant: { type: String, required: true, trim: true },
  description: { type: String, trim: true },
  expenseDate: { type: Date, required: true },
  amountPaise: { ...paiseField, min: 1 },
  taxPaise: optionalPaise,
  gstin: { type: String, trim: true, uppercase: true },
  paymentMode: { type: String, enum: ['personal', 'corporate_card'], default: 'personal' },
  receiptIds: [{ type: Schema.Types.ObjectId, ref: 'Receipt' }],
  cardTransactionId: { type: Schema.Types.ObjectId, ref: 'CardTransaction' },
  violations: { type: [violationSchema], default: [] },
  justification: { type: String, trim: true },
});

const approvalSchema = new Schema(
  {
    level: { type: String, enum: ['manager', 'finance'], required: true },
    approverId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    decision: { type: String, enum: ['approved', 'rejected', 'returned'], required: true },
    comment: { type: String, trim: true },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const claimSchema = new Schema(
  {
    orgId: orgIdField,
    number: { type: String, required: true }, // EXP-2026-000123
    employeeId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true },
    title: { type: String, required: true, trim: true },
    purpose: { type: String, trim: true },
    projectCode: { type: String, trim: true, uppercase: true },
    status: { type: String, enum: CLAIM_STATUSES, default: 'DRAFT', required: true },
    items: { type: [itemSchema], default: [] },
    totalPaise: { ...paiseField, default: 0 },
    /** Bills paid with the employee's own money: what the company owes them. Card bills are already paid. */
    reimbursablePaise: { ...paiseField, default: 0 },
    currency: { type: String, default: 'INR', enum: ['INR'] },
    approvals: { type: [approvalSchema], default: [] },
    currentApproverId: { type: Schema.Types.ObjectId, ref: 'User' },
    /** Which approval step the claim is waiting for; any finance user can act at the finance step. */
    currentLevel: { type: String, enum: ['manager', 'finance'] },
    submittedAt: Date,
    reimbursedAt: Date,
    reimbursementBatchId: { type: Schema.Types.ObjectId, ref: 'ReimbursementBatch' },
  },
  { timestamps: true },
);

// Keep the totals in sync with the line items.
claimSchema.pre('validate', function () {
  this.totalPaise = this.items.reduce((sum, i) => sum + (i.amountPaise ?? 0), 0);
  this.reimbursablePaise = reimbursableOf(this.items);
});

export const reimbursableOf = (items: { amountPaise?: number | null; paymentMode?: string | null }[]) =>
  items.reduce((sum, i) => sum + (i.paymentMode === 'corporate_card' ? 0 : (i.amountPaise ?? 0)), 0);

claimSchema.index({ orgId: 1, number: 1 }, { unique: true });
claimSchema.index({ orgId: 1, status: 1, currentApproverId: 1 }); // manager inbox
claimSchema.index({ orgId: 1, currentLevel: 1, submittedAt: 1 }); // finance queue
claimSchema.index({ orgId: 1, 'approvals.approverId': 1 }); // decided by me
claimSchema.index({ orgId: 1, employeeId: 1, createdAt: -1 }); // my claims
claimSchema.index({ orgId: 1, departmentId: 1, submittedAt: -1 }); // budgets and reports

export type ClaimDoc = InferSchemaType<typeof claimSchema>;
export const Claim = model('Claim', claimSchema, 'claims');
