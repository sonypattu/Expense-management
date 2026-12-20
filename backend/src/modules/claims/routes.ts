import { Router } from 'express';
import { Types } from 'mongoose';
import { authOf, requireAuth, tenant } from '../../middleware/auth';
import { AppError } from '../../middleware/errors';
import { idParam } from '../../middleware/validate';
import { Claim, User, type ClaimStatus } from '../../models';
import { evaluateClaim } from '../policy/evaluate';
import { canViewEmployeeData } from './access';
import { ClaimInputSchema, CommentSchema, ListQuerySchema, PolicyCheckSchema, expenseDate } from './schemas';
import {
  cancelClaim,
  categoryMap,
  claimDetail,
  claimSummary,
  createDraft,
  deleteDraft,
  limitHistory,
  loadClaim,
  submitClaim,
  updateDraft,
} from './service';

const OPEN_STATUSES: ClaimStatus[] = ['DRAFT', 'RETURNED', 'SUBMITTED', 'MANAGER_APPROVED', 'FINANCE_APPROVED'];

export function claimsRouter(jwtSecret: string): Router {
  const router = Router();
  router.use('/claims', requireAuth(jwtSecret));

  /** The signed-in employee's own claims, newest first, with counts per status for the tabs. */
  router.get('/claims', async (req, res) => {
    const q = ListQuerySchema.parse(req.query);
    const scope = tenant(req);
    const employeeId = new Types.ObjectId(authOf(req).userId);
    const base = { ...scope, employeeId };
    // a claim paid entirely on the company card is finished at final approval: nothing is owed
    const filter: Record<string, unknown> =
      q.status === 'OPEN'
        ? { ...base, status: { $in: OPEN_STATUSES }, $nor: [{ status: 'FINANCE_APPROVED', reimbursablePaise: 0 }] }
        : q.status
          ? { ...base, status: q.status }
          : base;

    const [claims, total, counts] = await Promise.all([
      Claim.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.pageSize).limit(q.pageSize).lean(),
      Claim.countDocuments(filter),
      Claim.aggregate<{ _id: string; count: number; totalPaise: number; reimbursablePaise: number; cardOnly: number }>([
        { $match: base },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            totalPaise: { $sum: '$totalPaise' },
            reimbursablePaise: { $sum: { $ifNull: ['$reimbursablePaise', '$totalPaise'] } },
            cardOnly: { $sum: { $cond: [{ $and: [{ $eq: ['$reimbursablePaise', 0] }, { $gt: ['$totalPaise', 0] }] }, 1, 0] } },
          },
        },
      ]),
    ]);
    const approverIds = [...new Set(claims.map((c) => c.currentApproverId).filter(Boolean).map(String))];
    const approvers = new Map((await User.find({ ...scope, _id: { $in: approverIds } }, { name: 1 }).lean()).map((u) => [String(u._id), u.name]));

    res.json({
      items: claims.map((c) => claimSummary(c, c.currentApproverId ? approvers.get(String(c.currentApproverId)) : undefined)),
      page: q.page,
      pageSize: q.pageSize,
      total,
      byStatus: Object.fromEntries(counts.map((c) => [c._id, { count: c.count, totalPaise: c.totalPaise, reimbursablePaise: c.reimbursablePaise, cardOnly: c.cardOnly }])),
    });
  });

  router.post('/claims', async (req, res) => {
    const input = ClaimInputSchema.parse(req.body);
    const scope = tenant(req);
    const id = await createDraft(scope.orgId, new Types.ObjectId(authOf(req).userId), input);
    res.status(201).json(await claimDetail(scope.orgId, await loadClaim(scope.orgId, id), authOf(req)));
  });

  /** Live policy feedback for the claim form; saves nothing. */
  router.post('/claims/policy-check', async (req, res) => {
    const input = PolicyCheckSchema.parse(req.body);
    const scope = tenant(req);
    const employeeId = new Types.ObjectId(authOf(req).userId);
    const cats = await categoryMap(scope.orgId);
    const complete = input.items.map((i) => {
      const date = i.expenseDate ? expenseDate.safeParse(i.expenseDate) : null;
      return i.categoryId && cats.has(i.categoryId) && date?.success && i.amountPaise
        ? { categoryId: i.categoryId, amountPaise: i.amountPaise, expenseDate: date.data, receiptCount: i.receiptCount }
        : null;
    });
    const indexes = complete.flatMap((c, idx) => (c ? [idx] : []));
    const evaluated = evaluateClaim(
      { projectCode: input.projectCode, items: indexes.map((idx) => complete[idx]!) },
      cats,
      await limitHistory(scope.orgId, employeeId, input.claimId ? new Types.ObjectId(input.claimId) : undefined),
    );
    const items = input.items.map(() => [] as typeof evaluated[number]);
    indexes.forEach((idx, k) => (items[idx] = evaluated[k]));
    res.json({ items });
  });

  router.get('/claims/:id', async (req, res) => {
    const scope = tenant(req);
    const claim = await loadClaim(scope.orgId, idParam(req.params.id));
    if (!(await canViewEmployeeData(req, claim.employeeId))) throw new AppError(404, 'NOT_FOUND', 'Claim not found');
    res.json(await claimDetail(scope.orgId, claim, authOf(req)));
  });

  router.put('/claims/:id', async (req, res) => {
    const input = ClaimInputSchema.parse(req.body);
    const scope = tenant(req);
    const id = idParam(req.params.id);
    await updateDraft(scope.orgId, new Types.ObjectId(authOf(req).userId), id, input);
    res.json(await claimDetail(scope.orgId, await loadClaim(scope.orgId, id), authOf(req)));
  });

  router.delete('/claims/:id', async (req, res) => {
    const scope = tenant(req);
    await deleteDraft(scope.orgId, new Types.ObjectId(authOf(req).userId), idParam(req.params.id));
    res.status(204).end();
  });

  router.post('/claims/:id/submit', async (req, res) => {
    const scope = tenant(req);
    const id = idParam(req.params.id);
    await submitClaim(scope.orgId, new Types.ObjectId(authOf(req).userId), id);
    res.json(await claimDetail(scope.orgId, await loadClaim(scope.orgId, id), authOf(req)));
  });

  router.post('/claims/:id/cancel', async (req, res) => {
    const { comment } = CommentSchema.parse(req.body ?? {});
    const scope = tenant(req);
    const id = idParam(req.params.id);
    await cancelClaim(scope.orgId, new Types.ObjectId(authOf(req).userId), id, comment);
    res.json(await claimDetail(scope.orgId, await loadClaim(scope.orgId, id), authOf(req)));
  });

  return router;
}
