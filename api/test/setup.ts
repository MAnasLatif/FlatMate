import { env } from 'cloudflare:workers';
import { applyD1Migrations } from 'cloudflare:test';

// Each test file gets its own storage; apply the schema before it runs.
type Migrations = Parameters<typeof applyD1Migrations>[1];
await applyD1Migrations(
  env.DB,
  (env as unknown as { TEST_MIGRATIONS: Migrations }).TEST_MIGRATIONS,
);
