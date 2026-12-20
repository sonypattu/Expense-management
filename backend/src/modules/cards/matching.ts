import { merchantKey } from './statement';

/**
 * How well a card charge fits a bill on a claim. Pure, so the rules are easy to test and explain:
 * the amount must be identical and the dates close for an automatic match; the merchant name
 * only breaks ties, because card statements often show a different trading name.
 */

export interface TxnLike {
  id: string;
  ymd: string;
  amountPaise: number;
  merchant: string;
}
export interface ItemLike {
  claimId: string;
  itemId: string;
  ymd: string;
  amountPaise: number;
  merchant: string;
}

export const AUTO_MAX_DAYS = 3;
export const SUGGEST_MAX_DAYS = 10;
const TIE_GAP = 10;

const days = (a: string, b: string) => Math.round(Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

/** 0..1: shared words of three letters or more, or one name containing the other. */
export function merchantSimilarity(a: string, b: string): number {
  const ka = merchantKey(a);
  const kb = merchantKey(b);
  if (!ka || !kb) return 0;
  if (ka.includes(kb) || kb.includes(ka)) return 1;
  const ta = new Set(ka.split(' ').filter((w) => w.length >= 3));
  const tb = new Set(kb.split(' ').filter((w) => w.length >= 3));
  if (!ta.size || !tb.size) return 0;
  const shared = [...ta].filter((w) => tb.has(w)).length;
  return shared / Math.min(ta.size, tb.size);
}

export interface Scored<T> {
  item: T;
  score: number;
  dayDiff: number;
  exactAmount: boolean;
  merchant: number;
}

export function score<T extends ItemLike>(txn: TxnLike, item: T): Scored<T> {
  const dayDiff = days(txn.ymd, item.ymd);
  const exactAmount = txn.amountPaise === item.amountPaise;
  const merchant = merchantSimilarity(txn.merchant, item.merchant);
  const amountGap = Math.abs(txn.amountPaise - item.amountPaise) / Math.max(txn.amountPaise, 1);
  const s = 100 - 12 * dayDiff + 15 * merchant - (exactAmount ? 0 : 30 + Math.round(amountGap * 200));
  return { item, score: s, dayDiff, exactAmount, merchant };
}

/** Bills that could be this charge, best first: within 10 days and 10% of the amount. */
export function suggestions<T extends ItemLike>(txn: TxnLike, items: T[]): Scored<T>[] {
  return items
    .map((i) => score(txn, i))
    .filter((s) => s.dayDiff <= SUGGEST_MAX_DAYS && Math.abs(txn.amountPaise - s.item.amountPaise) <= txn.amountPaise * 0.1)
    .sort((a, b) => b.score - a.score);
}

/** The bill to match automatically, or null when there is none or it is not clear which one. */
export function autoPick<T extends ItemLike>(txn: TxnLike, items: T[]): Scored<T> | null {
  const sure = items.map((i) => score(txn, i)).filter((s) => s.exactAmount && s.dayDiff <= AUTO_MAX_DAYS).sort((a, b) => b.score - a.score);
  if (!sure.length) return null;
  if (sure.length > 1 && sure[0].score - sure[1].score < TIE_GAP) return null;
  return sure[0];
}

/**
 * Matches many charges against many bills; each bill is used once. Charges are taken oldest
 * first, and a charge that ties between bills is left for a person to decide.
 */
export function autoMatchAll<T extends ItemLike>(txns: TxnLike[], items: T[]): { txnId: string; item: T; score: number }[] {
  const free = new Map(items.map((i) => [i.itemId, i]));
  const out: { txnId: string; item: T; score: number }[] = [];
  for (const t of [...txns].sort((a, b) => a.ymd.localeCompare(b.ymd) || a.id.localeCompare(b.id))) {
    const pick = autoPick(t, [...free.values()]);
    if (pick) {
      out.push({ txnId: t.id, item: pick.item, score: pick.score });
      free.delete(pick.item.itemId);
    }
  }
  return out;
}
