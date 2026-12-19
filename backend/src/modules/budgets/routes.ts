import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { authOf, requireAuth, requireRole, tenant } from '../../middleware/auth';
import { AppError } from '../../middleware/errors';
import { objectId } from '../../middleware/validate';
import { Budget, Department } from '../../models';
import { MONTH_RE, istMonthKey, monthRange } from '../../lib/period';
import { budgetSummary, checkBudgetAlerts, visibleDepartmentIds } from './service';

const month = z.string().regex(MONTH_RE, 'Use the format YYYY-MM');

const SetSchema = z.object({
  departmentId: objectId,
  month,
  amountPaise: z.number().int().min(0).max(100_000_000_00).nullable(),
});
const CopySchema = z.object({ from: month, to: month });

export function budgetsRouter(jwtSecret: string): Router {
  const router = Router();
  router.use('/budgets', requireAuth(jwtSecret), requireRole('finance', 'admin', 'manager'));

  router.get('/budgets/summary', async (req, res) => {
    const m = month.optional().parse(req.query.month) ?? istMonthKey();
    const { userId, roles } = authOf(req);
    const orgId = tenant(req).orgId;
    const summary = await budgetSummary(orgId, m, await visibleDepartmentIds(orgId, userId, roles));
    res.json({ ...summary, canEdit: roles.includes('finance') });
  });

  /** Set (or clear, with null) one department's budget for a month. */
  router.put('/budgets', requireRole('finance'), async (req, res) => {
    const input = SetSchema.parse(req.body);
    const orgId = tenant(req).orgId;
    const departmentId = new Types.ObjectId(input.departmentId);
    if (!(await Department.exists({ _id: departmentId, orgId }))) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request', { departmentId: 'Department not found' });
    }
    const { start } = monthRange(input.month);
    const key = { orgId, departmentId, categoryId: null, 'period.type': 'month' as const, 'period.start': start };
    if (input.amountPaise === null) {
      await Budget.deleteOne(key);
    } else {
      // a new amount restarts the 80% / 100% alerts for that month
      await Budget.updateOne(
        key,
        { $set: { amountPaise: input.amountPaise }, $unset: { alerts: 1 }, $setOnInsert: { period: { type: 'month', start } } },
        { upsert: true },
      );
      await checkBudgetAlerts(orgId, departmentId, input.month);
    }
    res.json(await budgetSummary(orgId, input.month));
  });

  /** Copy every department's budget from one month to another (existing budgets are kept). */
  router.post('/budgets/copy', requireRole('finance'), async (req, res) => {
    const { from, to } = CopySchema.parse(req.body);
    if (from === to) throw new AppError(400, 'VALIDATION_ERROR', 'Choose two different months');
    const orgId = tenant(req).orgId;
    const source = await Budget.find({ orgId, categoryId: null, 'period.type': 'month', 'period.start': monthRange(from).start }).lean();
    const start = monthRange(to).start;
    let copied = 0;
    for (const b of source) {
      const r = await Budget.updateOne(
        { orgId, departmentId: b.departmentId, categoryId: null, 'period.type': 'month', 'period.start': start },
        { $setOnInsert: { amountPaise: b.amountPaise, period: { type: 'month', start } } },
        { upsert: true },
      );
      copied += r.upsertedCount;
    }
    res.json({ copied, ...(await budgetSummary(orgId, to)) });
  });

  return router;
}
