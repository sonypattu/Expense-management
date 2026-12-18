import { loadEnv } from './config/env';
import { connectDb, disconnectDb, pingDb } from './db/connection';
import { createApp } from './app';
import './models'; // register schemas so indexes are built on connect

async function main() {
  const env = loadEnv();
  await connectDb({ uri: env.MONGODB_URI, dbName: env.MONGODB_DB });
  console.log('Connected to MongoDB');

  const app = createApp({
    checkDb: pingDb,
    corsOrigins: env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean),
    logLevel: env.LOG_LEVEL,
  });

  const server = app.listen(env.PORT, () => {
    console.log(`API listening on port ${env.PORT}`);
  });

  const shutdown = (signal: string) => {
    console.log(`${signal} received, shutting down`);
    server.close(() => {
      disconnectDb().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
