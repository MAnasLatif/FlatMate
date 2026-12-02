import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vite-plus';

export default defineConfig(async () => {
  const migrations = await readD1Migrations('./migrations');
  return {
    plugins: [
      cloudflareTest({
        config: true,
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-1234',
            GOOGLE_CLIENT_ID: '',
            GOOGLE_CLIENT_SECRET: '',
            EXPO_ACCESS_TOKEN: '',
          },
        },
      }),
    ],
    test: {
      setupFiles: ['./test/setup.ts'],
      // The first request loads the whole Worker (Better Auth included) into the runtime.
      testTimeout: 30_000,
    },
  };
});
