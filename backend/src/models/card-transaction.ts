import { Schema, model, type InferSchemaType } from 'mongoose';
import { orgIdField, paiseField } from './common';

export const CARD_TXN_STATUSES = ['unmatched', 'matched', 'ignored'] as const;
export type CardTxnStatus = (typeof CARD_TXN_STATUSES)[number];

/**
 * One charge from a corporate card statement. Only the last four digits of the card are
 * ever stored; the importer discards the rest of the card number and does not keep the file.
 */
const cardTransactionSchema = new Schema(
  {
    orgId: orgIdField,
    importId: { type: Schema.Types.ObjectId, ref: 'CardImport', required: true },
    cardLast4: { type: String, required: true, match: /^\d{4}$/ },
    holderUserId: { type: Schema.Types.ObjectId, ref: 'User' }, // null while the card is not assigned to anyone
    txnDate: { type: Date, required: true }, // noon IST of the transaction date
    merchant: { type: String, required: true, trim: true, maxlength: 200 },
    reference: { type: String, trim: true, maxlength: 60 },
    amountPaise: { ...paiseField, min: 1 },
    currency: { type: String, default: 'INR', enum: ['INR'] },
    /** Same card, date, amount, merchant and reference (plus position among identical rows) = same charge. */
    dedupeKey: { type: String, required: true },
    status: { type: String, enum: CARD_TXN_STATUSES, default: 'unmatched', required: true },
    matchedClaimId: { type: Schema.Types.ObjectId, ref: 'Claim' },
    matchedItemId: { type: Schema.Types.ObjectId },
    matchedBy: { type: String, enum: ['auto', 'manual'] },
    matchedByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    matchedAt: Date,
    ignoredReason: { type: String, trim: true, maxlength: 200 },
    ignoredByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    lastRemindedAt: Date,
  },
  { timestamps: true },
);
cardTransactionSchema.index({ orgId: 1, dedupeKey: 1 }, { unique: true });
cardTransactionSchema.index({ orgId: 1, status: 1, txnDate: -1 });
cardTransactionSchema.index({ orgId: 1, holderUserId: 1, status: 1 });
cardTransactionSchema.index({ orgId: 1, matchedClaimId: 1 });

export type CardTransactionDoc = InferSchemaType<typeof cardTransactionSchema>;
export const CardTransaction = model('CardTransaction', cardTransactionSchema, 'card_transactions');
