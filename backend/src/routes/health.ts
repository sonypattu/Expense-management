import { Router } from 'express';

export type DbCheck = () => Promise<void>;

/**
 * GET /api/v1/health
 * 200 when the API and database are reachable, 503 when the database is down.
 * Used by Render/Railway health checks and by the frontend's status badge.
 */
export function healthRouter(checkDb: DbCheck): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    let db: 'ok' | 'down' = 'ok';
    try {
      await checkDb();
    } catch {
      db = 'down';
    }
    res.status(db === 'ok' ? 200 : 503).json({
      status: db === 'ok' ? 'ok' : 'degraded',
      db,
      time: new Date().toISOString(),
    });
  });

  return router;
}
