import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import type { Knex } from 'knex';

// Migrations and seeds are TypeScript in development (run via tsx) and
// compiled JavaScript in the production Docker image.
const ext = __filename.endsWith('.ts') ? 'ts' : 'js';
const migrationsDir = path.join(__dirname, 'src/db/migrations');

/**
 * Records migrations WITHOUT their file extension (e.g. "20261216000001_initial_schema"),
 * so a database migrated from the .ts sources in development and from the compiled .js
 * files in production stays consistent. Knex's default source stores the extension and
 * then reports "migration directory is corrupt" when the other one runs.
 *
 * New migration files: name them YYYYMMDDHHMMSS_description.ts in src/db/migrations.
 */
const migrationSource: Knex.MigrationSource<string> = {
  async getMigrations() {
    return fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(`.${ext}`) && !f.endsWith('.d.ts'))
      .sort();
  },
  getMigrationName(file) {
    return file.replace(/\.(ts|js)$/, '');
  },
  async getMigration(file) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require(path.join(migrationsDir, file));
  },
};

const config: Knex.Config = {
  client: 'pg',
  connection: process.env.DATABASE_URL,
  pool: { min: 0, max: 10 },
  migrations: { migrationSource, tableName: 'knex_migrations' },
  seeds: {
    directory: path.join(__dirname, 'src/db/seeds'),
    loadExtensions: [`.${ext}`],
  },
};

export = config;
