import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import { asAdmin, asHistory, router } from '../http/app.ts';
import {
  answerRejoinInvite,
  cancelRejoinInvite,
  hideFormerMember,
  inviteBack,
  listMembers,
  myRejoinInvites,
  rejoinInvites,
  setMemberCanAddExpense,
  setMemberRole,
} from './service.ts';

const memberChange = z
  .object({ role: z.enum(['admin', 'member']).optional(), canAddExpense: z.boolean().optional() })
  .refine((change) => change.role !== undefined || change.canAddExpense !== undefined);

/** An apartment's members. Mounted at /v1/apartments/:apartmentId. */
export const memberRoutes = router()
  .get('/members', asHistory, async (c) =>
    c.json({ members: await listMembers(c.var.apartmentId) }),
  )
  .patch('/members/:userId', asAdmin, zValidator('json', memberChange), async (c) => {
    const { apartmentId } = c.var;
    const admin = c.var.user.id;
    const { role, canAddExpense } = c.req.valid('json');
    const userId = c.req.param('userId');
    if (role !== undefined) await setMemberRole(apartmentId, admin, userId, role);
    if (canAddExpense !== undefined)
      await setMemberCanAddExpense(apartmentId, admin, userId, canAddExpense);
    return c.body(null, 204);
  })
  .post('/members/:userId/hide', asAdmin, async (c) => {
    const { apartmentId } = c.var;
    await hideFormerMember(apartmentId, c.var.user.id, c.req.param('userId'));
    return c.body(null, 204);
  })
  .post('/members/:userId/rejoin-invite', asAdmin, async (c) => {
    const { apartmentId } = c.var;
    return c.json({ id: await inviteBack(apartmentId, c.var.user.id, c.req.param('userId')) });
  })
  .get('/rejoin-invites', asAdmin, async (c) => {
    const { apartmentId } = c.var;
    return c.json({ invites: await rejoinInvites(apartmentId) });
  })
  .delete('/rejoin-invites/:inviteId', asAdmin, async (c) => {
    const { apartmentId } = c.var;
    await cancelRejoinInvite(apartmentId, c.var.user.id, c.req.param('inviteId'));
    return c.body(null, 204);
  });

/** Invitations back, from the invited person. Mounted at /v1/me. */
export const myRejoinRoutes = router()
  .get('/rejoin-invites', async (c) => c.json({ invites: await myRejoinInvites(c.var.user.id) }))
  .post(
    '/rejoin-invites/:inviteId/answer',
    zValidator('json', z.object({ accept: z.boolean() })),
    async (c) => {
      const apartmentId = await answerRejoinInvite(
        c.var.user.id,
        c.req.param('inviteId'),
        c.req.valid('json').accept,
      );
      return c.json({ apartmentId });
    },
  );
