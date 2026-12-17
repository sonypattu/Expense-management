import { loadEnv } from './config/env';
import { createDb } from './db/knex';
import { createApp } from './app';

const env = loadEnv();
const db = createDb(env.DATABASE_URL);

const app = createApp({
  checkDb: async () => {
    await db.raw('select 1');
  },
  corsOrigins: env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean),
  logLevel: env.LOG_LEVEL,
});

const server = app.listen(env.PORT, () => {
  console.log(`API listening on port ${env.PORT}`);
});

function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  server.close(() => {
    db.destroy().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
