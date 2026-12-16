import express, { type Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import pinoHttp from 'pino-http';
import pino from 'pino';
import { healthRouter, type DbCheck } from './routes/health';
import { errorHandler, notFound } from './middleware/errors';

export interface AppDeps {
  checkDb: DbCheck;
  corsOrigins: string[];
  logLevel?: string;
}

export function createApp({ checkDb, corsOrigins, logLevel = 'info' }: AppDeps): Express {
  const app = express();
  const logger = pino({ level: logLevel });

  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render/Railway terminate TLS at a proxy
  app.use(helmet());
  app.use(cors({ origin: corsOrigins, credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/v1/health' } }));

  const api = express.Router();
  api.use(healthRouter(checkDb));
  // M2 adds: /auth, /me, /categories, /transactions
  app.use('/api/v1', api);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
