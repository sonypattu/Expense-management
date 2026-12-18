import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Role } from '../../models';

export interface AccessClaims {
  sub: string; // user id
  orgId: string;
  roles: Role[];
}

const ISSUER = 'expense-management';
const AUDIENCE = 'expense-management-web';

export function signAccessToken(claims: AccessClaims, secret: string, ttlMinutes: number): string {
  return jwt.sign({ orgId: claims.orgId, roles: claims.roles }, secret, {
    subject: claims.sub,
    expiresIn: ttlMinutes * 60,
    issuer: ISSUER,
    audience: AUDIENCE,
    algorithm: 'HS256',
  });
}

/** Returns the claims, or null if the token is missing, expired, tampered with or malformed. */
export function verifyAccessToken(token: string, secret: string): AccessClaims | null {
  try {
    const payload = jwt.verify(token, secret, { issuer: ISSUER, audience: AUDIENCE, algorithms: ['HS256'] });
    if (typeof payload === 'string' || !payload.sub || typeof payload.orgId !== 'string' || !Array.isArray(payload.roles)) {
      return null;
    }
    return { sub: payload.sub, orgId: payload.orgId, roles: payload.roles as Role[] };
  } catch {
    return null;
  }
}

/** Opaque random token (refresh tokens, invite tokens). 256 bits, URL-safe. */
export const randomToken = () => randomBytes(32).toString('base64url');

/** Tokens are stored only as SHA-256 hashes. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
