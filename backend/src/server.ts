import { loadEnv } from './config/env';
import { connectDb, disconnectDb, pingDb } from './db/connection';
import { createApp } from './app';
import './models'; // register schemas so indexes are built on connect
import { backfillCurrentLevel } from './modules/approvals/service';
import { backfillClaimTotals } from './modules/claims/service';
import { ensureDemo, startDailyDemoReset } from './db/demo-schedule';

async function main() {
  const env = loadEnv();
  await connectDb({ uri: env.MONGODB_URI, dbName: env.MONGODB_DB });
  console.log('Connected to MongoDB');
  await backfillCurrentLevel();
  await backfillClaimTotals();
  if (env.DEMO_DAILY_RESET) await startDailyDemoReset(env.DEMO_RESET_HOUR_IST, console.log);
  else if (env.SEED_DEMO_ON_START) await ensureDemo(console.log);

  const app = createApp({
    checkDb: pingDb,
    corsOrigins: env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean),
    logLevel: env.LOG_LEVEL,
    auth: {
      jwtSecret: env.JWT_SECRET,
      accessTtlMin: env.ACCESS_TOKEN_TTL_MIN,
      refreshDays: env.REFRESH_TOKEN_DAYS,
      inviteTtlDays: env.INVITE_TTL_DAYS,
      appUrl: env.APP_URL,
      demoLoginEnabled: env.DEMO_LOGIN_ENABLED,
      cookieSecure: env.COOKIE_SECURE,
      rateLimitPerMin: env.AUTH_RATE_LIMIT_PER_MIN,
    },
    webDir: env.WEB_DIR,
  });
  if (env.NODE_ENV !== 'production' && !process.env.JWT_SECRET) {
    console.warn('JWT_SECRET is not set; using an insecure development secret. Set it before deploying.');
  }

  const server = app.listen(env.PORT, () => {
    console.log(`API listening on port ${env.PORT}${env.WEB_DIR ? ' (also serving the web app)' : ''}; public URL ${env.APP_URL}`);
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
