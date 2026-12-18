import { Schema, model, type InferSchemaType } from 'mongoose';

const organizationSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    settings: {
      currency: { type: String, default: 'INR', enum: ['INR'] },
      fiscalYearStartMonth: { type: Number, default: 4, min: 1, max: 12 }, // April
      approvalLevels: { type: Number, default: 2, enum: [1, 2] },
    },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true },
);

export type OrganizationDoc = InferSchemaType<typeof organizationSchema>;
export const Organization = model('Organization', organizationSchema, 'organizations');
