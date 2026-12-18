import { evaluateClaim, hasHardViolation, istDay, type CategoryForPolicy } from '../src/modules/policy/evaluate';

const NOW = new Date('2026-12-18T10:00:00+05:30');
const d = (s: string) => new Date(`${s}T12:00:00+05:30`);

const cats = new Map<string, CategoryForPolicy>([
  ['meals', { id: 'meals', name: 'Meals', policy: { maxPerItemPaise: 150_000, maxPerDayPaise: 200_000, receiptRequiredAbovePaise: 50_000, maxAgeDays: 60 } }],
  ['mobile', { id: 'mobile', name: 'Mobile', policy: { maxPerMonthPaise: 100_000 } }],
  ['alcohol', { id: 'alcohol', name: 'Alcohol', policy: { blocked: true } }],
  ['client', { id: 'client', name: 'Client travel', policy: { requiresProject: true } }],
]);

const rules = (vs: { rule: string }[]) => vs.map((v) => v.rule);

describe('policy engine', () => {
  it('passes a compliant item', () => {
    const [v] = evaluateClaim({ items: [{ categoryId: 'meals', amountPaise: 80_000, expenseDate: d('2026-12-17'), receiptCount: 1 }] }, cats, [], NOW);
    expect(v).toEqual([]);
  });

  it('flags a bill over the per-item limit as soft', () => {
    const [v] = evaluateClaim({ items: [{ categoryId: 'meals', amountPaise: 180_000, expenseDate: d('2026-12-17'), receiptCount: 1 }] }, cats, [], NOW);
    expect(v).toEqual([expect.objectContaining({ rule: 'MAX_PER_ITEM', severity: 'soft' })]);
    expect(v[0].message).toContain('₹1,800');
    expect(v[0].message).toContain('₹1,500');
  });

  it('requires a receipt above the threshold (hard)', () => {
    const result = evaluateClaim({ items: [{ categoryId: 'meals', amountPaise: 60_000, expenseDate: d('2026-12-17'), receiptCount: 0 }] }, cats, [], NOW);
    expect(rules(result[0])).toEqual(['RECEIPT_REQUIRED']);
    expect(hasHardViolation(result)).toBe(true);
  });

  it('does not require a receipt at exactly the threshold', () => {
    const [v] = evaluateClaim({ items: [{ categoryId: 'meals', amountPaise: 50_000, expenseDate: d('2026-12-17'), receiptCount: 0 }] }, cats, [], NOW);
    expect(v).toEqual([]);
  });

  it('blocks blocked categories', () => {
    const [v] = evaluateClaim({ items: [{ categoryId: 'alcohol', amountPaise: 10_000, expenseDate: d('2026-12-17'), receiptCount: 1 }] }, cats, [], NOW);
    expect(rules(v)).toEqual(['BLOCKED_CATEGORY']);
  });

  it('rejects bills older than maxAgeDays and future-dated bills', () => {
    const result = evaluateClaim(
      {
        items: [
          { categoryId: 'meals', amountPaise: 10_000, expenseDate: d('2026-09-01'), receiptCount: 1 },
          { categoryId: 'meals', amountPaise: 10_000, expenseDate: d('2026-12-25'), receiptCount: 1 },
        ],
      },
      cats,
      [],
      NOW,
    );
    expect(rules(result[0])).toEqual(['TOO_OLD']);
    expect(rules(result[1])).toEqual(['FUTURE_DATE']);
  });

  it('requires a project code when the category says so', () => {
    const item = { categoryId: 'client', amountPaise: 10_000, expenseDate: d('2026-12-17'), receiptCount: 1 };
    expect(rules(evaluateClaim({ items: [item] }, cats, [], NOW)[0])).toEqual(['PROJECT_REQUIRED']);
    expect(evaluateClaim({ projectCode: 'ACME-01', items: [item] }, cats, [], NOW)[0]).toEqual([]);
  });

  it('applies the daily limit across items in the claim and history, by IST day', () => {
    const history = [{ categoryId: 'meals', amountPaise: 120_000, expenseDate: d('2026-12-17') }];
    const result = evaluateClaim(
      {
        items: [
          { categoryId: 'meals', amountPaise: 50_000, expenseDate: d('2026-12-17'), receiptCount: 0 }, // 1,200 + 500 = 1,700 ok
          { categoryId: 'meals', amountPaise: 40_000, expenseDate: d('2026-12-17'), receiptCount: 0 }, // 2,100 > 2,000
          { categoryId: 'meals', amountPaise: 40_000, expenseDate: d('2026-12-16'), receiptCount: 0 }, // other day ok
        ],
      },
      cats,
      history,
      NOW,
    );
    expect(result.map(rules)).toEqual([[], ['MAX_PER_DAY'], []]);
  });

  it('applies the monthly limit', () => {
    const history = [{ categoryId: 'mobile', amountPaise: 70_000, expenseDate: d('2026-12-02') }];
    const [v] = evaluateClaim({ items: [{ categoryId: 'mobile', amountPaise: 40_000, expenseDate: d('2026-12-15'), receiptCount: 0 }] }, cats, history, NOW);
    expect(rules(v)).toEqual(['MAX_PER_MONTH']);
  });

  it('flags unknown categories', () => {
    const [v] = evaluateClaim({ items: [{ categoryId: 'nope', amountPaise: 1, expenseDate: d('2026-12-17'), receiptCount: 0 }] }, cats, [], NOW);
    expect(rules(v)).toEqual(['UNKNOWN_CATEGORY']);
  });

  it('buckets days in India Standard Time', () => {
    // 20:00 UTC on 17 Dec is 01:30 IST on 18 Dec
    expect(istDay(new Date('2026-12-17T20:00:00Z'))).toBe('2026-12-18');
  });
});
