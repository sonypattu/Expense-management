import { Router } from 'express';
import { z } from 'zod';
import { hasRole, requireAuth, requireRole, tenant } from '../../middleware/auth';
import { AppError } from '../../middleware/errors';
import { idParam } from '../../middleware/validate';
import { Category } from '../../models';

/** Policy limits arrive in paise (whole numbers); null clears a rule. */
const paise = z.number().int().min(0).max(100_000_000_00).nullable();

const PolicySchema = z
  .object({
    maxPerItemPaise: paise,
    maxPerDayPaise: paise,
    maxPerMonthPaise: paise,
    receiptRequiredAbovePaise: paise,
    blocked: z.boolean(),
    maxAgeDays: z.number().int().min(1).max(3650).nullable(),
    requiresProject: z.boolean(),
  })
  .partial();

const CategorySchema = z.object({
  name: z.string().trim().min(2, 'Enter a name').max(60),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{2,12}$/, 'Use 2–12 letters, digits, dashes or underscores'),
  icon: z.string().trim().regex(/^[a-z0-9_]{1,40}$/).optional(),
  glCode: z.string().trim().max(20).nullish(),
  active: z.boolean().optional(),
  policy: PolicySchema.optional(),
});

type CategoryLean = { _id: unknown; name: string; code: string; icon?: string | null; glCode?: string | null; active?: boolean | null; policy?: Record<string, unknown> | null };

export const toCategoryDto = (c: CategoryLean) => ({
  id: String(c._id),
  name: c.name,
  code: c.code,
  icon: c.icon ?? 'receipt',
  glCode: c.glCode ?? null,
  active: c.active !== false,
  policy: {
    maxPerItemPaise: c.policy?.maxPerItemPaise ?? null,
    maxPerDayPaise: c.policy?.maxPerDayPaise ?? null,
    maxPerMonthPaise: c.policy?.maxPerMonthPaise ?? null,
    receiptRequiredAbovePaise: c.policy?.receiptRequiredAbovePaise ?? null,
    blocked: !!c.policy?.blocked,
    maxAgeDays: c.policy?.maxAgeDays ?? null,
    requiresProject: !!c.policy?.requiresProject,
  },
});

/** Turns null rule values into $unset so cleared limits disappear rather than becoming 0. */
function policyUpdate(policy: z.infer<typeof PolicySchema>) {
  const $set: Record<string, unknown> = {};
  const $unset: Record<string, 1> = {};
  for (const [k, v] of Object.entries(policy)) {
    if (v === null) $unset[`policy.${k}`] = 1;
    else $set[`policy.${k}`] = v;
  }
  return { $set, $unset };
}

export function categoriesRouter(jwtSecret: string): Router {
  const router = Router();
  router.use('/categories', requireAuth(jwtSecret));

  /** Everyone gets active categories (for the claim form); finance and admins can ask for all. */
  router.get('/categories', async (req, res) => {
    const includeInactive = req.query.all === 'true' && hasRole(req, 'finance', 'admin');
    const filter = { ...tenant(req), ...(includeInactive ? {} : { active: { $ne: false } }) };
    const categories = await Category.find(filter).sort({ name: 1 }).lean();
    res.json({ items: categories.map((c) => toCategoryDto(c as CategoryLean)) });
  });

  router.post('/categories', requireRole('finance', 'admin'), async (req, res) => {
    const input = CategorySchema.parse(req.body);
    try {
      const cat = await Category.create({ ...tenant(req), ...input, glCode: input.glCode ?? undefined, policy: stripNulls(input.policy ?? {}) });
      res.status(201).json(toCategoryDto(cat.toObject() as CategoryLean));
    } catch (err) {
      throw duplicate(err);
    }
  });

  router.patch('/categories/:id', requireRole('finance', 'admin'), async (req, res) => {
    const input = CategorySchema.partial().parse(req.body);
    const { policy, glCode, ...rest } = input;
    const { $set, $unset } = policyUpdate(policy ?? {});
    Object.assign($set, rest);
    if (glCode === null) $unset.glCode = 1;
    else if (glCode !== undefined) $set.glCode = glCode;
    try {
      const cat = await Category.findOneAndUpdate(
        { _id: idParam(req.params.id), ...tenant(req) },
        { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) },
        { new: true, runValidators: true },
      ).lean();
      if (!cat) throw new AppError(404, 'NOT_FOUND', 'Category not found');
      res.json(toCategoryDto(cat as CategoryLean));
    } catch (err) {
      throw duplicate(err);
    }
  });

  return router;
}

const stripNulls = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));

function duplicate(err: unknown) {
  if ((err as { code?: number }).code === 11000) {
    return new AppError(409, 'DUPLICATE_CODE', 'Another category already uses this code', { code: 'Already in use' });
  }
  return err;
}
