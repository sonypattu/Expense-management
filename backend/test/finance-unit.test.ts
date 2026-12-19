import { paiseToDecimal, toCsv } from '../src/lib/csv';
import { istMonthKey, monthRange, shiftMonth } from '../src/lib/period';
import { budgetState } from '../src/modules/budgets/service';

describe('toCsv', () => {
  it('quotes values with commas, quotes and new lines', () => {
    const csv = toCsv(['Name', 'Note'], [['Rao, Anita', 'said "hi"\nbye']]);
    expect(csv).toBe('\uFEFFName,Note\r\n"Rao, Anita","said ""hi""\nbye"\r\n');
  });

  it('neutralises spreadsheet formulas (CSV injection)', () => {
    const csv = toCsv(['x'], [['=HYPERLINK("http://evil")'], ['+1'], ['-2+3'], ['@SUM(A1)'], ['plain']]);
    const cells = csv.replace('\uFEFF', '').trim().split('\r\n').slice(1);
    expect(cells).toEqual([`"'=HYPERLINK(""http://evil"")"`, "'+1", "'-2+3", "'@SUM(A1)", 'plain']);
  });

  it('leaves numbers alone and formats paise as rupees', () => {
    expect(toCsv(['n'], [[-5]]).endsWith('-5\r\n')).toBe(true);
    expect(paiseToDecimal(149950)).toBe('1499.50');
  });
});

describe('IST months', () => {
  it('gives month boundaries in India time', () => {
    const { start, end } = monthRange('2026-12');
    expect(start.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(end.toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });

  it('shifts across years and reads the current IST month', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(istMonthKey(new Date('2026-12-31T19:00:00Z'))).toBe('2027-01'); // 00:30 IST on 1 Jan
  });

  it('rejects malformed months', () => {
    expect(() => monthRange('2026-13')).toThrow();
  });
});

describe('budgetState', () => {
  it('flags 80% as a warning and 100% as over', () => {
    expect(budgetState(null, 500)).toBe('none');
    expect(budgetState(100_000, 79_999)).toBe('ok');
    expect(budgetState(100_000, 80_000)).toBe('warning');
    expect(budgetState(100_000, 100_000)).toBe('over');
    expect(budgetState(0, 1)).toBe('over');
  });
});
