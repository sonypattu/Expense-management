import { detectReceiptType, safeFilename } from '../src/modules/receipts/filetype';
import { formatClaimNumber, istYear } from '../src/modules/claims/numbering';

describe('detectReceiptType', () => {
  it('recognises JPEG, PNG and PDF by their first bytes', () => {
    expect(detectReceiptType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('image/jpeg');
    expect(detectReceiptType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(detectReceiptType(Buffer.from('%PDF-1.7\n'))).toBe('application/pdf');
  });

  it('rejects anything else, whatever its name', () => {
    expect(detectReceiptType(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect(detectReceiptType(Buffer.from('GIF89a'))).toBeNull();
    expect(detectReceiptType(Buffer.alloc(0))).toBeNull();
  });
});

describe('safeFilename', () => {
  it('keeps readable names and forces the real extension', () => {
    expect(safeFilename('Lunch bill.JPG', 'image/jpeg')).toBe('Lunch bill.jpg');
    expect(safeFilename('invoice.exe', 'application/pdf')).toBe('invoice.pdf');
  });

  it('strips characters that could break headers or paths', () => {
    expect(safeFilename('../../etc/"passwd"\r\n.png', 'image/png')).toBe('etcpasswd.png');
    expect(safeFilename('', 'image/png')).toBe('receipt.png');
  });
});

describe('claim numbers', () => {
  it('formats as EXP-<year>-<6 digits>', () => {
    expect(formatClaimNumber(2026, 81)).toBe('EXP-2026-000081');
  });

  it('uses the India year at the turn of the year', () => {
    expect(istYear(new Date('2026-12-31T19:00:00Z'))).toBe(2027); // 00:30 IST on 1 Jan
    expect(istYear(new Date('2026-12-31T18:00:00Z'))).toBe(2026); // 23:30 IST on 31 Dec
  });
});
