import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vite-plus';

/** Accepts every push except to a token marked as gone, like Expo does for an uninstalled app. */
async function fakeExpo(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname !== 'exp.host') return new Response('blocked in tests', { status: 502 });
  if (url.pathname.endsWith('/push/send')) {
    const messages = (await request.json()) as { to: string }[];
    return Response.json({
      data: messages.map((m, i) =>
        m.to.includes('Gone')
          ? { status: 'error', details: { error: 'DeviceNotRegistered' } }
          : { status: 'ok', id: `ticket-${i}-${crypto.randomUUID()}` },
      ),
    });
  }
  const { ids } = (await request.json()) as { ids: string[] };
  return Response.json({ data: Object.fromEntries(ids.map((id) => [id, { status: 'ok' }])) });
}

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
          // Stands in for Expo's push service, so tests never reach the network.
          outboundService: fakeExpo,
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
