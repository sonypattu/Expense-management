import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole, tenant } from '../../middleware/auth';
import { AppError } from '../../middleware/errors';
import { idParam, objectId } from '../../middleware/validate';
import { Department, User } from '../../models';

const DepartmentSchema = z.object({
  name: z.string().trim().min(2, 'Enter a name').max(80),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{2,10}$/, 'Use 2–10 letters, digits or dashes'),
  costCentre: z.string().trim().max(30).nullish(),
  headUserId: objectId.nullish(),
});

export function departmentsRouter(jwtSecret: string): Router {
  const router = Router();
  router.use('/departments', requireAuth(jwtSecret));

  /** Everyone can list departments (needed for claim forms); counts of active and invited people included. */
  router.get('/departments', async (req, res) => {
    const scope = tenant(req);
    const [departments, counts] = await Promise.all([
      Department.find(scope).sort({ name: 1 }).lean(),
      User.aggregate<{ _id: Types.ObjectId; count: number }>([
        { $match: { ...scope, status: { $ne: 'disabled' } } },
        { $group: { _id: '$departmentId', count: { $sum: 1 } } },
      ]),
    ]);
    const byDept = new Map(counts.map((c) => [String(c._id), c.count]));
    res.json({
      items: departments.map((d) => ({
        id: String(d._id),
        name: d.name,
        code: d.code,
        costCentre: d.costCentre ?? null,
        headUserId: d.headUserId ? String(d.headUserId) : null,
        userCount: byDept.get(String(d._id)) ?? 0,
      })),
    });
  });

  router.post('/departments', requireRole('admin'), async (req, res) => {
    const input = DepartmentSchema.parse(req.body);
    const scope = tenant(req);
    if (input.headUserId) await assertMember(scope.orgId, input.headUserId);
    try {
      const dept = await Department.create({ ...scope, ...input, headUserId: input.headUserId ?? undefined });
      res.status(201).json({ id: String(dept._id), name: dept.name, code: dept.code, costCentre: dept.costCentre ?? null, headUserId: dept.headUserId ? String(dept.headUserId) : null, userCount: 0 });
    } catch (err) {
      throw duplicateCode(err);
    }
  });

  router.patch('/departments/:id', requireRole('admin'), async (req, res) => {
    const input = DepartmentSchema.partial().parse(req.body);
    const scope = tenant(req);
    if (input.headUserId) await assertMember(scope.orgId, input.headUserId);
    const update: Record<string, unknown> = { ...input };
    if (input.headUserId === null) update.headUserId = undefined;
    try {
      const dept = await Department.findOneAndUpdate({ _id: idParam(req.params.id), ...scope }, update, { new: true, runValidators: true }).lean();
      if (!dept) throw new AppError(404, 'NOT_FOUND', 'Department not found');
      res.json({ id: String(dept._id), name: dept.name, code: dept.code, costCentre: dept.costCentre ?? null, headUserId: dept.headUserId ? String(dept.headUserId) : null });
    } catch (err) {
      throw duplicateCode(err);
    }
  });

  router.delete('/departments/:id', requireRole('admin'), async (req, res) => {
    const scope = tenant(req);
    const id = idParam(req.params.id);
    const members = await User.countDocuments({ ...scope, departmentId: id });
    if (members > 0) throw new AppError(409, 'DEPARTMENT_IN_USE', `Move the ${members} people in this department first`);
    const result = await Department.deleteOne({ _id: id, ...scope });
    if (result.deletedCount === 0) throw new AppError(404, 'NOT_FOUND', 'Department not found');
    res.status(204).end();
  });

  return router;
}

async function assertMember(orgId: Types.ObjectId, userId: string) {
  if (!(await User.exists({ _id: userId, orgId, status: { $ne: 'disabled' } }))) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request', { headUserId: 'User not found' });
  }
}

function duplicateCode(err: unknown) {
  if ((err as { code?: number }).code === 11000) {
    return new AppError(409, 'DUPLICATE_CODE', 'Another department already uses this code', { code: 'Already in use' });
  }
  return err;
}
