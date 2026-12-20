import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { authOf, hasRole, requireAuth, requireRole, tenant } from '../../middleware/auth';
import { AppError } from '../../middleware/errors';
import { email, idParam, objectId } from '../../middleware/validate';
import { Department, ROLES, User, type Role } from '../../models';
import type { AuthService } from '../auth/service';
import { assertCardsFree, syncHolder } from '../cards/service';

const roles = z
  .array(z.enum(ROLES))
  .min(1, 'Choose at least one role')
  .transform((r) => Array.from(new Set<Role>(['employee', ...r]))); // everyone can claim expenses

const InviteSchema = z.object({
  email,
  name: z.string().trim().min(2, 'Enter a name').max(100),
  roles,
  departmentId: objectId,
  managerId: objectId.nullish(),
  employeeCode: z.string().trim().max(30).optional(),
});

const UpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    roles,
    departmentId: objectId,
    managerId: objectId.nullable(),
    employeeCode: z.string().trim().max(30).nullable(),
    status: z.enum(['active', 'disabled']),
    cardLast4s: z
      .array(z.string().regex(/^\d{4}$/, 'Use the last 4 digits of each card'))
      .max(5, 'Up to 5 cards per person')
      .transform((c) => [...new Set(c)]),
  })
  .partial();

const ListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  departmentId: objectId.optional(),
  status: z.enum(['invited', 'active', 'disabled']).optional(),
});

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function usersRouter(jwtSecret: string, auth: AuthService): Router {
  const router = Router();
  router.use('/users', requireAuth(jwtSecret));

  /** Admin and finance see everyone; managers see their direct reports and themselves. */
  router.get('/users', requireRole('admin', 'finance', 'manager'), async (req, res) => {
    const q = ListQuery.parse(req.query);
    const filter: Record<string, unknown> = { ...tenant(req) };
    if (!hasRole(req, 'admin', 'finance')) {
      const me = new Types.ObjectId(authOf(req).userId);
      filter.$or = [{ managerId: me }, { _id: me }];
    }
    if (q.departmentId) filter.departmentId = new Types.ObjectId(q.departmentId);
    if (q.status) filter.status = q.status;
    if (q.q) {
      const rx = new RegExp(escapeRegex(q.q), 'i');
      filter.$and = [{ $or: [{ name: rx }, { email: rx }, { employeeCode: rx }] }];
    }
    const users = await User.find(filter).sort({ name: 1 }).limit(500);
    res.json({ items: users.map((u) => u.toJSON()), total: users.length });
  });

  router.get('/users/:id', requireRole('admin', 'finance', 'manager'), async (req, res) => {
    const user = await User.findOne({ _id: idParam(req.params.id), ...tenant(req) });
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
    const isTeam = String(user.managerId) === authOf(req).userId || String(user._id) === authOf(req).userId;
    if (!hasRole(req, 'admin', 'finance') && !isTeam) throw new AppError(404, 'NOT_FOUND', 'User not found');
    res.json(user.toJSON());
  });

  router.post('/users/invite', requireRole('admin'), async (req, res) => {
    const input = InviteSchema.parse(req.body);
    const scope = tenant(req);
    await assertDepartment(scope.orgId, input.departmentId);
    if (input.managerId) await assertManager(scope.orgId, input.managerId);
    if (await User.exists({ email: input.email })) {
      throw new AppError(409, 'EMAIL_TAKEN', 'A user with this email already exists', { email: 'Already registered' });
    }
    const user = await User.create({
      ...scope,
      email: input.email,
      name: input.name,
      roles: input.roles,
      departmentId: input.departmentId,
      managerId: input.managerId ?? undefined,
      employeeCode: input.employeeCode,
      status: 'invited',
    });
    const invite = await auth.issueInvite(user._id);
    res.status(201).json({ user: user.toJSON(), ...invite });
  });

  router.post('/users/:id/reinvite', requireRole('admin'), async (req, res) => {
    const user = await User.findOne({ _id: idParam(req.params.id), ...tenant(req) });
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
    if (user.status !== 'invited') throw new AppError(409, 'NOT_INVITED', 'This user has already joined');
    res.json({ user: user.toJSON(), ...(await auth.issueInvite(user._id)) });
  });

  router.patch('/users/:id', requireRole('admin'), async (req, res) => {
    const input = UpdateSchema.parse(req.body);
    const scope = tenant(req);
    const user = await User.findOne({ _id: idParam(req.params.id), ...scope });
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
    const isSelf = String(user._id) === authOf(req).userId;

    if (input.departmentId) await assertDepartment(scope.orgId, input.departmentId);
    if (input.managerId) {
      if (input.managerId === String(user._id)) throw new AppError(409, 'INVALID_MANAGER', 'A person cannot be their own manager');
      await assertManager(scope.orgId, input.managerId);
      await assertNoManagerCycle(scope.orgId, user._id, new Types.ObjectId(input.managerId));
    }
    if (input.cardLast4s) await assertCardsFree(scope.orgId, user._id, input.cardLast4s);
    if (input.status === 'disabled' && isSelf) throw new AppError(409, 'CANNOT_DISABLE_SELF', 'You cannot disable your own account');
    if (input.status === 'active' && user.status === 'invited') {
      throw new AppError(409, 'NOT_JOINED', 'Invited users become active when they accept their invitation');
    }
    const losingAdmin =
      user.roles.includes('admin') && ((input.roles && !input.roles.includes('admin')) || input.status === 'disabled');
    if (losingAdmin) {
      if (isSelf && input.roles) throw new AppError(409, 'LAST_ADMIN', 'You cannot remove your own admin role');
      const otherAdmins = await User.countDocuments({ ...scope, _id: { $ne: user._id }, roles: 'admin', status: 'active' });
      if (otherAdmins === 0) throw new AppError(409, 'LAST_ADMIN', 'The organisation must keep at least one active admin');
    }
    if (input.roles && !input.roles.includes('manager') && !input.roles.includes('admin') && user.roles.includes('manager')) {
      const reports = await User.countDocuments({ ...scope, managerId: user._id, status: { $ne: 'disabled' } });
      if (reports > 0) {
        throw new AppError(409, 'HAS_REPORTS', `Reassign this person's ${reports} direct report(s) before removing the manager role`);
      }
    }

    if (input.name !== undefined) user.name = input.name;
    if (input.roles) user.roles = input.roles;
    if (input.departmentId) user.departmentId = new Types.ObjectId(input.departmentId);
    if (input.managerId !== undefined) user.managerId = input.managerId ? new Types.ObjectId(input.managerId) : undefined;
    if (input.employeeCode !== undefined) user.employeeCode = input.employeeCode ?? undefined;
    if (input.status) user.status = input.status;
    if (input.cardLast4s) user.cardLast4s = input.cardLast4s;
    await user.save();
    if (input.cardLast4s) await syncHolder(scope.orgId, user._id, input.cardLast4s);
    if (input.status === 'disabled' || input.roles) await auth.revokeAll(user._id); // new roles apply at next sign-in
    res.json(user.toJSON());
  });

  return router;
}

async function assertDepartment(orgId: Types.ObjectId, departmentId: string) {
  if (!(await Department.exists({ _id: departmentId, orgId }))) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request', { departmentId: 'Department not found' });
  }
}

async function assertManager(orgId: Types.ObjectId, managerId: string) {
  const manager = await User.findOne({ _id: managerId, orgId }).lean();
  if (!manager || manager.status === 'disabled' || !manager.roles.some((r) => r === 'manager' || r === 'admin')) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request', { managerId: 'Choose an active user with the manager role' });
  }
}

/** Walks up the proposed manager's chain; if it reaches the user, the change would create a loop. */
async function assertNoManagerCycle(orgId: Types.ObjectId, userId: Types.ObjectId, managerId: Types.ObjectId) {
  let current: Types.ObjectId | undefined = managerId;
  for (let depth = 0; current && depth < 50; depth++) {
    if (current.equals(userId)) {
      throw new AppError(409, 'INVALID_MANAGER', 'This would create a reporting loop (someone would end up managing their own manager)');
    }
    const next: { managerId?: Types.ObjectId | null } | null = await User.findOne({ _id: current, orgId }, { managerId: 1 }).lean();
    current = next?.managerId ?? undefined;
  }
}
