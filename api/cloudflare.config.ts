import { bindings, defineConfig, exports, triggers } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

import type { PushJob } from './src/notifications/push-job.ts';

const WORKER_NAME = 'flatmate-api';

export default defineConfig({
  worker: {
    name: WORKER_NAME,
    compatibilityDate: '2026-11-27',
    entrypoint,
    // Cloudflare creates the DNS record and certificate on deploy.
    domains: ['api.flatmate.anaslatif.dev'],
    exports: {
      // One instance per apartment: holds members' WebSockets and broadcasts change events.
      ApartmentHub: exports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      DB: bindings.d1({ name: 'flatmate' }),
      FILES: bindings.r2({ name: 'flatmate-files' }),
      HUB: bindings.durableObject({ worker: WORKER_NAME, exportName: 'ApartmentHub' }),
      PUSH_QUEUE: bindings.queue<PushJob>({ name: 'flatmate-push' }),
      EMAIL: bindings.sendEmail(),
      // Join codes are guessable in principle; limit attempts per user.
      JOIN_LIMITER: bindings.rateLimit({
        namespace: '1001',
        simple: { limit: 10, period: 60 },
      }),
      APP_SCHEME: bindings.text('flatmate'),
      // Local development overrides this in .dev.vars.
      PUBLIC_URL: bindings.text('https://api.flatmate.anaslatif.dev'),
      EMAIL_FROM: bindings.text('FlatMate <no-reply@anaslatif.dev>'),
      BETTER_AUTH_SECRET: bindings.secret(),
      GOOGLE_CLIENT_ID: bindings.secret(),
      GOOGLE_CLIENT_SECRET: bindings.secret(),
      EXPO_ACCESS_TOKEN: bindings.secret(),
    },
    triggers: [
      // Finalize expenses and payments, budget alerts.
      triggers.scheduled({ schedule: '*/5 * * * *' }),
      // Reminders and repeatable expenses.
      triggers.scheduled({ schedule: '*/15 * * * *' }),
      // Close settlement periods that have ended.
      triggers.scheduled({ schedule: '5 * * * *' }),
      triggers.queue({ name: 'flatmate-push', maxBatchSize: 50, maxRetries: 5 }),
    ],
    observability: { enabled: true },
  },
});
