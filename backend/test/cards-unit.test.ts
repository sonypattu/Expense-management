import { parseCsv } from '../src/lib/csv';
import { cardLast4, findColumns, parseAmount, parseDate, parseStatement, StatementError } from '../src/modules/cards/statement';
import { autoMatchAll, autoPick, merchantSimilarity, suggestions } from '../src/modules/cards/matching';
import { carryLinks } from '../src/modules/cards/service';
import { formatInr } from '../src/modules/policy/evaluate';
import { Types } from 'mongoose';

describe('parseCsv', () => {
  it('handles quotes, doubled quotes, embedded commas and line breaks, BOM and CRLF', () => {
    const text = '\uFEFFa,b,c\r\n"x, y","say ""hi""","line1\nline2"\r\n\r\n1,2,3';
    expect(parseCsv(text)).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'say "hi"', 'line1\nline2'],
      ['1', '2', '3'],
    ]);
  });
});

describe('statement fields', () => {
  it('reads Indian date formats day first', () => {
    expect(parseDate('03/11/2026')).toBe('2026-11-03');
    expect(parseDate('3-11-26')).toBe('2026-11-03');
    expect(parseDate('2026-11-03')).toBe('2026-11-03');
    expect(parseDate('03-Nov-2026')).toBe('2026-11-03');
    expect(parseDate('03 Sept 2026 18:45')).toBe('2026-09-03');
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseDate('11/31/2026')).toBeNull();
    expect(parseDate('yesterday')).toBeNull();
  });

  it('reads amounts exactly, with Dr/Cr, minus signs, brackets and rupee symbols', () => {
    expect(parseAmount('₹1,23,456.5 Dr')).toEqual({ paise: 12345650, credit: false });
    expect(parseAmount('Rs. 450')).toEqual({ paise: 45000, credit: false });
    expect(parseAmount('450.00 CR')).toEqual({ paise: 45000, credit: true });
    expect(parseAmount('-0.10')).toEqual({ paise: 10, credit: true });
    expect(parseAmount('(1,200.00)')).toEqual({ paise: 120000, credit: true });
    expect(parseAmount('0.1')).toEqual({ paise: 10, credit: false }); // no floating point surprises
    expect(parseAmount('12.345')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });

  it('keeps only the last four digits of a card number', () => {
    expect(cardLast4('XXXX XXXX XXXX 4021')).toEqual({ last4: '4021', full: false });
    expect(cardLast4('4111111111114021')).toEqual({ last4: '4021', full: true });
    expect(cardLast4('**4021')).toEqual({ last4: '4021', full: false });
    expect(cardLast4('n/a')).toBeNull();
  });

  it('recognises common bank column names, and does not take the holder name for the card', () => {
    expect(findColumns(['Txn Date', 'Card No.', 'Card Holder Name', 'Narration', 'Ref No', 'Amount (₹)', 'Dr/Cr'])).toEqual({
      date: 0, card: 1, merchant: 3, reference: 4, amount: 5, type: 6,
    });
    expect(findColumns(['Card Holder Name', 'Date', 'Description', 'Amount']).card).toBeUndefined();
  });
});

describe('parseStatement', () => {
  const statement = [
    'Corporate Card Statement,Acme',
    'Statement date,05/12/2026',
    '',
    'Transaction Date,Card Number,Card Holder,Transaction Details,Reference No,Amount (INR),Dr/Cr',
    '03/11/2026,XXXX XXXX XXXX 4021,RAHUL,"SKYLINE AIRWAYS, MUMBAI",9001,"6,420.00",DR',
    '03/11/2026,XXXX XXXX XXXX 4021,RAHUL,UBER TRIP,9002,250.00,DR',
    '03/11/2026,XXXX XXXX XXXX 4021,RAHUL,UBER TRIP,9002,250.00,DR',
    '04/11/2026,4111111111113186,SNEHA,REFUND SKYLINE,9003,1200,CR',
    '31/11/2026,XXXX 3186,SNEHA,BAD DATE,9004,100,DR',
    ',,,Total,,7120.00,',
  ].join('\r\n');

  it('finds the header below a preamble, skips credits and totals, and reports bad rows with line numbers', () => {
    const r = parseStatement(statement);
    expect(r.columns).toMatchObject({ date: 'Transaction Date', card: 'Card Number', merchant: 'Transaction Details', amount: 'Amount (INR)' });
    expect(r.rows).toHaveLength(3);
    expect(r.rows[0]).toMatchObject({ row: 5, cardLast4: '4021', ymd: '2026-11-03', merchant: 'SKYLINE AIRWAYS, MUMBAI', amountPaise: 642000, reference: '9001' });
    expect(r.rows[0].txnDate.toISOString()).toBe('2026-11-03T06:30:00.000Z'); // noon in India
    expect(r.skipped).toEqual([{ row: 8, reason: 'Credit, refund or payment' }]);
    expect(r.errors).toEqual([{ row: 9, message: 'date “31/11/2026” is not a date' }]);
    expect(r.fullCardNumbersSeen).toBe(true);
  });

  it('gives identical charges on the same day different keys, and the same keys when the file is imported again', () => {
    const a = parseStatement(statement);
    const b = parseStatement(statement);
    expect(a.rows[1].dedupeKey).not.toBe(a.rows[2].dedupeKey);
    expect(a.rows.map((x) => x.dedupeKey)).toEqual(b.rows.map((x) => x.dedupeKey));
  });

  it('uses the card number above the table for single-card statements, and separate debit/credit columns', () => {
    const r = parseStatement('Card No: XXXX-XXXX-XXXX-7733\nDate,Description,Debit,Credit\n12-Nov-2026,HOTEL STAY,"5,000.00",\n13-Nov-2026,PAYMENT RECEIVED,,"5,000.00"\n');
    expect(r.statementCard).toBe('7733');
    expect(r.rows).toEqual([expect.objectContaining({ cardLast4: '7733', amountPaise: 500000, merchant: 'HOTEL STAY' })]);
    expect(r.skipped).toHaveLength(1);
  });

  it('explains what is missing when the layout is not recognised', () => {
    expect(() => parseStatement('name,value\na,1')).toThrow(StatementError);
    expect(() => parseStatement('Date,Description,Amount\n01/11/2026,X,10')).toThrow(/which card/);
  });
});

describe('matching', () => {
  const item = (itemId: string, ymd: string, amountPaise: number, merchant = 'SkyLine Airways') => ({ claimId: 'c1', itemId, ymd, amountPaise, merchant });
  const txn = { id: 't1', ymd: '2026-11-03', amountPaise: 642000, merchant: 'SKYLINE AIRWAYS MUMBAI' };

  it('scores merchant names by shared words', () => {
    expect(merchantSimilarity('SKYLINE AIRWAYS MUMBAI', 'SkyLine Airways')).toBe(1);
    expect(merchantSimilarity('BUSINESS INN HYD', 'Business Inn')).toBe(1);
    expect(merchantSimilarity('UBER TRIP', 'Lakeview Suites')).toBe(0);
  });

  it('matches automatically only on the exact amount within 3 days', () => {
    expect(autoPick(txn, [item('i1', '2026-11-05', 642000)])?.item.itemId).toBe('i1');
    expect(autoPick(txn, [item('i1', '2026-11-07', 642000)])).toBeNull(); // 4 days apart
    expect(autoPick(txn, [item('i1', '2026-11-03', 642100)])).toBeNull(); // ₹1 different
  });

  it('leaves a tie for a person, but breaks it on date and merchant when one is clearly better', () => {
    expect(autoPick(txn, [item('i1', '2026-11-03', 642000, 'Hotel'), item('i2', '2026-11-03', 642000, 'Hotel')])).toBeNull();
    expect(autoPick(txn, [item('i1', '2026-11-03', 642000), item('i2', '2026-11-05', 642000, 'Hotel')])?.item.itemId).toBe('i1');
  });

  it('uses each bill once across many charges', () => {
    const t2 = { ...txn, id: 't2', ymd: '2026-11-04' };
    const pairs = autoMatchAll([t2, txn], [item('i1', '2026-11-03', 642000)]);
    expect(pairs).toEqual([{ txnId: 't1', item: expect.objectContaining({ itemId: 'i1' }), score: expect.any(Number) }]);
  });

  it('suggests close bills for a person to choose, best first', () => {
    const s = suggestions(txn, [item('far', '2026-11-20', 642000), item('near', '2026-11-04', 640000), item('exact', '2026-11-06', 642000)]);
    expect(s.map((x) => x.item.itemId)).toEqual(['exact', 'near']);
  });

  it('keeps a card link through an edit only when amount, date and payment mode are unchanged', () => {
    const id = new Types.ObjectId();
    const txnId = new Types.ObjectId();
    const prev = [{ _id: id, amountPaise: 1000, expenseDate: new Date('2026-11-03T06:30:00Z'), paymentMode: 'corporate_card', cardTransactionId: txnId }];
    expect(carryLinks(prev, [{ _id: id, amountPaise: 1000, expenseDate: new Date('2026-11-03T06:30:00Z'), paymentMode: 'corporate_card' }])[0].cardTransactionId).toBe(txnId);
    expect(carryLinks(prev, [{ _id: id, amountPaise: 1200, expenseDate: new Date('2026-11-03T06:30:00Z'), paymentMode: 'corporate_card' }])[0].cardTransactionId).toBeUndefined();
    expect(carryLinks(prev, [{ _id: id, amountPaise: 1000, expenseDate: new Date('2026-11-03T06:30:00Z'), paymentMode: 'personal' }])[0].cardTransactionId).toBeUndefined();
  });
});

describe('formatInr', () => {
  it('shows paise with two digits, and none for whole rupees', () => {
    expect(formatInr(149950)).toBe('₹1,499.50');
    expect(formatInr(15000000)).toBe('₹1,50,000');
  });
});
