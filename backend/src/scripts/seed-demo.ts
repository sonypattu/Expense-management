import { loadEnv } from '../config/env';
import { connectDb, disconnectDb } from '../db/connection';
import { DEFAULT_DEMO_PASSWORD, seedDemo } from '../db/seed-demo';

/**
 * Usage:
 *   npm run seed           create the demo company if it does not exist
 *   npm run seed:reset     delete and recreate the demo company (only the demo company)
 * Optional env: DEMO_PASSWORD (default Demo@12345)
 */
async function main() {
  const env = loadEnv();
  const reset = process.argv.includes('--reset');
  const password = process.env.DEMO_PASSWORD || DEFAULT_DEMO_PASSWORD;

  await connectDb({ uri: env.MONGODB_URI, dbName: env.MONGODB_DB });
  try {
    const result = await seedDemo({ reset, password, log: (m) => console.log(m) });
    if (result.created) {
      console.log('\nDemo logins (password for all: ' + (process.env.DEMO_PASSWORD ? '<DEMO_PASSWORD>' : password) + '):');
      for (const l of result.logins) console.log(`  ${l.email.padEnd(28)} ${l.roles.join(', ')}`);
    }
  } finally {
    await disconnectDb();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
