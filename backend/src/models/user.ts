import { Schema, model, type InferSchemaType } from 'mongoose';
import { orgIdField, ROLES } from './common';

const userSchema = new Schema(
  {
    orgId: orgIdField,
    email: { type: String, required: true, lowercase: true, trim: true },
    passwordHash: { type: String, select: false }, // empty for invited users
    name: { type: String, required: true, trim: true },
    roles: {
      type: [{ type: String, enum: ROLES }],
      default: ['employee'],
      validate: { validator: (v: string[]) => v.length > 0, message: 'A user needs at least one role' },
    },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true },
    managerId: { type: Schema.Types.ObjectId, ref: 'User' },
    employeeCode: { type: String, trim: true },
    status: { type: String, enum: ['invited', 'active', 'disabled'], default: 'invited' },
    lastLoginAt: Date,
  },
  { timestamps: true },
);
userSchema.index({ orgId: 1, email: 1 }, { unique: true });
userSchema.index({ orgId: 1, managerId: 1 });

// Never leak the password hash in API responses.
userSchema.set('toJSON', {
  transform: (_doc, ret: Record<string, unknown>) => {
    delete ret.passwordHash;
    return ret;
  },
});

export type UserDoc = InferSchemaType<typeof userSchema>;
export const User = model('User', userSchema, 'users');
