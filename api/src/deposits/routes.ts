import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import { asAdmin, asHistory, router } from '../http/app.ts';
import { id, isoDate, minor, optionalText } from '../http/schemas.ts';
import {
  listDeposits,
  recordDeposit,
  refundShare,
  returnDeposit,
  takeOverShare,
  undoAction,
} from './service.ts';

const requestId = id.nullish().transform((v) => v ?? null);
const deductions = z
  .array(z.object({ amountMinor: minor, reason: z.string().max(200) }))
  .max(20)
  .default([]);

const newDeposit = z.object({
  title: z.string().max(100),
  amountMinor: minor,
  paidOn: isoDate,
  heldBy: optionalText(100),
  payers: z
    .array(z.object({ userId: id, amountMinor: minor }))
    .min(1)
    .max(50),
  splitMethod: z.enum(['equal', 'percentage', 'fixed']),
  participants: z
    .array(
      z.object({
        userId: id,
        basisPoints: z.number().int().min(0).max(10_000).optional(),
        amountMinor: minor.optional(),
      }),
    )
    .max(50),
  clientRequestId: requestId,
});

/** Mounted at /v1/apartments/:apartmentId. */
export const apartmentDepositRoutes = router()
  .get('/deposits', asHistory, async (c) =>
    c.json({ deposits: await listDeposits(c.var.membership) }),
  )
  .post('/deposits', asAdmin, zValidator('json', newDeposit), async (c) =>
    c.json({ id: await recordDeposit(c.var.membership, c.req.valid('json')) }, 201),
  );

/** Mounted at /v1. */
export const depositRoutes = router()
  .post(
    '/deposits/:depositId/takeover',
    zValidator(
      'json',
      z.object({ fromId: id, toId: id, amountMinor: minor, clientRequestId: requestId }),
    ),
    async (c) =>
      c.json(
        { id: await takeOverShare(c.var.user.id, c.req.param('depositId'), c.req.valid('json')) },
        201,
      ),
  )
  .post(
    '/deposits/:depositId/refund',
    zValidator(
      'json',
      z.object({ userId: id, refundedMinor: minor, deductions, clientRequestId: requestId }),
    ),
    async (c) =>
      c.json(
        { id: await refundShare(c.var.user.id, c.req.param('depositId'), c.req.valid('json')) },
        201,
      ),
  )
  .post(
    '/deposits/:depositId/return',
    zValidator(
      'json',
      z.object({ receivedBy: id, refundedMinor: minor, deductions, clientRequestId: requestId }),
    ),
    async (c) =>
      c.json(
        { id: await returnDeposit(c.var.user.id, c.req.param('depositId'), c.req.valid('json')) },
        201,
      ),
  )
  .post(
    '/deposit-actions/:actionId/undo',
    zValidator('json', z.object({ clientRequestId: requestId })),
    async (c) =>
      c.json(
        {
          id: await undoAction(
            c.var.user.id,
            c.req.param('actionId'),
            c.req.valid('json').clientRequestId,
          ),
        },
        201,
      ),
  );
