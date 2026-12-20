import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { Types } from 'mongoose';
import { z } from 'zod';
import { authOf, requireAuth, requireRole, tenant } from '../../middleware/auth';
import { AppError } from '../../middleware/errors';
import { idParam, objectId } from '../../middleware/validate';
import { CARD_TXN_STATUSES } from '../../models';
import {
  assignCard,
  autoMatch,
  candidatesFor,
  cardSummary,
  ignore,
  importStatement,
  listImports,
  listTransactions,
  matchManually,
  previewStatement,
  remind,
  restore,
  sampleStatement,
  unmatch,
} from './service';

const MAX_STATEMENT_BYTES = 2 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_STATEMENT_BYTES, files: 1, fields: 0 } });

function single(req: Request, res: Response, next: NextFunction) {
  upload.single('file')(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      return next(
        err.code === 'LIMIT_FILE_SIZE'
          ? new AppError(413, 'FILE_TOO_LARGE', 'Statements can be up to 2 MB. Split a longer statement into months.')
          : new AppError(400, 'BAD_UPLOAD', 'Upload one file in the "file" field'),
      );
    }
    next(err as Error | undefined);
  });
}

/** The uploaded statement as text: UTF-8, or Windows-1252 for files saved by older Excel versions. */
function statementText(req: Request): { name: string; text: string } {
  const file = req.file;
  if (!file?.buffer.length) throw new AppError(400, 'BAD_UPLOAD', 'Choose a CSV file to upload');
  const name = file.originalname || 'statement.csv';
  // an Excel workbook (zip) or old .xls (OLE): the most common mistake, so say exactly what to do
  const magic = file.buffer.subarray(0, 4).toString('latin1');
  if (magic === 'PK\u0003\u0004' || magic === '\u00d0\u00cf\u0011\u00e0' || /\.xlsx?$/i.test(name)) {
    throw new AppError(415, 'UNSUPPORTED_TYPE', 'This looks like an Excel workbook. Save it as CSV first (File → Save As → CSV).');
  }
  if (!/\.(csv|txt)$/i.test(name) && !/csv|text\/plain/.test(file.mimetype)) {
    throw new AppError(415, 'UNSUPPORTED_TYPE', 'Upload the statement as a CSV file. In Excel, use File → Save As → CSV.');
  }
  let text = file.buffer.toString('utf8');
  if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(file.buffer);
  if (text.includes('\u0000')) throw new AppError(415, 'UNSUPPORTED_TYPE', 'This file is not a text CSV');
  return { name, text };
}

const ListQuery = z.object({
  status: z.enum(CARD_TXN_STATUSES).optional(),
  holder: z.union([objectId, z.literal('unassigned')]).optional(),
  q: z.string().trim().max(60).optional(),
  importId: objectId.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const last4 = z.string().regex(/^\d{4}$/, 'Enter the last 4 digits of the card');

export function cardsRouter(jwtSecret: string): Router {
  const router = Router();
  const auth = requireAuth(jwtSecret);
  const finance = requireRole('finance');

  // ---- the signed-in person's own card charges ----
  router.get('/card-transactions/mine', auth, async (req, res) => {
    const query = ListQuery.omit({ holder: true, importId: true }).parse(req.query);
    res.json(await listTransactions(tenant(req).orgId, query, new Types.ObjectId(authOf(req).userId)));
  });
  router.get('/card-transactions/mine/summary', auth, async (req, res) => {
    res.json(await cardSummary(tenant(req).orgId, new Types.ObjectId(authOf(req).userId)));
  });

  // ---- finance ----
  router.get('/card-transactions/summary', auth, finance, async (req, res) => {
    res.json(await cardSummary(tenant(req).orgId));
  });
  router.get('/card-transactions/imports', auth, finance, async (req, res) => {
    res.json({ items: await listImports(tenant(req).orgId) });
  });
  router.get('/card-transactions/sample.csv', auth, finance, async (req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sample-card-statement.csv"');
    res.send(await sampleStatement(tenant(req).orgId));
  });
  router.post('/card-transactions/import/preview', auth, finance, single, async (req, res) => {
    const { text } = statementText(req);
    res.json(await previewStatement(tenant(req).orgId, text));
  });
  router.post('/card-transactions/import', auth, finance, single, async (req, res) => {
    const { name, text } = statementText(req);
    res.status(201).json(await importStatement(tenant(req).orgId, new Types.ObjectId(authOf(req).userId), name, text));
  });
  router.post('/card-transactions/auto-match', auth, finance, async (req, res) => {
    res.json({ matched: await autoMatch(tenant(req).orgId) });
  });
  router.post('/card-transactions/remind', auth, finance, async (req, res) => {
    const { holderIds } = z.object({ holderIds: z.array(objectId).max(500).optional() }).parse(req.body ?? {});
    res.json(await remind(tenant(req).orgId, holderIds?.map((h) => new Types.ObjectId(h))));
  });
  router.post('/card-transactions/assign-card', auth, finance, async (req, res) => {
    const input = z.object({ cardLast4: last4, userId: objectId }).parse(req.body);
    res.json(await assignCard(tenant(req).orgId, input.cardLast4, new Types.ObjectId(input.userId)));
  });
  router.get('/card-transactions', auth, finance, async (req, res) => {
    res.json(await listTransactions(tenant(req).orgId, ListQuery.parse(req.query)));
  });
  router.get('/card-transactions/:id/candidates', auth, finance, async (req, res) => {
    res.json(await candidatesFor(tenant(req).orgId, idParam(req.params.id)));
  });
  router.post('/card-transactions/:id/match', auth, finance, async (req, res) => {
    const input = z.object({ claimId: objectId, itemId: objectId }).parse(req.body);
    res.json(await matchManually(tenant(req).orgId, new Types.ObjectId(authOf(req).userId), idParam(req.params.id), new Types.ObjectId(input.claimId), new Types.ObjectId(input.itemId)));
  });
  router.post('/card-transactions/:id/unmatch', auth, finance, async (req, res) => {
    res.json(await unmatch(tenant(req).orgId, new Types.ObjectId(authOf(req).userId), idParam(req.params.id)));
  });
  router.post('/card-transactions/:id/ignore', auth, finance, async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(3, 'Say why this charge needs no claim').max(200) }).parse(req.body);
    res.json(await ignore(tenant(req).orgId, new Types.ObjectId(authOf(req).userId), idParam(req.params.id), reason));
  });
  router.post('/card-transactions/:id/restore', auth, finance, async (req, res) => {
    res.json(await restore(tenant(req).orgId, idParam(req.params.id)));
  });

  return router;
}
