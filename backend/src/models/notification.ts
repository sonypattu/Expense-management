import { Schema, model, type InferSchemaType } from 'mongoose';
import { orgIdField } from './common';

/** In-app notifications. Kept for 90 days. */
const notificationSchema = new Schema(
  {
    orgId: orgIdField,
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: {
      type: String,
      required: true,
      enum: ['approval_requested', 'claim_approved', 'claim_rejected', 'claim_returned', 'claim_finance_approved', 'claim_withdrawn', 'claim_reimbursed', 'budget_alert', 'card_charges'],
    },
    title: { type: String, required: true, maxlength: 200 },
    body: { type: String, maxlength: 500 },
    link: { type: String, maxlength: 200 },
    claimId: { type: Schema.Types.ObjectId, ref: 'Claim' },
    readAt: Date,
  },
  { timestamps: true },
);
notificationSchema.index({ userId: 1, readAt: 1, createdAt: -1 });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });

export type NotificationDoc = InferSchemaType<typeof notificationSchema>;
export const Notification = model('Notification', notificationSchema, 'notifications');
