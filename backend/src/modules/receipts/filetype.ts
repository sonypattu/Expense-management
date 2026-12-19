export type ReceiptType = 'image/jpeg' | 'image/png' | 'application/pdf';

/**
 * Detects the real file type from its first bytes ("magic numbers"), ignoring the file name
 * and the browser-supplied content type, which an attacker controls.
 */
export function detectReceiptType(buf: Buffer): ReceiptType | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

/** Keeps a file name safe to store and to send back in a Content-Disposition header. */
export function safeFilename(name: string, type: ReceiptType): string {
  const ext = type === 'application/pdf' ? '.pdf' : type === 'image/png' ? '.png' : '.jpg';
  const base = name
    .replace(/\.[^.]*$/, '')
    .normalize('NFKD')
    .replace(/[^\w\- ]+/g, '')
    .trim()
    .slice(0, 80);
  return `${base || 'receipt'}${ext}`;
}
