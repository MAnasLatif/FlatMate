import { Hono } from 'hono';

import { auth } from './auth/auth.ts';
import { ApartmentHub } from './realtime/hub.ts';
import type { PushJob } from './notifications/push-job.ts';

export { ApartmentHub };

const app = new Hono()
  .get('/health', (c) => c.json({ ok: true }))
  .on(['GET', 'POST'], '/api/auth/*', (c) => auth().handler(c.req.raw));

export type AppType = typeof app;

export default {
  fetch: app.fetch,
  async scheduled() {
    // Scheduled jobs land in phase 7.
  },
  async queue(batch: MessageBatch<PushJob>) {
    // Push delivery lands in phase 7; acknowledge nothing yet so messages retry.
    batch.retryAll();
  },
} satisfies ExportedHandler<Env, PushJob>;
