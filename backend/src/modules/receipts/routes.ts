import { createHash } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import mongoose, { Types } from 'mongoose';
import rateLimit from 'express-rate-limit';
import { authOf, requireAuth, tenant } from '../../middleware/auth';
import { AppError } from '../../middleware/errors';
import { idParam } from '../../middleware/validate';
import { Claim, Receipt, User } from '../../models';
import { canViewEmployeeData } from '../claims/access';
import { detectReceiptType, safeFilename } from './filetype';

export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db!, { bucketName: 'receipt_files' });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RECEIPT_BYTES, files: 1, fields: 0 },
});

/** multer errors → the API's error format */
function single(req: Request, res: Response, next: NextFunction) {
  upload.single('file')(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      return next(
        err.code === 'LIMIT_FILE_SIZE'
          ? new AppError(413, 'FILE_TOO_LARGE', 'Receipts can be up to 5 MB. Try a smaller photo or a PDF.')
          : new AppError(400, 'BAD_UPLOAD', 'Upload one file in the "file" field'),
      );
    }
    next(err as Error | undefined);
  });
}

export interface ReceiptDto {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt: Date;
  isDemo: boolean;
  duplicateOf?: { receiptId: string; claimNumber?: string; uploadedBy?: string; uploadedAt: Date } | null;
}

export function toReceiptDto(r: { _id: unknown; filename: string; contentType: string; sizeBytes: number; createdAt?: Date; storage?: { kind?: string | null } | null }): ReceiptDto {
  return {
    id: String(r._id),
    filename: r.filename,
    contentType: r.contentType,
    sizeBytes: r.sizeBytes,
    uploadedAt: r.createdAt ?? new Date(0),
    isDemo: r.storage?.kind === 'demo',
  };
}

export function receiptsRouter(jwtSecret: string): Router {
  const router = Router();
  router.use('/receipts', requireAuth(jwtSecret));
  const uploadLimiter = rateLimit({
    windowMs: 60_000,
    limit: 60,
    keyGenerator: (req) => authOf(req).userId,
    handler: (_req, res) => res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many uploads. Please wait a minute.' } }),
  });

  /** Upload one receipt (multipart/form-data, field "file"). Flags identical files already in the organisation. */
  router.post('/receipts', uploadLimiter, single, async (req, res) => {
    const file = req.file;
    if (!file) throw new AppError(400, 'BAD_UPLOAD', 'Choose a file to upload');
    const type = detectReceiptType(file.buffer);
    if (!type) throw new AppError(415, 'UNSUPPORTED_FILE', 'Receipts must be JPEG or PNG photos, or PDFs');

    const scope = tenant(req);
    const { userId } = authOf(req);
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const filename = safeFilename(file.originalname || 'receipt', type);
    const receiptId = new Types.ObjectId();

    const fileId = await new Promise<Types.ObjectId>((resolve, reject) => {
      const stream = bucket().openUploadStream(filename, { metadata: { orgId: scope.orgId, receiptId, contentType: type } });
      stream.once('error', reject).once('finish', () => resolve(stream.id as Types.ObjectId));
      stream.end(file.buffer);
    });

    const earlier = await Receipt.findOne({ ...scope, sha256 }).sort({ createdAt: 1 }).lean();
    const receipt = await Receipt.create({
      _id: receiptId,
      ...scope,
      uploadedBy: new Types.ObjectId(userId),
      filename,
      contentType: type,
      sizeBytes: file.size,
      sha256,
      storage: { kind: 'gridfs', fileId },
    });

    let duplicateOf: ReceiptDto['duplicateOf'] = null;
    if (earlier) {
      const [claim, uploader] = await Promise.all([
        Claim.findOne({ ...scope, 'items.receiptIds': earlier._id, status: { $nin: ['CANCELLED'] } }, { number: 1 }).lean(),
        User.findOne({ ...scope, _id: earlier.uploadedBy }, { name: 1 }).lean(),
      ]);
      duplicateOf = { receiptId: String(earlier._id), claimNumber: claim?.number, uploadedBy: uploader?.name, uploadedAt: earlier.createdAt! };
    }
    res.status(201).json({ ...toReceiptDto(receipt.toObject()), duplicateOf });
  });

  router.get('/receipts/:id', async (req, res) => {
    const receipt = await findViewable(req);
    res.json(toReceiptDto(receipt));
  });

  /** The file itself. Demo receipts have no file, so a placeholder image is returned. */
  router.get('/receipts/:id/file', async (req, res) => {
    const receipt = await findViewable(req);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");

    if (receipt.storage?.kind !== 'gridfs' || !receipt.storage.fileId) {
      res.type('image/svg+xml').send(placeholderSvg(receipt.filename));
      return;
    }
    res.type(receipt.contentType);
    res.setHeader('Content-Disposition', `inline; filename="${receipt.filename}"`);
    bucket()
      .openDownloadStream(receipt.storage.fileId as Types.ObjectId)
      .once('error', () => {
        if (!res.headersSent) res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Receipt file not found' } });
        else res.end();
      })
      .pipe(res);
  });

  /** Only the uploader, and only while no submitted claim uses it. Drafts that use it lose the link. */
  router.delete('/receipts/:id', async (req, res) => {
    const scope = tenant(req);
    const receipt = await Receipt.findOne({ _id: idParam(req.params.id), ...scope }).lean();
    if (!receipt || String(receipt.uploadedBy) !== authOf(req).userId) throw new AppError(404, 'NOT_FOUND', 'Receipt not found');
    const locked = await Claim.exists({ ...scope, 'items.receiptIds': receipt._id, status: { $nin: ['DRAFT', 'RETURNED', 'CANCELLED'] } });
    if (locked) throw new AppError(409, 'RECEIPT_IN_USE', 'This receipt belongs to a submitted claim and cannot be deleted');
    await Claim.updateMany({ ...scope, 'items.receiptIds': receipt._id }, { $pull: { 'items.$[].receiptIds': receipt._id } });
    await Receipt.deleteOne({ _id: receipt._id });
    if (receipt.storage?.kind === 'gridfs' && receipt.storage.fileId) {
      await bucket().delete(receipt.storage.fileId as Types.ObjectId).catch(() => undefined);
    }
    res.status(204).end();
  });

  return router;
}

/** The uploader, or anyone allowed to see the claim it belongs to. */
async function findViewable(req: Request) {
  const scope = tenant(req);
  const receipt = await Receipt.findOne({ _id: idParam(req.params.id), ...scope }).lean();
  if (!receipt) throw new AppError(404, 'NOT_FOUND', 'Receipt not found');
  if (String(receipt.uploadedBy) === authOf(req).userId) return receipt;
  const claim = await Claim.findOne({ ...scope, 'items.receiptIds': receipt._id }, { employeeId: 1 }).lean();
  if (claim && (await canViewEmployeeData(req, claim.employeeId))) return receipt;
  throw new AppError(404, 'NOT_FOUND', 'Receipt not found');
}

const escapeXml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);

function placeholderSvg(filename: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="640" viewBox="0 0 480 640">
  <rect width="480" height="640" fill="#f6f6f9"/>
  <rect x="60" y="60" width="360" height="520" rx="12" fill="#fff" stroke="#c7c7d1"/>
  <text x="240" y="150" font-family="sans-serif" font-size="26" text-anchor="middle" fill="#44464f">Demo receipt</text>
  <text x="240" y="190" font-family="sans-serif" font-size="16" text-anchor="middle" fill="#74777f">${escapeXml(filename)}</text>
  ${[260, 300, 340, 380, 420].map((y, i) => `<rect x="100" y="${y}" width="${[280, 220, 250, 180, 200][i]}" height="12" rx="6" fill="#e3e3ea"/>`).join('')}
  <text x="240" y="520" font-family="sans-serif" font-size="14" text-anchor="middle" fill="#74777f">Sample data: no real file was uploaded</text>
</svg>`;
}
