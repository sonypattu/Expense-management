import type { Knex } from 'knex';

/** System default categories (user_id = NULL), from docs/SPEC.md section 5. Idempotent. */
export const DEFAULT_CATEGORIES: { name: string; type: 'income' | 'expense'; colour: string }[] = [
  { name: 'Food & Dining', type: 'expense', colour: '#E4572E' },
  { name: 'Groceries', type: 'expense', colour: '#F3A712' },
  { name: 'Transport', type: 'expense', colour: '#29335C' },
  { name: 'Rent', type: 'expense', colour: '#A8C686' },
  { name: 'Utilities', type: 'expense', colour: '#669BBC' },
  { name: 'Shopping', type: 'expense', colour: '#B56576' },
  { name: 'Health', type: 'expense', colour: '#2A9D8F' },
  { name: 'Entertainment', type: 'expense', colour: '#9B5DE5' },
  { name: 'Education', type: 'expense', colour: '#00A6FB' },
  { name: 'Travel', type: 'expense', colour: '#F15BB5' },
  { name: 'EMI & Loans', type: 'expense', colour: '#6D6875' },
  { name: 'Other', type: 'expense', colour: '#8D99AE' },
  { name: 'Salary', type: 'income', colour: '#2B9348' },
  { name: 'Business', type: 'income', colour: '#55A630' },
  { name: 'Interest', type: 'income', colour: '#80B918' },
  { name: 'Refund', type: 'income', colour: '#AACC00' },
  { name: 'Other', type: 'income', colour: '#8D99AE' },
];

export async function seed(knex: Knex): Promise<void> {
  for (const c of DEFAULT_CATEGORIES) {
    await knex.raw(
      `INSERT INTO categories (user_id, name, type, colour)
       VALUES (NULL, ?, ?, ?)
       ON CONFLICT (user_id, lower(name), type) DO NOTHING`,
      [c.name, c.type, c.colour],
    );
  }
}
