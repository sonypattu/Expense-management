import { Schema, model, type InferSchemaType } from 'mongoose';
import { CLAIM_STATUSES, orgIdField } from './common';

/** Append-only audit trail for claims. Never updated or deleted by the application. */
const claimEventSchema = new Schema({
  orgId: orgIdField,
  claimId: { type: Schema.Types.ObjectId, ref: 'Claim', required: true },
  actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  type: {
    type: String,
    required: true,
    enum: ['created', 'updated', 'submitted', 'approved', 'rejected', 'returned', 'cancelled', 'reimbursed', 'card_matched', 'card_unmatched'],
  },
  fromStatus: { type: String, enum: CLAIM_STATUSES },
  toStatus: { type: String, enum: CLAIM_STATUSES },
  comment: { type: String, trim: true },
  at: { type: Date, required: true, default: Date.now },
});
claimEventSchema.index({ orgId: 1, claimId: 1, at: 1 });

export type ClaimEventDoc = InferSchemaType<typeof claimEventSchema>;
export const ClaimEvent = model('ClaimEvent', claimEventSchema, 'claim_events');
