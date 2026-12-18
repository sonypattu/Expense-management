import { loadEnv } from '../config/env';
import { connectDb, disconnectDb } from '../db/connection';
import { ALL_MODELS } from '../models';

/** Creates missing indexes and drops ones no longer declared in the schemas. */
async function main() {
  const env = loadEnv();
  await connectDb({ uri: env.MONGODB_URI, dbName: env.MONGODB_DB, autoIndex: false });
  try {
    for (const model of ALL_MODELS) {
      const dropped = await model.syncIndexes();
      console.log(`${model.collection.collectionName}: indexes in sync${dropped.length ? ` (dropped ${dropped.join(', ')})` : ''}`);
    }
  } finally {
    await disconnectDb();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
