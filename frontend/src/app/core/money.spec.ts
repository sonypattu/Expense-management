import { formatInr, paiseToRupees, rupeesToPaise } from './money';
import { ruleSummary } from '../pages/settings/categories-page';

describe('money helpers', () => {
  it('formats paise as rupees with Indian digit grouping', () => {
    expect(formatInr(15000000)).toBe('₹1,50,000');
    expect(formatInr(149950)).toBe('₹1,499.50');
    expect(formatInr(-2250000)).toBe('-₹22,500');
    expect(formatInr(null)).toBe('—');
  });

  it('converts rupee input to whole paise without float errors', () => {
    expect(rupeesToPaise(1499.5)).toBe(149950);
    expect(rupeesToPaise('1,499.50')).toBe(149950);
    expect(rupeesToPaise(0.1 + 0.2)).toBe(30);
    expect(rupeesToPaise('')).toBeNull();
    expect(rupeesToPaise(-5)).toBeNull();
    expect(paiseToRupees(149950)).toBe(1499.5);
  });
});

describe('ruleSummary', () => {
  const none = { maxPerItemPaise: null, maxPerDayPaise: null, maxPerMonthPaise: null, receiptRequiredAbovePaise: null, blocked: false, maxAgeDays: null, requiresProject: false };

  it('describes rules in plain language', () => {
    expect(ruleSummary({ ...none, maxPerItemPaise: 150000, maxPerDayPaise: 200000, receiptRequiredAbovePaise: 50000, maxAgeDays: 60 })).toEqual([
      'Up to ₹1,500 per bill',
      '₹2,000 per day',
      'Receipt above ₹500',
      'Within 60 days',
    ]);
    expect(ruleSummary({ ...none, receiptRequiredAbovePaise: 0, requiresProject: true })).toEqual(['Receipt always', 'Project code']);
    expect(ruleSummary(none)).toEqual(['No limits']);
    expect(ruleSummary({ ...none, blocked: true, maxPerItemPaise: 1 })).toEqual(['Not reimbursable']);
  });
});
