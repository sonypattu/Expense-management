import { Schema, model, type InferSchemaType } from 'mongoose';
import { orgIdField, paiseField } from './common';

/**
 * A payout run: finance groups approved claims, exports the payout file for the bank,
 * then records the payment reference. The platform records payouts; it does not move money.
 */
const batchSchema = new Schema(
  {
    orgId: orgIdField,
    number: { type: String, required: true }, // PAY-2026-0001
    claimIds: [{ type: Schema.Types.ObjectId, ref: 'Claim' }],
    claimCount: { type: Number, required: true, min: 1 },
    employeeCount: { type: Number, required: true, min: 1 },
    totalPaise: paiseField,
    status: { type: String, enum: ['draft', 'paid'], default: 'draft', required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    paidAt: Date,
    paidBy: { type: Schema.Types.ObjectId, ref: 'User' },
    paymentReference: { type: String, trim: true, maxlength: 60 },
    note: { type: String, trim: true, maxlength: 300 },
  },
  { timestamps: true },
);
batchSchema.index({ orgId: 1, number: 1 }, { unique: true });
batchSchema.index({ orgId: 1, status: 1, createdAt: -1 });

export type ReimbursementBatchDoc = InferSchemaType<typeof batchSchema>;
export const ReimbursementBatch = model('ReimbursementBatch', batchSchema, 'reimbursement_batches');
