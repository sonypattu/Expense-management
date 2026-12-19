/**
 * Builds a CSV file (RFC 4180) that opens safely in Excel:
 * values are quoted when needed, and cells that start with = + - @ (or a tab/CR) are prefixed
 * with an apostrophe so a spreadsheet never runs them as formulas (CSV injection).
 */
export function toCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    if (v == null) return '';
    let s = String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // BOM so Excel reads ₹ and non-English names correctly
  return '\uFEFF' + [headers, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** Paise → "1499.50" (plain number for spreadsheets and bank files). */
export const paiseToDecimal = (paise: number) => (paise / 100).toFixed(2);
