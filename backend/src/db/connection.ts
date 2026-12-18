import mongoose from 'mongoose';

export interface ConnectOptions {
  uri: string;
  dbName: string;
  /** Build indexes declared on schemas at startup (fine at this scale; disable for very large collections). */
  autoIndex?: boolean;
}

/** Connects Mongoose and fails fast with an actionable message. */
export async function connectDb({ uri, dbName, autoIndex = true }: ConnectOptions): Promise<typeof mongoose> {
  mongoose.set('strictQuery', true);
  try {
    return await mongoose.connect(uri, {
      dbName,
      autoIndex,
      serverSelectionTimeoutMS: 10_000,
      maxPoolSize: 10,
    });
  } catch (err) {
    throw new Error(
      `Could not connect to MongoDB (${redact(uri)}). ` +
        'Check MONGODB_URI, the database user password, and that your IP address is allowed under ' +
        `Atlas → Network Access. Cause: ${(err as Error).message}`,
      { cause: err },
    );
  }
}

/** Throws if the database is not reachable. Used by the health check. */
export async function pingDb(): Promise<void> {
  const db = mongoose.connection.db;
  if (mongoose.connection.readyState !== 1 || !db) throw new Error('MongoDB not connected');
  await db.admin().ping();
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
}

/** Hides credentials in a connection string so it can be logged. */
export function redact(uri: string): string {
  return uri.replace(/\/\/([^@/]+)@/, '//***:***@');
}
