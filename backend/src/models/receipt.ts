import { Schema, model, type InferSchemaType } from 'mongoose';
import { orgIdField } from './common';

const receiptSchema = new Schema(
  {
    orgId: orgIdField,
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    filename: { type: String, required: true },
    contentType: { type: String, required: true, enum: ['image/jpeg', 'image/png', 'application/pdf'] },
    sizeBytes: { type: Number, required: true, min: 0 },
    sha256: { type: String, required: true },
    // 'gridfs' = file stored in MongoDB GridFS (M3); 'demo' = seeded placeholder with no file
    storage: {
      kind: { type: String, enum: ['gridfs', 'demo'], required: true },
      fileId: Schema.Types.ObjectId,
    },
    extracted: Schema.Types.Mixed, // Phase 2: AI receipt reading output
  },
  { timestamps: true },
);
receiptSchema.index({ orgId: 1, sha256: 1 }); // duplicate-receipt detection

export type ReceiptDoc = InferSchemaType<typeof receiptSchema>;
export const Receipt = model('Receipt', receiptSchema, 'receipts');
