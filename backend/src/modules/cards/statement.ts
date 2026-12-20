import { createHash } from 'node:crypto';
import { parseCsvLines } from '../../lib/csv';

/**
 * Reads a corporate card statement exported as CSV by a bank. No fixed layout is required:
 * the header row is found and its columns recognised by name, Indian date formats (day first)
 * and Dr/Cr amounts are understood, and card numbers are reduced to their last four digits.
 * Pure and synchronous, so it can be unit tested and used for a preview before importing.
 */

export const MAX_ROWS = 5000;

export type Field = 'date' | 'card' | 'merchant' | 'amount' | 'debit' | 'credit' | 'type' | 'reference';

/** Normalised header names for each field, best first. */
const SYNONYMS: Record<Field, string[]> = {
  date: ['transactiondate', 'txndate', 'transdate', 'dateoftransaction', 'date', 'trandate', 'postingdate', 'valuedate'],
  card: ['cardnumber', 'cardno', 'cardlast4', 'cardending', 'last4digits', 'last4', 'card'],
  merchant: ['merchant', 'merchantname', 'transactiondetails', 'description', 'narration', 'details', 'particulars', 'remarks'],
  amount: ['amount', 'amountinr', 'amountrs', 'transactionamount', 'billingamount', 'amt', 'inramount'],
  debit: ['debit', 'debitamount', 'withdrawal', 'dr'],
  credit: ['credit', 'creditamount', 'deposit', 'cr'],
  type: ['drcr', 'crdr', 'debitcredit', 'type', 'transactiontype', 'txntype'],
  reference: ['referencenumber', 'referenceno', 'refno', 'reference', 'ref', 'transactionid', 'txnid', 'arn', 'authcode'],
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface ParsedRow {
  row: number; // line in the file, counting from 1
  cardLast4: string;
  txnDate: Date; // noon India time on the transaction date
  ymd: string;
  merchant: string;
  reference: string | null;
  amountPaise: number;
  dedupeKey: string;
}

export interface StatementResult {
  columns: Partial<Record<Field, string>>;
  rows: ParsedRow[];
  skipped: { row: number; reason: string }[];
  errors: { row: number; message: string }[];
  /** True if any cell held a full card number; only the last four digits were kept. */
  fullCardNumbersSeen: boolean;
  /** Card number found above the table, used when there is no card column (single-card statements). */
  statementCard: string | null;
}

export class StatementError extends Error {}

export function findColumns(header: string[]): Partial<Record<Field, number>> {
  const cells = header.map(norm);
  const out: Partial<Record<Field, number>> = {};
  const taken = new Set<number>();
  for (const field of Object.keys(SYNONYMS) as Field[]) {
    for (const syn of SYNONYMS[field]) {
      const idx = cells.findIndex((c, i) => !taken.has(i) && c === syn);
      if (idx >= 0) {
        out[field] = idx;
        taken.add(idx);
        break;
      }
    }
  }
  // looser pass: "Amount (₹)", "Transaction Description", "Card No. (last 4)"
  for (const field of ['date', 'merchant', 'amount', 'card', 'reference'] as Field[]) {
    if (out[field] !== undefined) continue;
    const idx = cells.findIndex((c, i) => !taken.has(i) && SYNONYMS[field].some((syn) => syn.length >= 5 && c.includes(syn)));
    if (idx >= 0) {
      out[field] = idx;
      taken.add(idx);
    }
  }
  return out;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

/** "12/11/2026", "12-11-26", "2026-11-12", "12-Nov-2026", "12 Nov 2026 14:05" → "2026-11-12". Day comes first. */
export function parseDate(raw: string): string | null {
  const s = raw.trim().replace(/\s+\d{1,2}:\d{2}(:\d{2})?(\s*[ap]m)?$/i, '').replace(/T.*$/, '');
  let y: number, m: number, d: number;
  let match: RegExpMatchArray | null;
  if ((match = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) [y, m, d] = [+match[1], +match[2], +match[3]];
  else if ((match = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/))) [d, m, y] = [+match[1], +match[2], +match[3]];
  else if ((match = s.match(/^(\d{1,2})[-\s/]([a-z]{3,4})[a-z]*[-\s/,]+(\d{2}|\d{4})$/i))) {
    const mm = MONTHS[match[2].toLowerCase()];
    if (!mm) return null;
    [d, m, y] = [+match[1], mm, +match[3]];
  } else return null;
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || y < 2000 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** "₹1,23,456.50 Dr", "(450.00)", "-450", "450 CR" → paise and whether it is a credit. Exact: no floating point. */
export function parseAmount(raw: string): { paise: number; credit: boolean } | null {
  let s = raw.trim().replace(/\u00a0/g, ' ');
  if (!s) return null;
  let credit = false;
  const suffix = s.match(/\s*\b(dr|cr)\.?$/i);
  if (suffix) {
    credit = suffix[1].toLowerCase() === 'cr';
    s = s.slice(0, suffix.index).trim();
  }
  if (/^\(.*\)$/.test(s)) {
    credit = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/₹|inr|rs\.?/gi, '').replace(/[,\s]/g, '');
  if (s.startsWith('-')) {
    credit = true;
    s = s.slice(1);
  } else if (s.startsWith('+')) s = s.slice(1);
  const m = s.match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!m) return null;
  const paise = Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
  return Number.isSafeInteger(paise) ? { paise, credit } : null;
}

/** Last four digits of a card number in any form ("XXXX XXXX XXXX 1234", "4111111111111234", "1234"). */
export function cardLast4(raw: string): { last4: string; full: boolean } | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 4) return null;
  return { last4: digits.slice(-4), full: digits.length >= 12 };
}

export const merchantKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function parseStatement(text: string): StatementResult {
  const lines = parseCsvLines(text);
  const table = lines.map((l) => l.cells);
  if (!table.length) throw new StatementError('The file is empty');

  // the header is the first row (within the top 25) that names a date and an amount column
  let headerAt = -1;
  let cols: Partial<Record<Field, number>> = {};
  for (let i = 0; i < Math.min(25, table.length); i++) {
    const found = findColumns(table[i]);
    if (found.date !== undefined && (found.amount !== undefined || found.debit !== undefined) && found.merchant !== undefined) {
      headerAt = i;
      cols = found;
      break;
    }
  }
  if (headerAt < 0) {
    throw new StatementError('Could not find the column headings. The file needs columns for the transaction date, the merchant or description, and the amount.');
  }

  // single-card statements put "Card No: XXXX XXXX XXXX 1234" above the table
  let statementCard: string | null = null;
  if (cols.card === undefined) {
    for (const line of table.slice(0, headerAt)) {
      const m = line.join(' ').match(/card[^0-9x*]*([0-9x*\s-]{4,25}\d{4})/i);
      if (m) {
        statementCard = m[1].replace(/\D/g, '').slice(-4);
        break;
      }
    }
    if (!statementCard) throw new StatementError('Could not find which card each charge is on. Add a card number column (the last 4 digits are enough).');
  }

  const header = table[headerAt];
  const columns = Object.fromEntries(Object.entries(cols).map(([f, i]) => [f, header[i as number].trim()])) as Partial<Record<Field, string>>;
  const body = table.slice(headerAt + 1);
  if (body.length > MAX_ROWS) throw new StatementError(`The file has ${body.length} rows; import at most ${MAX_ROWS} at a time`);

  const result: StatementResult = { columns, rows: [], skipped: [], errors: [], fullCardNumbersSeen: false, statementCard };
  const seen = new Map<string, number>();
  const cell = (r: string[], f: Field) => (cols[f] === undefined ? '' : (r[cols[f] as number] ?? '').trim());

  body.forEach((r, i) => {
    const row = lines[headerAt + 1 + i].line;
    const dateRaw = cell(r, 'date');
    // summary lines under the table ("Total", "Closing balance") have no date: skip quietly
    if (!dateRaw && /total|balance|summary|end of statement/i.test(r.join(' '))) return;
    const problems: string[] = [];

    const ymd = parseDate(dateRaw);
    if (!ymd) problems.push(dateRaw ? `date “${dateRaw}” is not a date` : 'no date');

    let amount: { paise: number; credit: boolean } | null = null;
    if (cols.amount !== undefined) {
      amount = parseAmount(cell(r, 'amount'));
      const type = cell(r, 'type').toLowerCase();
      if (amount && /^(cr|credit|c)\b/.test(type)) amount.credit = true;
    } else {
      const debit = parseAmount(cell(r, 'debit'));
      const credit = parseAmount(cell(r, 'credit'));
      if (debit && debit.paise > 0) amount = { paise: debit.paise, credit: debit.credit };
      else if (credit && credit.paise > 0) amount = { paise: credit.paise, credit: true };
    }
    if (!amount) problems.push(`amount “${cell(r, 'amount') || cell(r, 'debit')}” is not a number`);

    let last4 = statementCard;
    if (cols.card !== undefined) {
      const c = cardLast4(cell(r, 'card'));
      if (!c) problems.push('no card number');
      else {
        last4 = c.last4;
        if (c.full) result.fullCardNumbersSeen = true;
      }
    }

    const merchant = cell(r, 'merchant').replace(/\s+/g, ' ').slice(0, 200);
    if (!merchant) problems.push('no merchant or description');

    if (problems.length) {
      result.errors.push({ row, message: problems.join('; ') });
      return;
    }
    if (amount!.credit) {
      result.skipped.push({ row, reason: 'Credit, refund or payment' });
      return;
    }
    if (amount!.paise === 0) {
      result.skipped.push({ row, reason: 'Zero amount' });
      return;
    }
    const reference = cell(r, 'reference').slice(0, 60) || null;
    const base = [last4, ymd, amount!.paise, merchantKey(merchant), reference ?? ''].join('|');
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);
    result.rows.push({
      row,
      cardLast4: last4!,
      txnDate: new Date(`${ymd}T12:00:00+05:30`),
      ymd: ymd!,
      merchant,
      reference,
      amountPaise: amount!.paise,
      dedupeKey: createHash('sha256').update(`${base}|${occurrence}`).digest('hex').slice(0, 40),
    });
  });
  return result;
}
