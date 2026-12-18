import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AppError } from './errors';

/** A 24-character hex MongoDB ObjectId. */
export const objectId = z.string().refine((v) => Types.ObjectId.isValid(v) && /^[a-f\d]{24}$/i.test(v), 'Invalid id');

export const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);

export const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters');

/** Parses a route param that must be an ObjectId; 404 rather than 400 so ids can't be probed. */
export function idParam(value: unknown): Types.ObjectId {
  if (typeof value !== 'string' || !objectId.safeParse(value).success) throw new AppError(404, 'NOT_FOUND', 'Not found');
  return new Types.ObjectId(value);
}

/**
 * Removes keys starting with "$" or containing "." from JSON bodies,
 * so request data can never become a MongoDB operator (NoSQL injection).
 */
export const sanitizeBody: RequestHandler = (req, _res, next) => {
  const clean = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(clean);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .filter(([k]) => !k.startsWith('$') && !k.includes('.'))
          .map(([k, val]) => [k, clean(val)]),
      );
    }
    return v;
  };
  if (req.body && typeof req.body === 'object') req.body = clean(req.body);
  next();
};
