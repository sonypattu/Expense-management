import { Schema, model, type InferSchemaType } from 'mongoose';
import { orgIdField, paiseField } from './common';

/** A record of one statement upload: what came in and what happened to each row. The file itself is not kept. */
const cardImportSchema = new Schema(
  {
    orgId: orgIdField,
    fileName: { type: String, required: true, trim: true, maxlength: 200 },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    rowCount: { type: Number, required: true, min: 0 },
    importedCount: { type: Number, required: true, min: 0 },
    duplicateCount: { type: Number, required: true, min: 0 },
    skippedCount: { type: Number, required: true, min: 0 }, // credits, refunds, payments
    errorCount: { type: Number, required: true, min: 0 },
    autoMatchedCount: { type: Number, default: 0, min: 0 },
    totalPaise: { ...paiseField, default: 0 },
    firstTxnDate: Date,
    lastTxnDate: Date,
    errors: {
      type: [new Schema({ row: Number, message: String }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true, suppressReservedKeysWarning: true },
);
cardImportSchema.index({ orgId: 1, createdAt: -1 });

export type CardImportDoc = InferSchemaType<typeof cardImportSchema>;
export const CardImport = model('CardImport', cardImportSchema, 'card_imports');
