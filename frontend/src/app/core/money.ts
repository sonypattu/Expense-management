const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** ₹1,50,000 style (Indian digit grouping). Amounts are stored as whole paise. */
export function formatInr(paise: number | null | undefined): string {
  if (paise == null) return '—';
  return inr.format(paise / 100);
}

/** "1,499.50" or 1499.5 (rupees) → 149950 paise; null for empty or invalid input. */
export function rupeesToPaise(value: string | number | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[,\s₹]/g, ''));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

export function paiseToRupees(paise: number | null | undefined): number | null {
  return paise == null ? null : paise / 100;
}
