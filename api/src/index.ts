import { Hono } from 'hono';
import { ZodError } from 'zod';

import { apartmentRoutes } from './apartments/routes.ts';
import { auth } from './auth/auth.ts';
import { runScheduled } from './jobs/index.ts';
import { deliverPushes } from './notifications/push.ts';
import { extrasRoutes } from './extras/routes.ts';
import { recurringRoutes } from './recurring/routes.ts';
import { apartmentDepositRoutes, depositRoutes } from './deposits/routes.ts';
import { fileRoutes, uploadRoutes } from './files/routes.ts';
import { apartmentMeRoutes, meRoutes, peopleRoutes } from './me/routes.ts';
import { realtimeRoutes } from './realtime/routes.ts';
import { meSettlementRoutes, settlementRoutes } from './settlement/routes.ts';
import {
  accountPaymentRoutes,
  apartmentPaymentRoutes,
  objectionRoutes,
  paymentRoutes,
} from './payments/routes.ts';
import { categoryRoutes } from './categories/routes.ts';
import { disputeRoutes, expenseDisputeRoutes } from './disputes/routes.ts';
import { apartmentExpenseRoutes, expenseRoutes } from './expenses/routes.ts';
import { requireUser } from './http/app.ts';
import { apartmentJoinRoutes, joinRoutes, myJoinRoutes } from './joining/routes.ts';
import { AppError, fromDatabaseError } from './lib/errors.ts';
import { memberRoutes, myRejoinRoutes } from './members/routes.ts';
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
  // Email change goes through /v1/me/email-change, which checks both addresses.
  .post('/api/auth/email-otp/request-email-change', (c) => c.json({ error: 'not_found' }, 404))
  .post('/api/auth/email-otp/change-email', (c) => c.json({ error: 'not_found' }, 404))
  .on(['GET', 'POST'], '/api/auth/*', (c) => auth().handler(c.req.raw))
  .route('/files', fileRoutes)
  .use('/v1/*', requireUser)
  .route('/v1/apartments', apartmentRoutes)
  .route('/v1/apartments/:apartmentId', memberRoutes)
  .route('/v1/apartments/:apartmentId', apartmentJoinRoutes)
  .route('/v1/apartments/:apartmentId', apartmentExpenseRoutes)
  .route('/v1/apartments/:apartmentId', categoryRoutes)
  .route('/v1/expenses', expenseRoutes)
  .route('/v1/expenses', expenseDisputeRoutes)
  .route('/v1/disputes', disputeRoutes)
  .route('/v1/apartments/:apartmentId', apartmentPaymentRoutes)
  .route('/v1/payments', paymentRoutes)
  .route('/v1/payment-objections', objectionRoutes)
  .route('/v1/accounts', accountPaymentRoutes)
  .route('/v1/apartments/:apartmentId', settlementRoutes)
  .route('/v1', meSettlementRoutes)
  .route('/v1/me', meRoutes)
  .route('/v1/people', peopleRoutes)
  .route('/v1/apartments/:apartmentId', apartmentMeRoutes)
  .route('/v1', uploadRoutes)
  .route('/v1/realtime', realtimeRoutes)
  .route('/v1/apartments/:apartmentId', apartmentDepositRoutes)
  .route('/v1', depositRoutes)
  .route('/v1/apartments/:apartmentId', recurringRoutes)
  .route('/v1/apartments/:apartmentId', extrasRoutes)
  .route('/v1/join', joinRoutes)
  .route('/v1/me', myJoinRoutes)
  .route('/v1/me', myRejoinRoutes);

export type AppType = typeof app;

export default {
  fetch: app.fetch,
  async scheduled(controller) {
    await runScheduled(controller.cron);
  },
  async queue(batch) {
    await deliverPushes(batch);
  },
} satisfies ExportedHandler<Env, PushJob>;
