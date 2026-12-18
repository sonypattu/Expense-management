import 'dotenv/config';
import { z } from 'zod';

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
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}
