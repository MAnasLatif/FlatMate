import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import {
  answerTransfer,
  listTransfers,
  proposeTransfer,
  suggestions,
} from '../debt-transfers/service.ts';
import { asAdmin, asHistory, asMember, router } from '../http/app.ts';
import { id, minor, page } from '../http/schemas.ts';
import {
  apartmentReport,
  closedPeriods,
  leaveApartment,
  myExits,
  myStatement,
  removeMember,
  settlementPreview,
  statementPeriods,
} from './service.ts';

const step = z.object({
  debtorId: id,
  middleId: id,
  creditorId: id,
  amountMinor: minor,
  clientRequestId: id.nullish().transform((v) => v ?? null),
});

/** Settling up, statements and leaving. Mounted at /v1/apartments/:apartmentId. */
export const settlementRoutes = router()
  .get('/settlement', asHistory, async (c) =>
    c.json(await settlementPreview(c.var.apartmentId, c.var.user.id)),
  )
  .get('/periods/closed', asHistory, zValidator('query', z.object({ page })), async (c) =>
    c.json({ periods: await closedPeriods(c.var.apartmentId, c.req.valid('query').page) }),
  )
  .get('/periods', asHistory, async (c) =>
    c.json({ periods: await statementPeriods(c.var.apartmentId) }),
  )
  .get('/periods/:periodId/statement', asHistory, async (c) =>
    c.json(await myStatement(c.var.apartmentId, c.var.user.id, c.req.param('periodId'))),
  )
  .get('/periods/:periodId/report', asAdmin, async (c) =>
    c.json(await apartmentReport(c.var.apartmentId, c.req.param('periodId'))),
  )
  .post('/leave', asMember, async (c) => {
    await leaveApartment(c.var.apartmentId, c.var.user.id);
    return c.body(null, 204);
  })
  .delete('/members/:userId', asAdmin, async (c) => {
    await removeMember(c.var.apartmentId, c.var.user.id, c.req.param('userId'));
    return c.body(null, 204);
  })
  .get('/debt-transfers/suggestions', asMember, async (c) =>
    c.json({ suggestions: await suggestions(c.var.apartmentId, c.var.user.id) }),
  )
  .get('/debt-transfers', asHistory, async (c) =>
    c.json({
      transfers: await listTransfers(
        c.var.apartmentId,
        c.var.user.id,
        c.var.membership.role === 'admin' && !c.var.membership.leftAt,
      ),
    }),
  )
  .post('/debt-transfers', asMember, zValidator('json', step), async (c) => {
    const { clientRequestId, ...proposal } = c.req.valid('json');
    const transferId = await proposeTransfer(
      c.var.apartmentId,
      c.var.user.id,
      proposal,
      clientRequestId,
    );
    return c.json({ id: transferId }, 201);
  });

/** Mounted at /v1. */
export const meSettlementRoutes = router()
  .get('/me/exits', async (c) => c.json({ exits: await myExits(c.var.user.id) }))
  .post(
    '/debt-transfers/:transferId/answer',
    zValidator('json', z.object({ accept: z.boolean() })),
    async (c) =>
      c.json({
        state: await answerTransfer(
          c.var.user.id,
          c.req.param('transferId'),
          c.req.valid('json').accept,
        ),
      }),
  );
