import { z } from 'zod';
import { objectId } from '../../middleware/validate';

/** Calendar date from the form, "YYYY-MM-DD", stored as noon India time so it never shifts a day. */
export const expenseDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .transform((s) => new Date(`${s}T12:00:00+05:30`))
  .refine((d) => !Number.isNaN(d.getTime()), 'Enter a valid date');

const MAX_AMOUNT_PAISE = 1_00_00_000_00; // ₹1 crore per bill

export const ItemSchema = z.object({
  _id: objectId.optional(),
  categoryId: objectId,
  merchant: z.string().trim().min(1, 'Enter the merchant').max(100),
  description: z.string().trim().max(300).optional().default(''),
  expenseDate,
  amountPaise: z.number().int('Amount must be in whole paise').min(1, 'Enter an amount').max(MAX_AMOUNT_PAISE, 'Amount is too large'),
  taxPaise: z.number().int().min(0).max(MAX_AMOUNT_PAISE).nullish(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid 15-character GSTIN')
    .or(z.literal(''))
    .nullish(),
  paymentMode: z.enum(['personal', 'corporate_card']).default('personal'),
  receiptIds: z.array(objectId).max(5, 'Up to 5 receipts per bill').default([]),
  justification: z.string().trim().max(500).optional().default(''),
});

export const ClaimInputSchema = z.object({
  title: z.string().trim().min(2, 'Give the claim a short title').max(100),
  purpose: z.string().trim().max(500).optional().default(''),
  projectCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{2,20}$/, 'Use 2–20 letters, digits or dashes')
    .or(z.literal(''))
    .optional()
    .default(''),
  items: z.array(ItemSchema).max(30, 'Up to 30 bills per claim').default([]),
});
export type ClaimInput = z.infer<typeof ClaimInputSchema>;

/**
 * Live policy check while the form is being filled in: everything optional,
 * incomplete bills are simply skipped.
 */
export const PolicyCheckSchema = z.object({
  claimId: objectId.optional(),
  projectCode: z.string().trim().max(20).optional().default(''),
  items: z
    .array(
      z.object({
        categoryId: objectId.optional().nullable(),
        expenseDate: z.string().optional().nullable(),
        amountPaise: z.number().int().min(0).max(MAX_AMOUNT_PAISE).optional().nullable(),
        receiptCount: z.number().int().min(0).max(5).optional().default(0),
      }),
    )
    .max(30)
    .default([]),
});

export const ListQuerySchema = z.object({
  status: z
    .enum(['DRAFT', 'SUBMITTED', 'MANAGER_APPROVED', 'FINANCE_APPROVED', 'REIMBURSED', 'RETURNED', 'REJECTED', 'CANCELLED', 'OPEN'])
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const CommentSchema = z.object({ comment: z.string().trim().max(500).optional().default('') });
