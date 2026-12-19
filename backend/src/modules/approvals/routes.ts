import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole, tenant } from '../../middleware/auth';
import { AppError } from '../../middleware/errors';
import { idParam, objectId } from '../../middleware/validate';
import { claimDetail, loadClaim } from '../claims/service';
import { canViewEmployeeData } from '../claims/access';
import { decide, decidedByMe, inbox, type Decision } from './service';
import { Types } from 'mongoose';

const CommentSchema = z.object({ comment: z.string().trim().max(500).optional().default('') });
const BulkSchema = z.object({
  claimIds: z.array(objectId).min(1, 'Choose at least one claim').max(50, 'Approve up to 50 claims at a time'),
  comment: z.string().trim().max(500).optional().default(''),
});

export function approvalsRouter(jwtSecret: string): Router {
  const router = Router();

  router.get('/approvals/inbox', requireAuth(jwtSecret), requireRole('manager', 'finance', 'admin'), async (req, res) => {
    const items = await inbox(tenant(req).orgId, authOf(req));
    res.json({ items, total: items.length });
  });

  router.get('/approvals/history', requireAuth(jwtSecret), requireRole('manager', 'finance', 'admin'), async (req, res) => {
    const items = await decidedByMe(tenant(req).orgId, authOf(req));
    res.json({ items, total: items.length });
  });

  router.post('/approvals/bulk-approve', requireAuth(jwtSecret), requireRole('manager', 'finance'), async (req, res) => {
    const { claimIds, comment } = BulkSchema.parse(req.body);
    const orgId = tenant(req).orgId;
    const results: { id: string; ok: boolean; number?: string; error?: string }[] = [];
    for (const id of [...new Set(claimIds)]) {
      try {
        const c = await decide(orgId, authOf(req), new Types.ObjectId(id), 'approve', comment);
        results.push({ id, ok: true, number: c.number });
      } catch (err) {
        results.push({ id, ok: false, error: err instanceof AppError && err.status < 500 ? err.message : 'Could not approve this claim' });
      }
    }
    res.json({ approved: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results });
  });

  for (const decision of ['approve', 'reject', 'return'] as Decision[]) {
    router.post(`/claims/:id/${decision}`, requireAuth(jwtSecret), async (req, res) => {
      const { comment } = CommentSchema.parse(req.body ?? {});
      const orgId = tenant(req).orgId;
      const id = idParam(req.params.id);
      const claim = await loadClaim(orgId, id);
      // people who can't even see the claim get a 404, not a hint that it exists
      if (!(await canViewEmployeeData(req, claim.employeeId))) throw new AppError(404, 'NOT_FOUND', 'Claim not found');
      await decide(orgId, authOf(req), id, decision, comment);
      res.json(await claimDetail(orgId, await loadClaim(orgId, id), authOf(req)));
    });
  }

  return router;
}
