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
});

export type Env = Omit<z.infer<typeof EnvSchema>, 'JWT_SECRET' | 'DEMO_LOGIN_ENABLED'> & {
  JWT_SECRET: string;
  DEMO_LOGIN_ENABLED: boolean;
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
  return {
    ...env,
    JWT_SECRET: env.JWT_SECRET ?? DEV_JWT_SECRET,
    DEMO_LOGIN_ENABLED: bool(!production).parse(env.DEMO_LOGIN_ENABLED),
    COOKIE_SECURE: production,
  };
}
