import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { authOf, requireAuth } from '../../middleware/auth';
import { email, password } from '../../middleware/validate';
import type { AuthService, Session } from './service';

export const REFRESH_COOKIE = 'em_refresh';
const COOKIE_PATH = '/api/v1/auth';

export interface AuthRouteOptions {
  service: AuthService;
  jwtSecret: string;
  cookieSecure: boolean;
  rateLimitPerMin: number;
}

const SignupSchema = z.object({
  companyName: z.string().trim().min(2, 'Enter your company name').max(100),
  name: z.string().trim().min(2, 'Enter your name').max(100),
  email,
  password,
});
const LoginSchema = z.object({ email, password: z.string().min(1, 'Enter your password').max(128) });
const AcceptInviteSchema = z.object({
  token: z.string().min(20).max(100),
  password,
  name: z.string().trim().min(2).max(100).optional(),
});

export function authRouter({ service, jwtSecret, cookieSecure, rateLimitPerMin }: AuthRouteOptions): Router {
  const router = Router();
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: rateLimitPerMin,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) =>
      res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many attempts. Please wait a minute and try again.' } }),
  });

  const sendSession = (res: Response, session: Session, status = 200) => {
    res.cookie(REFRESH_COOKIE, session.refreshToken, {
      httpOnly: true,
      secure: cookieSecure,
      sameSite: 'strict',
      path: COOKIE_PATH,
      expires: session.refreshExpiresAt,
    });
    res.status(status).json({ accessToken: session.accessToken, expiresIn: session.expiresIn, user: session.user });
  };
  const clearCookie = (res: Response) => res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH, httpOnly: true, secure: cookieSecure, sameSite: 'strict' });

  router.post('/auth/signup-org', limiter, async (req, res) => {
    sendSession(res, await service.signupOrg(SignupSchema.parse(req.body)), 201);
  });

  router.post('/auth/login', limiter, async (req, res) => {
    const { email: e, password: p } = LoginSchema.parse(req.body);
    sendSession(res, await service.login(e, p, req.get('user-agent')));
  });

  router.post('/auth/refresh', async (req, res) => {
    try {
      sendSession(res, await service.refresh(req.cookies?.[REFRESH_COOKIE], req.get('user-agent')));
    } catch (err) {
      clearCookie(res);
      throw err;
    }
  });

  router.post('/auth/logout', async (req, res) => {
    await service.logout(req.cookies?.[REFRESH_COOKIE]);
    clearCookie(res);
    res.status(204).end();
  });

  router.get('/auth/invite/:token', limiter, async (req, res) => {
    res.json(await service.invitePreview(String(req.params.token)));
  });

  router.post('/auth/accept-invite', limiter, async (req, res) => {
    const { token, password: p, name } = AcceptInviteSchema.parse(req.body);
    sendSession(res, await service.acceptInvite(token, p, name), 200);
  });

  router.get('/auth/demo-accounts', async (_req, res) => {
    res.json(await service.demoAccounts());
  });

  router.get('/me', requireAuth(jwtSecret), async (req, res) => {
    res.json(await service.me(authOf(req).userId));
  });

  return router;
}
