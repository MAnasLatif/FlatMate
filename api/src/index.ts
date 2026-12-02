import { Hono } from 'hono';
import { ZodError } from 'zod';

import { apartmentRoutes } from './apartments/routes.ts';
import { auth } from './auth/auth.ts';
import { requireUser } from './http/app.ts';
import { AppError, fromDatabaseError } from './lib/errors.ts';
import type { PushJob } from './notifications/push-job.ts';
import { ApartmentHub } from './realtime/hub.ts';

export { ApartmentHub };

const app = new Hono()
  .onError((error, c) => {
    const known = error instanceof AppError ? error : fromDatabaseError(error);
    if (known) return c.json({ error: known.code }, known.status);
    if (error instanceof ZodError) return c.json({ error: 'invalid_input' }, 400);
    console.error('unhandled error', error instanceof Error ? error.stack : String(error));
    return c.json({ error: 'internal' }, 500);
  })
  .get('/health', (c) => c.json({ ok: true }))
  .on(['GET', 'POST'], '/api/auth/*', (c) => auth().handler(c.req.raw))
  .use('/v1/*', requireUser)
  .route('/v1/apartments', apartmentRoutes);

export type AppType = typeof app;

export default {
  fetch: app.fetch,
  async scheduled() {
    // Scheduled jobs land in phase 7.
  },
  async queue(batch: MessageBatch<PushJob>) {
    // Push delivery lands in phase 7; nothing is acknowledged yet, so messages retry.
    batch.retryAll();
  },
} satisfies ExportedHandler<Env, PushJob>;
