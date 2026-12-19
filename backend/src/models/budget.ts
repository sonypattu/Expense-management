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
    /** When the 80% and 100% alerts were sent for this period (each is sent once). */
    alerts: {
      warnedAt: Date,
      exceededAt: Date,
    },
  },
  { timestamps: true },
);
budgetSchema.index({ orgId: 1, departmentId: 1, categoryId: 1, 'period.start': 1 }, { unique: true });

export type BudgetDoc = InferSchemaType<typeof budgetSchema>;
export const Budget = model('Budget', budgetSchema, 'budgets');
