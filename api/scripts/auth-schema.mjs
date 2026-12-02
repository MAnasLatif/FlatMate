// Prints the SQL Better Auth needs, for a D1 migration. Run with:
//   node scripts/auth-schema.mjs > /dev/stdout
import { DatabaseSync } from 'node:sqlite';

import { getMigrations } from 'better-auth/db/migration';

import { authOptions } from '../src/auth/options.ts';

const options = authOptions({
  database: new DatabaseSync(':memory:'),
  secret: 'schema-only-secret-schema-only-secret',
  baseURL: 'http://localhost',
  appScheme: 'flatmate',
  google: { clientId: 'x', clientSecret: 'x' },
  sendCode: async () => {},
});
const { compileMigrations } = await getMigrations(options);
console.log(await compileMigrations());
