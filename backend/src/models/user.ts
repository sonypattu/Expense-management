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
    /** Last four digits of the corporate cards issued to this person (never the full number). */
    cardLast4s: { type: [{ type: String, match: /^\d{4}$/ }], default: [] },
    status: { type: String, enum: ['invited', 'active', 'disabled'], default: 'invited' },
    lastLoginAt: Date,
    // invitations: only the SHA-256 hash of the invite token is stored
    inviteTokenHash: { type: String, select: false },
    inviteExpiresAt: Date,
  },
  { timestamps: true },
);
// Emails are unique across the platform, so people sign in with just their email.
userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ orgId: 1, status: 1 });
userSchema.index({ orgId: 1, managerId: 1 });
userSchema.index({ orgId: 1, cardLast4s: 1 });

// Never leak the password hash in API responses.
userSchema.set('toJSON', {
  transform: (_doc, ret: Record<string, unknown>) => {
    delete ret.passwordHash;
    delete ret.inviteTokenHash;
    delete ret.__v;
    return ret;
  },
});

export type UserDoc = InferSchemaType<typeof userSchema>;
export const User = model('User', userSchema, 'users');
