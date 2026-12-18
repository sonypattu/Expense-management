import { Schema, model, type InferSchemaType } from 'mongoose';
import { orgIdField, paiseField } from './common';

const budgetSchema = new Schema(
  {
    orgId: orgIdField,
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', default: null }, // null = whole department
    period: {
      type: { type: String, enum: ['month', 'quarter'], required: true },
      start: { type: Date, required: true }, // first day of the period, 00:00 IST stored as UTC
    },
    amountPaise: paiseField,
  },
  { timestamps: true },
);
budgetSchema.index({ orgId: 1, departmentId: 1, categoryId: 1, 'period.start': 1 }, { unique: true });

export type BudgetDoc = InferSchemaType<typeof budgetSchema>;
export const Budget = model('Budget', budgetSchema, 'budgets');
