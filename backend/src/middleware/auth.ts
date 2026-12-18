import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { Types } from 'mongoose';
import type { Role } from '../models';
import { verifyAccessToken } from '../modules/auth/tokens';
import { AppError } from './errors';

export interface AuthContext {
  userId: string;
  orgId: string;
  roles: Role[];
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

/** Requires a valid `Authorization: Bearer <access token>` header. */
export function requireAuth(secret: string): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const claims = token ? verifyAccessToken(token, secret) : null;
    if (!claims) return next(new AppError(401, 'UNAUTHORIZED', 'Please sign in again'));
    req.auth = { userId: claims.sub, orgId: claims.orgId, roles: claims.roles };
    next();
  };
}

/** Allows the request if the user has at least one of the roles. */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) return next(new AppError(401, 'UNAUTHORIZED', 'Please sign in again'));
    if (!req.auth.roles.some((r) => roles.includes(r))) {
      return next(new AppError(403, 'FORBIDDEN', 'You do not have permission to do this'));
    }
    next();
  };
}

export const hasRole = (req: Request, ...roles: Role[]) => !!req.auth?.roles.some((r) => roles.includes(r));

/** The authenticated user's context; throws if missing (route forgot requireAuth). */
export function authOf(req: Request): AuthContext {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Please sign in again');
  return req.auth;
}

/**
 * Tenant scope for queries. Every read and write of tenant data goes through this,
 * so one organisation can never see or change another's data.
 */
export function tenant(req: Request): { orgId: Types.ObjectId } {
  return { orgId: new Types.ObjectId(authOf(req).orgId) };
}
