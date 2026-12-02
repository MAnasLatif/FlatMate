import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import { asHistory, router } from '../http/app.ts';
import { id, minor, optionalText, page } from '../http/schemas.ts';
import {
  accountPayments,
  declinePayment,
  netOff,
  pairPayments,
  paymentDetail,
  recordAdjustment,
  recordPayment,
  voidPayment,
  withdrawDecline,
} from './service.ts';

const nullableId = id.nullish().transform((v) => v ?? null);

const newPayment = z.object({
  recipientId: id,
  amountMinor: minor,
  paidAt: z.iso
    .datetime({ offset: true })
    .nullish()
    .transform((v) => (v ? new Date(v).toISOString() : null)),
  reference: optionalText(100),
  expenseId: nullableId,
  receivingAccountId: nullableId,
  clientRequestId: nullableId,
});

const newOffset = z.object({
  counterpartyId: id,
  amountMinor: minor.nullish().transform((v) => v ?? null),
  clientRequestId: nullableId,
});

const newAdjustment = z.object({
  debtorId: id,
  creditorId: id,
  amountMinor: minor,
  reason: z.string().max(500),
  expenseId: nullableId,
  paymentDisputeId: nullableId,
  clientRequestId: nullableId,
});

/** Settling up in an apartment. Mounted at /v1/apartments/:apartmentId. */
export const apartmentPaymentRoutes = router()
  .post('/payments', asHistory, zValidator('json', newPayment), async (c) => {
    const paymentId = await recordPayment(c.var.apartmentId, c.var.user.id, c.req.valid('json'));
    return c.json({ id: paymentId }, 201);
  })
  .get(
    '/pairs/:counterpartyId/payments',
    asHistory,
    zValidator('query', z.object({ page })),
    async (c) =>
      c.json({
        payments: await pairPayments(
          c.var.apartmentId,
          c.var.user.id,
          c.req.param('counterpartyId'),
          c.req.valid('query').page,
        ),
      }),
  )
  .post('/offsets', asHistory, zValidator('json', newOffset), async (c) => {
    const { counterpartyId, amountMinor, clientRequestId } = c.req.valid('json');
    const offsetId = await netOff(
      c.var.apartmentId,
      c.var.user.id,
      counterpartyId,
      amountMinor,
      clientRequestId,
    );
    return c.json({ id: offsetId }, 201);
  })
  .post('/adjustments', asHistory, zValidator('json', newAdjustment), async (c) => {
    const adjustmentId = await recordAdjustment(
      c.var.apartmentId,
      c.var.user.id,
      c.req.valid('json'),
    );
    return c.json({ id: adjustmentId }, 201);
  });

/** One payment. Mounted at /v1/payments. */
export const paymentRoutes = router()
  .get('/:paymentId', async (c) =>
    c.json(await paymentDetail(c.var.user.id, c.req.param('paymentId'))),
  )
  .post(
    '/:paymentId/decline',
    zValidator('json', z.object({ reason: z.string().max(1000) })),
    async (c) => {
      const objectionId = await declinePayment(
        c.var.user.id,
        c.req.param('paymentId'),
        c.req.valid('json').reason,
      );
      return c.json({ id: objectionId }, 201);
    },
  )
  .post(
    '/:paymentId/void',
    zValidator('json', z.object({ message: optionalText(1000) })),
    async (c) => {
      await voidPayment(c.var.user.id, c.req.param('paymentId'), c.req.valid('json').message);
      return c.body(null, 204);
    },
  );

/** Objections to payments. Mounted at /v1/payment-objections. */
export const objectionRoutes = router().post('/:objectionId/withdraw', async (c) => {
  await withdrawDecline(c.var.user.id, c.req.param('objectionId'));
  return c.body(null, 204);
});

/** Payments into one of the caller's accounts. Mounted at /v1/accounts. */
export const accountPaymentRoutes = router().get(
  '/:accountId/payments',
  zValidator('query', z.object({ page })),
  async (c) =>
    c.json({
      payments: await accountPayments(
        c.var.user.id,
        c.req.param('accountId'),
        c.req.valid('query').page,
      ),
    }),
);
