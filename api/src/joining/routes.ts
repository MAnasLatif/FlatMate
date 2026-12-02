import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import { asAdmin, router } from '../http/app.ts';
import {
  cancelJoinRequest,
  changeJoinCode,
  decideJoinRequest,
  emailInvite,
  getJoinCode,
  joinApartment,
  joinRequests,
  myJoinRequests,
} from './service.ts';

/** Asking to join with a code. Mounted at /v1/join. */
export const joinRoutes = router().post(
  '/',
  zValidator('json', z.object({ code: z.string().min(1).max(32) })),
  async (c) => c.json(await joinApartment(c.var.user.id, c.req.valid('json').code)),
);

/** The caller's own requests. Mounted at /v1/me. */
export const myJoinRoutes = router()
  .get('/join-requests', async (c) => c.json({ requests: await myJoinRequests(c.var.user.id) }))
  .delete('/join-requests/:requestId', async (c) => {
    await cancelJoinRequest(c.var.user.id, c.req.param('requestId'));
    return c.body(null, 204);
  });

/** Joining, from an apartment's admins. Mounted at /v1/apartments/:apartmentId. */
export const apartmentJoinRoutes = router()
  .get('/join-code', asAdmin, async (c) =>
    c.json({ code: await getJoinCode(c.var.apartmentId, c.var.user.id) }),
  )
  .post('/join-code', asAdmin, async (c) =>
    c.json({ code: await changeJoinCode(c.var.apartmentId, c.var.user.id) }),
  )
  .post(
    '/invite-emails',
    asAdmin,
    zValidator('json', z.object({ email: z.string().min(1).max(254) })),
    async (c) => {
      await emailInvite(c.var.apartmentId, c.var.user, c.req.valid('json').email);
      return c.json({ sent: true });
    },
  )
  .get('/join-requests', asAdmin, async (c) =>
    c.json({ requests: await joinRequests(c.var.apartmentId) }),
  )
  .post(
    '/join-requests/:requestId/decision',
    asAdmin,
    zValidator('json', z.object({ approve: z.boolean() })),
    async (c) => {
      await decideJoinRequest(
        c.var.apartmentId,
        c.var.user.id,
        c.req.param('requestId'),
        c.req.valid('json').approve,
      );
      return c.body(null, 204);
    },
  );
