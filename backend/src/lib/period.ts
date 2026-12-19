/** Calendar helpers in India Standard Time (UTC+05:30). */

const IST_MS = 330 * 60 * 1000;

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** "2026-12" for the given instant, in IST. */
export const istMonthKey = (d: Date = new Date()) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 7);

/** Start (inclusive) and end (exclusive) of an IST calendar month, as UTC instants. */
export function monthRange(key: string): { start: Date; end: Date } {
  if (!MONTH_RE.test(key)) throw new Error(`Invalid month ${key}`);
  const [y, m] = key.split('-').map(Number);
  return { start: new Date(Date.UTC(y, m - 1, 1) - IST_MS), end: new Date(Date.UTC(y, m, 1) - IST_MS) };
}

/** The month before/after, e.g. shiftMonth('2026-01', -1) === '2025-12'. */
export function shiftMonth(key: string, delta: number): string {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

/** IST date "YYYY-MM-DD" → start of that day (inclusive) as a UTC instant. */
export const istDayStart = (day: string) => new Date(`${day}T00:00:00+05:30`);
