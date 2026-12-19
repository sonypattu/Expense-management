import { Router, type Request } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole, tenant } from '../../middleware/auth';
import { AppError } from '../../middleware/errors';
import { objectId } from '../../middleware/validate';
import { Types } from 'mongoose';
import { paiseToDecimal, toCsv } from '../../lib/csv';
import { reportScope, spendBy, summary, type ReportFilter } from './service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD');
const FilterSchema = z
  .object({ from: day, to: day, departmentId: objectId.optional() })
  .refine((f) => f.from <= f.to, { message: '"from" must be on or before "to"', path: ['from'] })
  .refine((f) => (Date.parse(f.to) - Date.parse(f.from)) / 86_400_000 <= 3 * 366, { message: 'Choose a range of up to 3 years', path: ['to'] });
const SpendSchema = z.object({
  groupBy: z.enum(['month', 'category', 'department', 'employee', 'merchant']).default('month'),
  scope: z.enum(['approved', 'all']).default('approved'),
});

async function filterFrom(req: Request): Promise<ReportFilter> {
  const q = FilterSchema.parse(req.query);
  const orgId = tenant(req).orgId;
  const { userId, roles } = authOf(req);
  return {
    orgId,
    from: q.from,
    to: q.to,
    employeeIds: await reportScope(orgId, userId, roles),
    departmentId: q.departmentId ? new Types.ObjectId(q.departmentId) : undefined,
  };
}

export function reportsRouter(jwtSecret: string): Router {
  const router = Router();
  router.use('/reports', requireAuth(jwtSecret), requireRole('finance', 'admin', 'manager'));

  router.get('/reports/summary', async (req, res) => {
    res.json(await summary(await filterFrom(req)));
  });

  router.get('/reports/spend', async (req, res) => {
    const { groupBy, scope } = SpendSchema.parse(req.query);
    res.json({ groupBy, scope, rows: await spendBy(await filterFrom(req), groupBy, scope) });
  });

  /** All groupings in one spreadsheet-friendly file. */
  router.get('/reports/spend.csv', async (req, res) => {
    const f = await filterFrom(req);
    const { scope } = SpendSchema.parse(req.query);
    if (!['approved', 'all'].includes(scope)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid scope');
    const rows: (string | number)[][] = [];
    for (const g of ['month', 'category', 'department', 'employee', 'merchant'] as const) {
      for (const r of await spendBy(f, g, scope)) rows.push([g, r.label, paiseToDecimal(r.totalPaise), r.billCount, r.claimCount]);
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="spend-${f.from}-to-${f.to}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(toCsv(['Grouped by', 'Name', 'Amount (INR)', 'Bills', 'Claims'], rows));
  });

  return router;
}
