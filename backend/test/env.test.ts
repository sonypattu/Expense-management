import { loadEnv } from '../src/config/env';
import { redact } from '../src/db/connection';

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv({ MONGODB_URI: 'mongodb://localhost:27017/expense' });
    expect(env.PORT).toBe(3000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.MONGODB_DB).toBe('expense');
  });

  it('accepts Atlas SRV connection strings', () => {
    expect(() => loadEnv({ MONGODB_URI: 'mongodb+srv://u:p@cluster0.abc.mongodb.net/expense' })).not.toThrow();
  });

  it('fails fast when MONGODB_URI is missing', () => {
    expect(() => loadEnv({})).toThrow(/MONGODB_URI/);
  });

  it('rejects non-MongoDB URLs', () => {
    expect(() => loadEnv({ MONGODB_URI: 'postgres://x' })).toThrow(/mongodb/);
  });

  it('catches the unreplaced Atlas password placeholder', () => {
    expect(() => loadEnv({ MONGODB_URI: 'mongodb+srv://expense_app:<db_password>@c.mongodb.net/' })).toThrow(/placeholder/);
  });
});

describe('redact', () => {
  it('hides credentials in connection strings', () => {
    expect(redact('mongodb+srv://expense_app:s3cret@cluster0.abc.mongodb.net/expense')).toBe(
      'mongodb+srv://***:***@cluster0.abc.mongodb.net/expense',
    );
    expect(redact('mongodb://localhost:27017/expense')).toBe('mongodb://localhost:27017/expense');
  });
});
