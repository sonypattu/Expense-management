import 'dotenv/config';
import { z } from 'zod';

const bool = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? fallback : v === 'true' || v === '1'));

const DEV_JWT_SECRET = 'dev-only-insecure-jwt-secret-change-me-0123456789';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  // MongoDB Atlas: mongodb+srv://user:password@cluster0.xxxxx.mongodb.net/expense
  // Local MongoDB:  mongodb://localhost:27017/expense
  MONGODB_URI: z
    .string()
    .min(1, 'MONGODB_URI is required (see backend/.env.example)')
    .refine((v) => v.startsWith('mongodb://') || v.startsWith('mongodb+srv://'), {
      message: 'MONGODB_URI must start with mongodb:// or mongodb+srv://',
    })
    .refine((v) => !v.includes('<db_password>') && !v.includes('<password>'), {
      message: 'MONGODB_URI still contains the <db_password> placeholder; put your Atlas database user password there',
    }),
  // Database name; used when the URI does not name one.
  MONGODB_DB: z.string().min(1).default('expense'),
  // Comma-separated list of allowed browser origins, e.g. http://localhost:4200
  CORS_ORIGINS: z.string().default('http://localhost:4200'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  // ---- auth ----
  // Secret for signing access tokens. Required in production (generate 32+ random characters).
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters').optional(),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().min(1).max(60).default(15),
  REFRESH_TOKEN_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  INVITE_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  // Public URL of the web app, used to build invite links.
  APP_URL: z.string().url().default('http://localhost:4200'),
  // Shows one-click demo logins on the sign-in page (default: on outside production).
  DEMO_LOGIN_ENABLED: z.enum(['true', 'false', '1', '0']).optional(),
  AUTH_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(10),

  // ---- deployment ----
  // Folder with the built web app; when set, the API also serves the app on the same origin.
  WEB_DIR: z.string().min(1).optional(),
  // Create the demo company on start-up if it does not exist (idempotent).
  SEED_DEMO_ON_START: z.enum(['true', 'false', '1', '0']).optional(),
  // Public demo: recreate the demo company every day at DEMO_RESET_HOUR_IST (and on start-up if it is older than a day).
  DEMO_DAILY_RESET: z.enum(['true', 'false', '1', '0']).optional(),
  DEMO_RESET_HOUR_IST: z.coerce.number().int().min(0).max(23).default(3),
  // Set by Render: the service's public https URL.
  RENDER_EXTERNAL_URL: z.string().url().optional(),
});

export type Env = Omit<z.infer<typeof EnvSchema>, 'JWT_SECRET' | 'DEMO_LOGIN_ENABLED' | 'SEED_DEMO_ON_START' | 'DEMO_DAILY_RESET'> & {
  JWT_SECRET: string;
  DEMO_LOGIN_ENABLED: boolean;
  SEED_DEMO_ON_START: boolean;
  DEMO_DAILY_RESET: boolean;
  COOKIE_SECURE: boolean;
};

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const env = parsed.data;
  const production = env.NODE_ENV === 'production';
  if (production && !env.JWT_SECRET) {
    throw new Error('Invalid environment configuration: JWT_SECRET is required in production');
  }
  // On Render the public URL is known without configuration; an explicit APP_URL wins.
  const appUrl = source.APP_URL ? env.APP_URL : (env.RENDER_EXTERNAL_URL ?? env.APP_URL);
  // The app's own origin is always allowed (same-origin deploys need no CORS setting).
  const origins = new Set([...env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean), new URL(appUrl).origin]);
  return {
    ...env,
    APP_URL: appUrl,
    CORS_ORIGINS: [...origins].join(','),
    JWT_SECRET: env.JWT_SECRET ?? DEV_JWT_SECRET,
    DEMO_LOGIN_ENABLED: bool(!production).parse(env.DEMO_LOGIN_ENABLED),
    SEED_DEMO_ON_START: bool(false).parse(env.SEED_DEMO_ON_START),
    DEMO_DAILY_RESET: bool(false).parse(env.DEMO_DAILY_RESET),
    COOKIE_SECURE: production,
  };
}
