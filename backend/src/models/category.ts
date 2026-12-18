import { Schema, model, type InferSchemaType } from 'mongoose';
import { optionalPaise, orgIdField } from './common';

/** Policy rules per category (docs/SPEC.md section 5). All limits are in paise. */
const policySchema = new Schema(
  {
    maxPerItemPaise: optionalPaise,
    maxPerDayPaise: optionalPaise,
    maxPerMonthPaise: optionalPaise,
    receiptRequiredAbovePaise: optionalPaise,
    blocked: { type: Boolean, default: false },
    maxAgeDays: { type: Number, min: 1 },
    requiresProject: { type: Boolean, default: false },
  },
  { _id: false },
);

const categorySchema = new Schema(
  {
    orgId: orgIdField,
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, uppercase: true, trim: true },
    icon: { type: String, default: 'receipt' },
    glCode: { type: String, trim: true },
    active: { type: Boolean, default: true },
    policy: { type: policySchema, default: () => ({}) },
  },
  { timestamps: true },
);
categorySchema.index({ orgId: 1, code: 1 }, { unique: true });

export type CategoryDoc = InferSchemaType<typeof categorySchema>;
export type CategoryPolicy = InferSchemaType<typeof policySchema>;
export const Category = model('Category', categorySchema, 'categories');
