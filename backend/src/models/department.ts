import { Schema, model, type InferSchemaType } from 'mongoose';
import { orgIdField } from './common';

const departmentSchema = new Schema(
  {
    orgId: orgIdField,
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, uppercase: true, trim: true },
    costCentre: { type: String, trim: true },
    headUserId: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
departmentSchema.index({ orgId: 1, code: 1 }, { unique: true });

export type DepartmentDoc = InferSchemaType<typeof departmentSchema>;
export const Department = model('Department', departmentSchema, 'departments');
