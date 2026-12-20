import { Types } from 'mongoose';
import { AppError } from '../../middleware/errors';
import { CardImport, CardTransaction, Claim, ClaimEvent, User, type CardTxnStatus, type ClaimStatus } from '../../models';
import { toCsv, paiseToDecimal } from '../../lib/csv';
import { formatInr as formatInrPlain } from '../policy/evaluate';
import { notify } from '../notifications/service';
import { autoMatchAll, suggestions, type ItemLike } from './matching';
import { parseStatement, StatementError, type ParsedRow } from './statement';

/** Claims whose card bills can be matched: submitted or later, and not rejected or withdrawn. Editable claims are left alone. */
export const MATCHABLE: ClaimStatus[] = ['SUBMITTED', 'MANAGER_APPROVED', 'FINANCE_APPROVED', 'REIMBURSED'];

const ymdIst = (d: Date) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const last4Label = (l4: string) => `card ending ${l4}`;

type TxnLean = Awaited<ReturnType<typeof loadTxn>>;
interface CandidateItem extends ItemLike {
  claimNumber: string;
  claimTitle: string;
  claimStatus: string;
  employeeId: string;
  categoryId: string;
}

async function loadTxn(orgId: Types.ObjectId, id: Types.ObjectId) {
  const txn = await CardTransaction.findOne({ _id: id, orgId }).lean();
  if (!txn) throw new AppError(404, 'NOT_FOUND', 'Card transaction not found');
  return txn;
}

/** last 4 digits → holder, for every card assigned in the organisation. */
async function holderMap(orgId: Types.ObjectId) {
  const users = await User.find({ orgId, 'cardLast4s.0': { $exists: true } }, { cardLast4s: 1, name: 1 }).lean();
  const map = new Map<string, { id: Types.ObjectId; name: string }>();
  for (const u of users) for (const l4 of u.cardLast4s ?? []) map.set(l4, { id: u._id, name: u.name });
  return map;
}

// ---------- import ----------

function parseOrThrow(text: string) {
  try {
    return parseStatement(text);
  } catch (err) {
    if (err instanceof StatementError) throw new AppError(422, 'BAD_STATEMENT', err.message);
    throw err;
  }
}

/** What an import would do, without saving anything: recognised columns, new vs already imported rows, unknown cards, problems. */
export async function previewStatement(orgId: Types.ObjectId, text: string) {
  const parsed = parseOrThrow(text);
  const [holders, existing] = await Promise.all([holderMap(orgId), existingKeys(orgId, parsed.rows)]);
  const fresh = parsed.rows.filter((r) => !existing.has(r.dedupeKey));
  const unknownCards = [...new Set(fresh.filter((r) => !holders.has(r.cardLast4)).map((r) => r.cardLast4))].sort();
  return {
    columns: parsed.columns,
    statementCard: parsed.statementCard,
    rowCount: parsed.rows.length + parsed.skipped.length + parsed.errors.length,
    newCount: fresh.length,
    duplicateCount: parsed.rows.length - fresh.length,
    skipped: parsed.skipped,
    errors: parsed.errors.slice(0, 50),
    errorCount: parsed.errors.length,
    unknownCards,
    fullCardNumbersSeen: parsed.fullCardNumbersSeen,
    totalPaise: fresh.reduce((s, r) => s + r.amountPaise, 0),
    firstDate: fresh.length ? fresh.reduce((a, r) => (r.ymd < a ? r.ymd : a), fresh[0].ymd) : null,
    lastDate: fresh.length ? fresh.reduce((a, r) => (r.ymd > a ? r.ymd : a), fresh[0].ymd) : null,
    sample: fresh.slice(0, 8).map((r) => ({ row: r.row, date: r.ymd, cardLast4: r.cardLast4, holderName: holders.get(r.cardLast4)?.name ?? null, merchant: r.merchant, amountPaise: r.amountPaise })),
  };
}

async function existingKeys(orgId: Types.ObjectId, rows: ParsedRow[]) {
  if (!rows.length) return new Set<string>();
  const found = await CardTransaction.find({ orgId, dedupeKey: { $in: rows.map((r) => r.dedupeKey) } }, { dedupeKey: 1 }).lean();
  return new Set(found.map((t) => t.dedupeKey));
}

export async function importStatement(orgId: Types.ObjectId, actorId: Types.ObjectId, fileName: string, text: string) {
  const parsed = parseOrThrow(text);
  const holders = await holderMap(orgId);
  const existing = await existingKeys(orgId, parsed.rows);
  const fresh = parsed.rows.filter((r) => !existing.has(r.dedupeKey));
  const importId = new Types.ObjectId();

  const pairs = fresh.map((r) => ({
    row: r,
    doc: {
      _id: new Types.ObjectId(),
      orgId,
      importId,
      cardLast4: r.cardLast4,
      holderUserId: holders.get(r.cardLast4)?.id,
      txnDate: r.txnDate,
      merchant: r.merchant,
      reference: r.reference ?? undefined,
      amountPaise: r.amountPaise,
      dedupeKey: r.dedupeKey,
      status: 'unmatched' as const,
    },
  }));
  let inserted = pairs;
  if (pairs.length) {
    try {
      await CardTransaction.insertMany(pairs.map((p) => p.doc), { ordered: false });
    } catch (err) {
      // the same statement uploaded twice at the same moment: keep the rows that went in
      if ((err as { code?: number }).code !== 11000 && !(err as { writeErrors?: unknown[] }).writeErrors) throw err;
      const ok = new Set((await CardTransaction.find({ orgId, _id: { $in: pairs.map((p) => p.doc._id) } }, { _id: 1 }).lean()).map((d) => String(d._id)));
      inserted = pairs.filter((p) => ok.has(String(p.doc._id)));
    }
  }

  const holderIds = [...new Set(inserted.map((p) => p.doc.holderUserId).filter(Boolean).map(String))].map((id) => new Types.ObjectId(id));
  const txnIds = inserted.map((p) => p.doc._id);
  const matched = holderIds.length ? await autoMatch(orgId, { holderIds, txnIds }) : 0;
  const dates = inserted.map((p) => p.row.txnDate.getTime());

  const record = await CardImport.create({
    _id: importId,
    orgId,
    fileName: fileName.slice(0, 200),
    uploadedBy: actorId,
    rowCount: parsed.rows.length + parsed.skipped.length + parsed.errors.length,
    importedCount: inserted.length,
    duplicateCount: parsed.rows.length - inserted.length,
    skippedCount: parsed.skipped.length,
    errorCount: parsed.errors.length,
    autoMatchedCount: matched,
    totalPaise: inserted.reduce((s, p) => s + p.row.amountPaise, 0),
    firstTxnDate: dates.length ? new Date(Math.min(...dates)) : undefined,
    lastTxnDate: dates.length ? new Date(Math.max(...dates)) : undefined,
    errors: parsed.errors.slice(0, 200),
  });

  // tell each cardholder about new charges that still need a claim
  if (holderIds.length) await notifyHolders(orgId, holderIds, txnIds);
  return { ...importSummary(record.toObject(), null), unknownCards: [...new Set(inserted.filter((p) => !p.doc.holderUserId).map((p) => p.row.cardLast4))].sort() };
}

async function notifyHolders(orgId: Types.ObjectId, holderIds: Types.ObjectId[], txnIds: Types.ObjectId[]) {
  const open = await CardTransaction.aggregate<{ _id: Types.ObjectId; count: number; total: number }>([
    { $match: { orgId, _id: { $in: txnIds }, status: 'unmatched', holderUserId: { $in: holderIds } } },
    { $group: { _id: '$holderUserId', count: { $sum: 1 }, total: { $sum: '$amountPaise' } } },
  ]);
  for (const h of open) {
    await notify(orgId, [h._id], {
      type: 'card_charges',
      title: `${h.count} company card ${h.count === 1 ? 'charge needs' : 'charges need'} a claim`,
      body: `${formatInrPlain(h.total)} on your company card has no expense claim yet. Add the bills to a claim and submit it.`,
      link: '/card-charges',
    });
  }
}

// ---------- matching ----------

/** Card bills on submitted claims that are not linked to a charge yet. */
async function candidateItems(orgId: Types.ObjectId, employeeIds: Types.ObjectId[], opts: { statuses?: ClaimStatus[]; includeLinkedTo?: Types.ObjectId } = {}): Promise<CandidateItem[]> {
  const claims = await Claim.find(
    { orgId, employeeId: { $in: employeeIds }, status: { $in: opts.statuses ?? MATCHABLE }, 'items.paymentMode': 'corporate_card' },
    { number: 1, title: 1, status: 1, employeeId: 1, items: 1 },
  ).lean();
  return claims.flatMap((c) =>
    c.items
      .filter((i) => i.paymentMode === 'corporate_card' && (!i.cardTransactionId || (opts.includeLinkedTo && i.cardTransactionId.equals(opts.includeLinkedTo))))
      .map((i) => ({
        claimId: String(c._id),
        itemId: String(i._id),
        ymd: ymdIst(i.expenseDate),
        amountPaise: i.amountPaise,
        merchant: i.merchant,
        claimNumber: c.number,
        claimTitle: c.title,
        claimStatus: c.status,
        employeeId: String(c.employeeId),
        categoryId: String(i.categoryId),
      })),
  );
}

/** Matches unmatched charges to card bills, per cardholder. Returns how many were matched. */
export async function autoMatch(orgId: Types.ObjectId, filter: { holderIds?: Types.ObjectId[]; txnIds?: Types.ObjectId[] } = {}) {
  const txns = await CardTransaction.find(
    {
      orgId,
      status: 'unmatched',
      holderUserId: filter.holderIds ? { $in: filter.holderIds } : { $ne: null },
      ...(filter.txnIds ? { _id: { $in: filter.txnIds } } : {}),
    },
    { holderUserId: 1, txnDate: 1, amountPaise: 1, merchant: 1 },
  ).lean();
  if (!txns.length) return 0;
  const byHolder = new Map<string, typeof txns>();
  for (const t of txns) byHolder.set(String(t.holderUserId), [...(byHolder.get(String(t.holderUserId)) ?? []), t]);

  let matched = 0;
  for (const [holder, list] of byHolder) {
    const items = await candidateItems(orgId, [new Types.ObjectId(holder)]);
    if (!items.length) continue;
    const pairs = autoMatchAll(
      list.map((t) => ({ id: String(t._id), ymd: ymdIst(t.txnDate), amountPaise: t.amountPaise, merchant: t.merchant })),
      items,
    );
    for (const p of pairs) {
      if (await link(orgId, new Types.ObjectId(p.txnId), new Types.ObjectId(p.item.claimId), new Types.ObjectId(p.item.itemId), null)) matched++;
    }
  }
  return matched;
}

/** Links a charge to a bill, both sides conditionally so neither can be linked twice. */
async function link(orgId: Types.ObjectId, txnId: Types.ObjectId, claimId: Types.ObjectId, itemId: Types.ObjectId, byUserId: Types.ObjectId | null) {
  const now = new Date();
  const txn = await CardTransaction.findOneAndUpdate(
    { _id: txnId, orgId, status: 'unmatched' },
    { $set: { status: 'matched', matchedClaimId: claimId, matchedItemId: itemId, matchedBy: byUserId ? 'manual' : 'auto', matchedByUserId: byUserId ?? undefined, matchedAt: now } },
    { new: true },
  ).lean();
  if (!txn) return false;
  const claimUpdate = await Claim.updateOne(
    { _id: claimId, orgId, status: { $in: MATCHABLE }, items: { $elemMatch: { _id: itemId, paymentMode: 'corporate_card', cardTransactionId: null } } },
    { $set: { 'items.$.cardTransactionId': txnId } },
  );
  if (claimUpdate.modifiedCount !== 1) {
    await CardTransaction.updateOne({ _id: txnId, orgId }, { $set: { status: 'unmatched' }, $unset: { matchedClaimId: 1, matchedItemId: 1, matchedBy: 1, matchedByUserId: 1, matchedAt: 1 } });
    return false;
  }
  await ClaimEvent.create({
    orgId,
    claimId,
    actorId: (byUserId ?? txn.holderUserId)!, // automatic matches only happen for a known cardholder
    type: 'card_matched',
    comment: `${byUserId ? 'Matched' : 'Matched automatically'} to the ${last4Label(txn.cardLast4)} charge of ${formatInrPlain(txn.amountPaise)} on ${ymdIst(txn.txnDate)} (${txn.merchant})`,
    at: now,
  });
  return true;
}

async function unlink(orgId: Types.ObjectId, txn: TxnLean, actorId: Types.ObjectId, reason: string, touchClaim = true) {
  const done = await CardTransaction.updateOne(
    { _id: txn._id, orgId, status: 'matched' },
    { $set: { status: 'unmatched' }, $unset: { matchedClaimId: 1, matchedItemId: 1, matchedBy: 1, matchedByUserId: 1, matchedAt: 1 } },
  );
  if (done.modifiedCount !== 1 || !txn.matchedClaimId) return;
  if (touchClaim) {
    await Claim.updateOne({ _id: txn.matchedClaimId, orgId, 'items._id': txn.matchedItemId }, { $unset: { 'items.$.cardTransactionId': 1 } });
  }
  await ClaimEvent.create({
    orgId,
    claimId: txn.matchedClaimId,
    actorId,
    type: 'card_unmatched',
    comment: `Unlinked from the ${last4Label(txn.cardLast4)} charge of ${formatInrPlain(txn.amountPaise)} on ${ymdIst(txn.txnDate)}: ${reason}`,
    at: new Date(),
  });
}

export async function matchManually(orgId: Types.ObjectId, actorId: Types.ObjectId, txnId: Types.ObjectId, claimId: Types.ObjectId, itemId: Types.ObjectId) {
  const txn = await loadTxn(orgId, txnId);
  if (txn.status !== 'unmatched') throw new AppError(409, 'NOT_UNMATCHED', txn.status === 'matched' ? 'This charge is already matched; unmatch it first' : 'This charge is ignored; restore it first');
  if (!txn.holderUserId) throw new AppError(409, 'NO_HOLDER', `Assign the ${last4Label(txn.cardLast4)} to a person first`);
  const claim = await Claim.findOne({ _id: claimId, orgId }, { employeeId: 1, status: 1, items: 1 }).lean();
  const item = claim?.items.find((i) => i._id.equals(itemId));
  if (!claim || !item) throw new AppError(404, 'NOT_FOUND', 'Bill not found');
  if (!claim.employeeId.equals(txn.holderUserId)) throw new AppError(409, 'WRONG_PERSON', 'A charge can only be matched to a claim by the cardholder');
  if (!MATCHABLE.includes(claim.status as ClaimStatus)) throw new AppError(409, 'NOT_MATCHABLE', 'Only submitted claims can be matched; this one is a draft, returned, rejected or withdrawn');
  if (item.paymentMode !== 'corporate_card') throw new AppError(409, 'NOT_CARD_BILL', 'This bill was paid with the employee’s own money, not the company card');
  if (item.cardTransactionId) throw new AppError(409, 'ALREADY_LINKED', 'This bill is already matched to another charge');
  if (!(await link(orgId, txnId, claimId, itemId, actorId))) throw new AppError(409, 'CONFLICT', 'This charge or bill changed meanwhile; reload and try again');
  return transactionDetail(orgId, await loadTxn(orgId, txnId));
}

export async function unmatch(orgId: Types.ObjectId, actorId: Types.ObjectId, txnId: Types.ObjectId) {
  const txn = await loadTxn(orgId, txnId);
  if (txn.status !== 'matched') throw new AppError(409, 'NOT_MATCHED', 'This charge is not matched');
  await unlink(orgId, txn, actorId, 'unmatched by finance');
  return transactionDetail(orgId, await loadTxn(orgId, txnId));
}

export async function ignore(orgId: Types.ObjectId, actorId: Types.ObjectId, txnId: Types.ObjectId, reason: string) {
  const txn = await loadTxn(orgId, txnId);
  if (txn.status === 'matched') throw new AppError(409, 'MATCHED', 'Unmatch this charge before ignoring it');
  await CardTransaction.updateOne({ _id: txnId, orgId, status: { $ne: 'matched' } }, { $set: { status: 'ignored', ignoredReason: reason, ignoredByUserId: actorId } });
  return transactionDetail(orgId, await loadTxn(orgId, txnId));
}

export async function restore(orgId: Types.ObjectId, txnId: Types.ObjectId) {
  await loadTxn(orgId, txnId);
  await CardTransaction.updateOne({ _id: txnId, orgId, status: 'ignored' }, { $set: { status: 'unmatched' }, $unset: { ignoredReason: 1, ignoredByUserId: 1 } });
  const txn = await loadTxn(orgId, txnId);
  if (txn.holderUserId) await autoMatch(orgId, { holderIds: [txn.holderUserId], txnIds: [txnId] });
  return transactionDetail(orgId, await loadTxn(orgId, txnId));
}

/**
 * Keeps links consistent when a claim changes: bills that were edited (amount, date, payment mode)
 * or removed lose their charge, and a rejected or withdrawn claim releases all of them.
 */
export async function releaseForClaim(orgId: Types.ObjectId, claimId: Types.ObjectId, actorId: Types.ObjectId, reason: string, keep?: { itemId: string; txnId: string }[]) {
  const linked = await CardTransaction.find({ orgId, matchedClaimId: claimId, status: 'matched' }).lean();
  const kept = new Set((keep ?? []).map((k) => `${k.itemId}|${k.txnId}`));
  for (const t of linked) {
    if (kept.has(`${t.matchedItemId}|${t._id}`)) continue;
    await unlink(orgId, t, actorId, reason, true);
  }
}

/** Card links that survive an edit: same bill, still on the card, same amount and date. */
export function carryLinks<T extends { _id: Types.ObjectId; amountPaise: number; expenseDate: Date; paymentMode: string }>(
  previous: { _id: Types.ObjectId; amountPaise: number; expenseDate: Date; paymentMode?: string | null; cardTransactionId?: Types.ObjectId | null }[],
  next: T[],
): (T & { cardTransactionId?: Types.ObjectId })[] {
  const before = new Map(previous.map((p) => [String(p._id), p]));
  return next.map((n) => {
    const p = before.get(String(n._id));
    const same = p?.cardTransactionId && n.paymentMode === 'corporate_card' && p.amountPaise === n.amountPaise && ymdIst(p.expenseDate) === ymdIst(n.expenseDate);
    return same ? { ...n, cardTransactionId: p!.cardTransactionId! } : n;
  });
}

/** Gives a card to a person (finance found an unknown card on a statement), then matches its charges. */
export async function assignCard(orgId: Types.ObjectId, last4: string, userId: Types.ObjectId) {
  const user = await User.findOne({ _id: userId, orgId, status: { $ne: 'disabled' } }, { name: 1 }).lean();
  if (!user) throw new AppError(400, 'VALIDATION_ERROR', 'Choose an active person', { userId: 'Choose an active person' });
  const other = await User.findOne({ orgId, cardLast4s: last4, _id: { $ne: userId } }, { name: 1 }).lean();
  if (other) throw new AppError(409, 'CARD_TAKEN', `The ${last4Label(last4)} already belongs to ${other.name}`);
  await User.updateOne({ _id: userId, orgId }, { $addToSet: { cardLast4s: last4 } });
  const { modifiedCount } = await CardTransaction.updateMany({ orgId, cardLast4: last4, holderUserId: null }, { $set: { holderUserId: userId } });
  const matched = await autoMatch(orgId, { holderIds: [userId] });
  return { assigned: modifiedCount, matched, holderName: user.name };
}

/** Checks a set of card numbers for a user (from the users screen): 4 digits each, not someone else's. */
export async function assertCardsFree(orgId: Types.ObjectId, userId: Types.ObjectId, cards: string[]) {
  if (!cards.length) return;
  const other = await User.findOne({ orgId, cardLast4s: { $in: cards }, _id: { $ne: userId } }, { name: 1, cardLast4s: 1 }).lean();
  if (other) {
    const clash = other.cardLast4s.find((c) => cards.includes(c));
    throw new AppError(409, 'CARD_TAKEN', `The ${last4Label(clash ?? '')} already belongs to ${other.name}`);
  }
}

/** After a user's cards change: charges on new cards get the holder, removed cards lose it (unless matched). */
export async function syncHolder(orgId: Types.ObjectId, userId: Types.ObjectId, cards: string[]) {
  await CardTransaction.updateMany({ orgId, holderUserId: userId, cardLast4: { $nin: cards }, status: { $ne: 'matched' } }, { $unset: { holderUserId: 1 } });
  if (cards.length) {
    await CardTransaction.updateMany({ orgId, cardLast4: { $in: cards }, holderUserId: null }, { $set: { holderUserId: userId } });
    await autoMatch(orgId, { holderIds: [userId] });
  }
}

export async function remind(orgId: Types.ObjectId, holderIds?: Types.ObjectId[], now = new Date()) {
  const dayAgo = new Date(now.getTime() - 24 * 3600 * 1000);
  const open = await CardTransaction.aggregate<{ _id: Types.ObjectId; count: number; total: number; ids: Types.ObjectId[] }>([
    {
      $match: {
        orgId,
        status: 'unmatched',
        holderUserId: holderIds ? { $in: holderIds } : { $ne: null },
        $or: [{ lastRemindedAt: null }, { lastRemindedAt: { $lt: dayAgo } }],
      },
    },
    { $group: { _id: '$holderUserId', count: { $sum: 1 }, total: { $sum: '$amountPaise' }, ids: { $push: '$_id' } } },
  ]);
  for (const h of open) {
    await notify(orgId, [h._id], {
      type: 'card_charges',
      title: `Reminder: ${h.count} company card ${h.count === 1 ? 'charge needs' : 'charges need'} a claim`,
      body: `Finance is waiting for claims covering ${formatInrPlain(h.total)} spent on your company card.`,
      link: '/card-charges',
    });
    await CardTransaction.updateMany({ _id: { $in: h.ids } }, { $set: { lastRemindedAt: now } });
  }
  return { reminded: open.length, charges: open.reduce((s, h) => s + h.count, 0) };
}

// ---------- read models ----------

async function names(orgId: Types.ObjectId, ids: (Types.ObjectId | null | undefined)[]) {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  const users = unique.length ? await User.find({ orgId, _id: { $in: unique } }, { name: 1 }).lean() : [];
  return new Map(users.map((u) => [String(u._id), u.name]));
}

function txnDto(t: TxnLean, nameOf: Map<string, string>, claims: Map<string, { number: string; title: string; status: string; items: { _id: Types.ObjectId; merchant: string; amountPaise: number; expenseDate: Date }[] }>) {
  const claim = t.matchedClaimId ? claims.get(String(t.matchedClaimId)) : undefined;
  const item = claim?.items.find((i) => t.matchedItemId && i._id.equals(t.matchedItemId));
  return {
    id: String(t._id),
    cardLast4: t.cardLast4,
    holder: t.holderUserId ? { id: String(t.holderUserId), name: nameOf.get(String(t.holderUserId)) ?? '' } : null,
    date: ymdIst(t.txnDate),
    merchant: t.merchant,
    reference: t.reference ?? null,
    amountPaise: t.amountPaise,
    status: t.status as CardTxnStatus,
    match: claim
      ? {
          claimId: String(t.matchedClaimId),
          claimNumber: claim.number,
          claimTitle: claim.title,
          claimStatus: claim.status,
          itemId: String(t.matchedItemId),
          itemMerchant: item?.merchant ?? '',
          itemDate: item ? ymdIst(item.expenseDate) : null,
          by: t.matchedBy ?? null,
          byName: t.matchedByUserId ? (nameOf.get(String(t.matchedByUserId)) ?? null) : null,
          at: t.matchedAt ?? null,
        }
      : null,
    ignoredReason: t.ignoredReason ?? null,
    ageDays: Math.max(0, Math.floor((Date.now() - new Date(t.txnDate).getTime()) / 86_400_000)),
    lastRemindedAt: t.lastRemindedAt ?? null,
    importId: String(t.importId),
  };
}

async function hydrate(orgId: Types.ObjectId, txns: TxnLean[]) {
  const nameOf = await names(orgId, txns.flatMap((t) => [t.holderUserId, t.matchedByUserId]));
  const claimIds = [...new Set(txns.map((t) => t.matchedClaimId).filter(Boolean).map(String))];
  const claims = claimIds.length ? await Claim.find({ orgId, _id: { $in: claimIds } }, { number: 1, title: 1, status: 1, 'items._id': 1, 'items.merchant': 1, 'items.amountPaise': 1, 'items.expenseDate': 1 }).lean() : [];
  const claimMap = new Map(claims.map((c) => [String(c._id), c]));
  return txns.map((t) => txnDto(t, nameOf, claimMap));
}

export async function transactionDetail(orgId: Types.ObjectId, txn: TxnLean) {
  return (await hydrate(orgId, [txn]))[0];
}

export interface ListQuery {
  status?: CardTxnStatus;
  holder?: string; // user id, or "unassigned"
  q?: string;
  importId?: string;
  page: number;
  pageSize: number;
}

export async function listTransactions(orgId: Types.ObjectId, query: ListQuery, onlyHolder?: Types.ObjectId) {
  const filter: Record<string, unknown> = { orgId };
  if (query.status) filter.status = query.status;
  if (onlyHolder) filter.holderUserId = onlyHolder;
  else if (query.holder === 'unassigned') filter.holderUserId = null;
  else if (query.holder) filter.holderUserId = new Types.ObjectId(query.holder);
  if (query.importId) filter.importId = new Types.ObjectId(query.importId);
  if (query.q) {
    const rx = new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ merchant: rx }, { cardLast4: rx }, { reference: rx }];
  }
  // unmatched: oldest first, since those are overdue; everything else newest first
  const sort: Record<string, 1 | -1> = query.status === 'unmatched' ? { txnDate: 1, _id: 1 } : { txnDate: -1, _id: -1 };
  const [items, total] = await Promise.all([
    CardTransaction.find(filter).sort(sort).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
    CardTransaction.countDocuments(filter),
  ]);
  return { items: await hydrate(orgId, items), total, page: query.page, pageSize: query.pageSize };
}

export async function cardSummary(orgId: Types.ObjectId, onlyHolder?: Types.ObjectId) {
  const match: Record<string, unknown> = { orgId };
  if (onlyHolder) match.holderUserId = onlyHolder;
  const [byStatus, unassigned, holders, overdue] = await Promise.all([
    CardTransaction.aggregate<{ _id: string; count: number; total: number }>([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 }, total: { $sum: '$amountPaise' } } }]),
    onlyHolder ? Promise.resolve([]) : CardTransaction.aggregate<{ _id: string; count: number; total: number }>([
      { $match: { orgId, holderUserId: null, status: 'unmatched' } },
      { $group: { _id: '$cardLast4', count: { $sum: 1 }, total: { $sum: '$amountPaise' } } },
      { $sort: { _id: 1 } },
    ]),
    onlyHolder ? Promise.resolve([]) : CardTransaction.aggregate<{ _id: Types.ObjectId; count: number; total: number; oldest: Date }>([
      { $match: { orgId, status: 'unmatched', holderUserId: { $ne: null } } },
      { $group: { _id: '$holderUserId', count: { $sum: 1 }, total: { $sum: '$amountPaise' }, oldest: { $min: '$txnDate' } } },
      { $sort: { oldest: 1 } },
    ]),
    CardTransaction.countDocuments({ ...match, status: 'unmatched', txnDate: { $lt: new Date(Date.now() - 14 * 86_400_000) } }),
  ]);
  const get = (s: string) => byStatus.find((b) => b._id === s) ?? { count: 0, total: 0 };
  const nameOf = await names(orgId, holders.map((h) => h._id));
  return {
    unmatched: { count: get('unmatched').count, totalPaise: get('unmatched').total },
    matched: { count: get('matched').count, totalPaise: get('matched').total },
    ignored: { count: get('ignored').count, totalPaise: get('ignored').total },
    overdueCount: overdue,
    unassignedCards: unassigned.map((u) => ({ cardLast4: u._id, count: u.count, totalPaise: u.total })),
    holdersWithOpen: holders.map((h) => ({ id: String(h._id), name: nameOf.get(String(h._id)) ?? '', count: h.count, totalPaise: h.total, oldestDate: ymdIst(h.oldest) })),
  };
}

/** Bills that could be this charge, best first; also the holder's recent card bills on drafts, so finance can see what is coming. */
export async function candidatesFor(orgId: Types.ObjectId, txnId: Types.ObjectId) {
  const txn = await loadTxn(orgId, txnId);
  if (!txn.holderUserId) return { matchable: [], drafts: [] };
  const t = { id: String(txn._id), ymd: ymdIst(txn.txnDate), amountPaise: txn.amountPaise, merchant: txn.merchant };
  const [items, draftItems] = await Promise.all([
    candidateItems(orgId, [txn.holderUserId]),
    candidateItems(orgId, [txn.holderUserId], { statuses: ['DRAFT', 'RETURNED'] }),
  ]);
  const view = (s: ReturnType<typeof suggestions<CandidateItem>>[number]) => ({
    claimId: s.item.claimId,
    itemId: s.item.itemId,
    claimNumber: s.item.claimNumber,
    claimTitle: s.item.claimTitle,
    claimStatus: s.item.claimStatus,
    merchant: s.item.merchant,
    date: s.item.ymd,
    amountPaise: s.item.amountPaise,
    exactAmount: s.exactAmount,
    dayDiff: s.dayDiff,
    score: s.score,
  });
  return { matchable: suggestions(t, items).slice(0, 10).map(view), drafts: suggestions(t, draftItems).slice(0, 5).map(view) };
}

export function importSummary(i: { _id: Types.ObjectId; fileName: string; uploadedBy: Types.ObjectId; rowCount: number; importedCount: number; duplicateCount: number; skippedCount: number; errorCount: number; autoMatchedCount?: number | null; totalPaise?: number | null; firstTxnDate?: Date | null; lastTxnDate?: Date | null; createdAt?: Date; errors?: { row?: number | null; message?: string | null }[] }, uploaderName: string | null) {
  return {
    id: String(i._id),
    fileName: i.fileName,
    uploadedBy: uploaderName,
    rowCount: i.rowCount,
    importedCount: i.importedCount,
    duplicateCount: i.duplicateCount,
    skippedCount: i.skippedCount,
    errorCount: i.errorCount,
    autoMatchedCount: i.autoMatchedCount ?? 0,
    totalPaise: i.totalPaise ?? 0,
    firstDate: i.firstTxnDate ? ymdIst(i.firstTxnDate) : null,
    lastDate: i.lastTxnDate ? ymdIst(i.lastTxnDate) : null,
    createdAt: i.createdAt ?? null,
    errors: (i.errors ?? []).slice(0, 50).map((e) => ({ row: e.row ?? 0, message: e.message ?? '' })),
  };
}

export async function listImports(orgId: Types.ObjectId) {
  const imports = await CardImport.find({ orgId }).sort({ createdAt: -1 }).limit(50).lean();
  const nameOf = await names(orgId, imports.map((i) => i.uploadedBy));
  return imports.map((i) => importSummary(i, nameOf.get(String(i.uploadedBy)) ?? null));
}

/** Card link details for a claim's bills, for the claim page. */
export async function cardLinksForClaim(orgId: Types.ObjectId, claimId: Types.ObjectId) {
  const txns = await CardTransaction.find({ orgId, matchedClaimId: claimId, status: 'matched' }, { cardLast4: 1, txnDate: 1, amountPaise: 1, merchant: 1, matchedItemId: 1, matchedBy: 1 }).lean();
  return new Map(txns.map((t) => [String(t.matchedItemId), { transactionId: String(t._id), cardLast4: t.cardLast4, date: ymdIst(t.txnDate), amountPaise: t.amountPaise, merchant: t.merchant, by: t.matchedBy ?? null }]));
}

// ---------- sample statement (demo) ----------

/**
 * A statement in a typical Indian bank layout for trying the import: this month's card bills on
 * submitted claims that are not matched yet (so they match automatically), a few charges nobody
 * has claimed, a refund, and a card that is not assigned to anyone.
 */
export async function sampleStatement(orgId: Types.ObjectId, now = new Date()) {
  const holders = await User.find({ orgId, 'cardLast4s.0': { $exists: true } }, { name: 1, cardLast4s: 1 }).sort({ name: 1 }).lean();
  const monthStart = new Date(`${ymdIst(now).slice(0, 7)}-01T00:00:00+05:30`);
  const from = new Date(Math.min(monthStart.getTime(), now.getTime() - 20 * 86_400_000));
  const linked = new Set((await CardTransaction.find({ orgId, status: 'matched' }, { matchedItemId: 1 }).lean()).map((t) => String(t.matchedItemId)));
  const claims = await Claim.find(
    { orgId, employeeId: { $in: holders.map((h) => h._id) }, status: { $in: MATCHABLE }, items: { $elemMatch: { paymentMode: 'corporate_card', expenseDate: { $gte: from } } } },
    { employeeId: 1, items: 1 },
  ).lean();

  const rows: { date: string; card: string; holder: string; merchant: string; ref: string; amount: number; credit?: boolean }[] = [];
  const cardOf = new Map(holders.map((h) => [String(h._id), { last4: h.cardLast4s[0], name: h.name }]));
  let ref = 74_210_000 + (now.getUTCDate() * 1000);
  for (const c of claims) {
    const h = cardOf.get(String(c.employeeId))!;
    for (const i of c.items) {
      if (i.paymentMode !== 'corporate_card' || i.expenseDate < from || i.cardTransactionId || linked.has(String(i._id))) continue;
      rows.push({ date: ymdIst(i.expenseDate), card: h.last4, holder: h.name, merchant: `${i.merchant.toUpperCase()} ${['MUMBAI', 'BENGALURU', 'HYDERABAD'][rows.length % 3]}`, ref: String(ref++), amount: i.amountPaise });
    }
  }
  const day = (back: number) => ymdIst(new Date(now.getTime() - back * 86_400_000));
  const extras = [
    { back: 9, merchant: 'SKYLINE AIRWAYS WEB', amount: 612_300 },
    { back: 6, merchant: 'HIGHWAY FUELS NH44', amount: 245_000 },
    { back: 3, merchant: 'BUSINESS INN HYDERABAD', amount: 538_000 },
  ];
  holders.slice(0, extras.length).forEach((h, idx) => rows.push({ date: day(extras[idx].back), card: h.cardLast4s[0], holder: h.name, merchant: extras[idx].merchant, ref: String(ref++), amount: extras[idx].amount }));
  if (holders[0]) rows.push({ date: day(4), card: holders[0].cardLast4s[0], holder: holders[0].name, merchant: 'REFUND SKYLINE AIRWAYS', ref: String(ref++), amount: 120_000, credit: true });
  rows.push({ date: day(5), card: '6650', holder: 'NEW CARDHOLDER', merchant: 'CLOUDSKILLS ACADEMY ONLINE', ref: String(ref++), amount: 899_900 });
  rows.sort((a, b) => a.date.localeCompare(b.date));

  const dmy = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`;
  const preamble = `Corporate Card Statement,Acme Technologies (Demo)\r\nStatement date,${dmy(ymdIst(now))}\r\n\r\n`;
  const csv = toCsv(
    ['Transaction Date', 'Card Number', 'Card Holder', 'Transaction Details', 'Reference No', 'Amount (INR)', 'Dr/Cr'],
    rows.map((r) => [dmy(r.date), `XXXX XXXX XXXX ${r.card}`, r.holder, r.merchant, r.ref, paiseToDecimal(r.amount), r.credit ? 'CR' : 'DR']),
  );
  return preamble + csv.replace(/^\uFEFF/, '');
}
