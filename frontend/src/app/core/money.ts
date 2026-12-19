const whole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const withPaise = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹1,50,000 or ₹1,499.50 (Indian digit grouping; paise shown only when there are any). Amounts are stored as whole paise. */
export function formatInr(paise: number | null | undefined): string {
  if (paise == null) return '—';
  return (paise % 100 === 0 ? whole : withPaise).format(paise / 100);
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
