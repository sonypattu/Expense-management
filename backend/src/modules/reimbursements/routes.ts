import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { authOf, requireAuth, requireRole, tenant } from '../../middleware/auth';
import { idParam, objectId } from '../../middleware/validate';
import { ReimbursementBatch, User } from '../../models';
import { batchDetail, batchSummary, createBatch, deleteDraftBatch, markPaid, payoutCsv, readyToPay } from './service';

const CreateSchema = z.object({
  claimIds: z.array(objectId).min(1, 'Choose at least one claim').max(500),
  note: z.string().trim().max(300).optional(),
});

const PaidSchema = z.object({
  paymentReference: z.string().trim().min(3, 'Enter the bank reference (UTR or similar)').max(60),
  paidOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .transform((s) => new Date(`${s}T12:00:00+05:30`))
    .optional(),
});

export function reimbursementsRouter(jwtSecret: string): Router {
  const router = Router();
  router.use('/reimbursements', requireAuth(jwtSecret), requireRole('finance'));

  router.get('/reimbursements/ready', async (req, res) => {
    res.json(await readyToPay(tenant(req).orgId));
  });

  router.get('/reimbursements', async (req, res) => {
    const orgId = tenant(req).orgId;
    const batches = await ReimbursementBatch.find({ orgId }).sort({ createdAt: -1 }).limit(100).lean();
    const userIds = [...new Set(batches.flatMap((b) => [b.createdBy, b.paidBy]).filter(Boolean).map(String))];
    const users = new Map((await User.find({ orgId, _id: { $in: userIds } }, { name: 1 }).lean()).map((u) => [String(u._id), u]));
    res.json({ items: batches.map((b) => batchSummary(b, users)) });
  });

  router.post('/reimbursements', async (req, res) => {
    const { claimIds, note } = CreateSchema.parse(req.body);
    const orgId = tenant(req).orgId;
    const { batch, skipped } = await createBatch(orgId, new Types.ObjectId(authOf(req).userId), claimIds, note);
    res.status(201).json({ ...(await batchDetail(orgId, batch._id)), skipped });
  });

  router.get('/reimbursements/:id', async (req, res) => {
    res.json(await batchDetail(tenant(req).orgId, idParam(req.params.id)));
  });

  router.get('/reimbursements/:id/export.csv', async (req, res) => {
    const { filename, csv } = await payoutCsv(tenant(req).orgId, idParam(req.params.id));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(csv);
  });

  router.post('/reimbursements/:id/mark-paid', async (req, res) => {
    const { paymentReference, paidOn } = PaidSchema.parse(req.body);
    const orgId = tenant(req).orgId;
    const id = idParam(req.params.id);
    await markPaid(orgId, new Types.ObjectId(authOf(req).userId), id, paymentReference, paidOn ?? new Date());
    res.json(await batchDetail(orgId, id));
  });

  router.delete('/reimbursements/:id', async (req, res) => {
    await deleteDraftBatch(tenant(req).orgId, idParam(req.params.id));
    res.status(204).end();
  });

  return router;
}
