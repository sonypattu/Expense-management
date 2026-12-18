import { Schema, model, type InferSchemaType } from 'mongoose';
import { orgIdField } from './common';

/**
 * Refresh tokens are stored only as SHA-256 hashes and rotated on every use.
 * Presenting an already-rotated token revokes every session of that user (reuse detection).
 */
const refreshTokenSchema = new Schema(
  {
    orgId: orgIdField,
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
    revokedAt: Date,
    replacedByHash: String,
    userAgent: String,
  },
  { timestamps: true },
);
// MongoDB deletes expired tokens automatically.
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type RefreshTokenDoc = InferSchemaType<typeof refreshTokenSchema>;
export const RefreshToken = model('RefreshToken', refreshTokenSchema, 'refresh_tokens');
