import express, { type Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import pinoHttp from 'pino-http';
import pino from 'pino';
import { healthRouter, type DbCheck } from './routes/health';
import { errorHandler, notFound } from './middleware/errors';
import { sanitizeBody } from './middleware/validate';
import { AuthService, type AuthConfig } from './modules/auth/service';
import { authRouter } from './modules/auth/routes';
import { usersRouter } from './modules/users/routes';
import { departmentsRouter } from './modules/departments/routes';
import { categoriesRouter } from './modules/categories/routes';
import { receiptsRouter } from './modules/receipts/routes';
import { claimsRouter } from './modules/claims/routes';
import { approvalsRouter } from './modules/approvals/routes';
import { notificationsRouter } from './modules/notifications/routes';
import { reimbursementsRouter } from './modules/reimbursements/routes';
import { budgetsRouter } from './modules/budgets/routes';
import { reportsRouter } from './modules/reports/routes';
import { cardsRouter } from './modules/cards/routes';
import { serveWeb, WEB_CSP } from './web';

export interface AppDeps {
  checkDb: DbCheck;
  corsOrigins: string[];
  logLevel?: string;
  /** Omit to build an app with only the health endpoint (unit tests). */
  auth?: AuthConfig & { cookieSecure: boolean; rateLimitPerMin: number };
  /** Folder with the built web app to serve on the same origin (production single-service deploy). */
  webDir?: string;
}

export function createApp({ checkDb, corsOrigins, logLevel = 'info', auth, webDir }: AppDeps): Express {
  const app = express();
  const logger = pino({
    level: logLevel,
    redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
  });

  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render/Railway terminate TLS at a proxy
  app.use(helmet({ contentSecurityPolicy: WEB_CSP }));
  app.use(compression());
  app.use(cors({ origin: corsOrigins, credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(sanitizeBody);
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/v1/health' } }));

  const api = express.Router();
  api.use(healthRouter(checkDb));
  if (auth) {
    const service = new AuthService(auth);
    api.use(authRouter({ service, jwtSecret: auth.jwtSecret, cookieSecure: auth.cookieSecure, rateLimitPerMin: auth.rateLimitPerMin }));
    api.use(usersRouter(auth.jwtSecret, service));
    api.use(departmentsRouter(auth.jwtSecret));
    api.use(categoriesRouter(auth.jwtSecret));
    api.use(receiptsRouter(auth.jwtSecret));
    api.use(claimsRouter(auth.jwtSecret));
    api.use(approvalsRouter(auth.jwtSecret));
    api.use(notificationsRouter(auth.jwtSecret));
    api.use(reimbursementsRouter(auth.jwtSecret));
    api.use(budgetsRouter(auth.jwtSecret));
    api.use(reportsRouter(auth.jwtSecret));
    api.use(cardsRouter(auth.jwtSecret));
  }
  app.use('/api/v1', api);
  if (webDir) serveWeb(app, webDir);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
