import { Types } from 'mongoose';
import { Claim, Counter } from '../../models';

/** Year in India Standard Time. */
export const istYear = (d: Date) => new Date(d.getTime() + 330 * 60 * 1000).getUTCFullYear();

export const formatClaimNumber = (year: number, seq: number) => `EXP-${year}-${String(seq).padStart(6, '0')}`;

/** Highest sequence already used for that year (e.g. by the demo seed or an import). */
async function maxExisting(orgId: Types.ObjectId, year: number): Promise<number> {
  const prefix = `EXP-${year}-`;
  const last = await Claim.findOne({ orgId, number: { $regex: `^${prefix}\\d{6}$` } })
    .sort({ number: -1 })
    .select({ number: 1 })
    .lean();
  return last ? Number(last.number.slice(prefix.length)) : 0;
}

/**
 * Next claim number for the organisation, e.g. EXP-2026-000081. Atomic and gap-tolerant:
 * concurrent requests always get different numbers. The counter starts after any numbers
 * that already exist, so seeded or imported claims never collide.
 */
export async function nextClaimNumber(orgId: Types.ObjectId, now = new Date()): Promise<string> {
  const year = istYear(now);
  const key = `claim-${year}`;
  if (!(await Counter.exists({ orgId, key }))) {
    try {
      await Counter.updateOne({ orgId, key }, { $setOnInsert: { seq: await maxExisting(orgId, year) } }, { upsert: true });
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err; // another request created it first
    }
  }
  const counter = await Counter.findOneAndUpdate({ orgId, key }, { $inc: { seq: 1 } }, { new: true }).lean();
  return formatClaimNumber(year, counter!.seq);
}
