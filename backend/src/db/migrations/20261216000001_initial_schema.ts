import type { Knex } from 'knex';

/**
 * v1 schema from docs/SPEC.md section 5.
 * Money is stored as integer paise (BIGINT) to avoid floating-point errors.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw('CREATE EXTENSION IF NOT EXISTS citext');
  await knex.raw('CREATE EXTENSION IF NOT EXISTS pgcrypto'); // gen_random_uuid()

  await knex.schema.createTable('users', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.specificType('email', 'citext').notNullable().unique();
    t.text('password_hash').notNullable();
    t.text('name').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('categories', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('user_id').nullable().references('id').inTable('users').onDelete('CASCADE'); // NULL = system default
    t.text('name').notNullable();
    t.text('type').notNullable();
    t.text('colour');
    t.boolean('archived').notNullable().defaultTo(false);
    t.check("type IN ('income','expense')", [], 'categories_type_check');
    t.index(['user_id']);
  });
  // UNIQUE (user_id, name, type) that also treats NULL user_id (system defaults) as equal
  await knex.raw(
    'CREATE UNIQUE INDEX categories_user_name_type_uq ON categories (user_id, lower(name), type) NULLS NOT DISTINCT',
  );

  await knex.schema.createTable('imports', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.text('filename');
    t.integer('row_count');
    t.integer('imported_count');
    t.integer('skipped_count');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('transactions', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.uuid('category_id').notNullable().references('id').inTable('categories').onDelete('RESTRICT');
    t.text('type').notNullable();
    t.bigInteger('amount_paise').notNullable();
    t.date('txn_date').notNullable();
    t.text('note');
    t.text('source').notNullable().defaultTo('manual');
    t.uuid('import_id').nullable().references('id').inTable('imports').onDelete('SET NULL');
    t.text('dedupe_hash');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.check("type IN ('income','expense')", [], 'transactions_type_check');
    t.check("source IN ('manual','csv')", [], 'transactions_source_check');
    t.check('amount_paise > 0', [], 'transactions_amount_positive');
    t.index(['user_id', 'txn_date']);
    t.index(['user_id', 'category_id']);
    t.index(['user_id', 'dedupe_hash']);
  });

  await knex.schema.createTable('budgets', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.uuid('category_id').notNullable().references('id').inTable('categories').onDelete('CASCADE');
    t.date('month').notNullable(); // first day of the month
    t.bigInteger('amount_paise').notNullable();
    t.check('amount_paise >= 0', [], 'budgets_amount_non_negative');
    t.check("month = date_trunc('month', month)::date", [], 'budgets_month_first_day');
    t.unique(['user_id', 'category_id', 'month']);
  });

  await knex.schema.createTable('refresh_tokens', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.text('token_hash').notNullable().unique();
    t.timestamp('expires_at', { useTz: true }).notNullable();
    t.boolean('revoked').notNullable().defaultTo(false);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['user_id']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('refresh_tokens');
  await knex.schema.dropTableIfExists('budgets');
  await knex.schema.dropTableIfExists('transactions');
  await knex.schema.dropTableIfExists('imports');
  await knex.schema.dropTableIfExists('categories');
  await knex.schema.dropTableIfExists('users');
}
