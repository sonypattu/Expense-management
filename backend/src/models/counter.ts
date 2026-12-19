import { Schema, model } from 'mongoose';
import { orgIdField } from './common';

/** Per-organisation sequences, e.g. key "claim-2026" for claim numbers EXP-2026-000123. */
const counterSchema = new Schema({
  orgId: orgIdField,
  key: { type: String, required: true },
  seq: { type: Number, required: true, default: 0 },
});
counterSchema.index({ orgId: 1, key: 1 }, { unique: true });

export const Counter = model('Counter', counterSchema, 'counters');
