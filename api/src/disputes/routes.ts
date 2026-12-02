import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import { router } from '../http/app.ts';
import { id, minor, optionalText } from '../http/schemas.ts';
import {
  decideDispute,
  disputeDetail,
  expenseDisputes,
  raiseDispute,
  respondToDispute,
  withdrawDispute,
} from './service.ts';

const newDispute = z.object({
  kind: z.enum(['decline', 'adjustment']),
  reason: z.string().max(1000),
  proposedShareMinor: minor.nullish().transform((v) => v ?? null),
  clientRequestId: id.nullish().transform((v) => v ?? null),
});

/** Disputes on one expense. Mounted at /v1/expenses. */
export const expenseDisputeRoutes = router()
  .get('/:expenseId/disputes', async (c) =>
    c.json({ disputes: await expenseDisputes(c.var.user.id, c.req.param('expenseId')) }),
  )
  .post('/:expenseId/disputes', zValidator('json', newDispute), async (c) => {
    const disputeId = await raiseDispute(
      c.var.user.id,
      c.req.param('expenseId'),
      c.req.valid('json'),
    );
    return c.json({ id: disputeId }, 201);
  });

/** One dispute. Mounted at /v1/disputes. */
export const disputeRoutes = router()
  .get('/:disputeId', async (c) =>
    c.json(await disputeDetail(c.var.user.id, c.req.param('disputeId'))),
  )
  .post(
    '/:disputeId/response',
    zValidator('json', z.object({ accept: z.boolean(), message: optionalText(1000) })),
    async (c) => {
      const { accept, message } = c.req.valid('json');
      await respondToDispute(c.var.user.id, c.req.param('disputeId'), accept, message);
      return c.body(null, 204);
    },
  )
  .post(
    '/:disputeId/decision',
    zValidator('json', z.object({ apply: z.boolean(), message: z.string().max(1000) })),
    async (c) => {
      const { apply, message } = c.req.valid('json');
      await decideDispute(c.var.user.id, c.req.param('disputeId'), apply, message);
      return c.body(null, 204);
    },
  )
  .post('/:disputeId/withdraw', async (c) => {
    await withdrawDispute(c.var.user.id, c.req.param('disputeId'));
    return c.body(null, 204);
  });
