import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import { ACTIVITY_GROUPS, activity } from '../activity/service.ts';
import { asHistory, asMember, router } from '../http/app.ts';
import { id } from '../http/schemas.ts';
import { PUSH_CATEGORIES } from '../notifications/text.ts';
import {
  createAccount,
  deleteAccount,
  myAccounts,
  setPreferred,
  shareAccount,
  sharedAccounts,
  updateAccount,
} from './accounts.ts';
import {
  markRead,
  mutedCategories,
  notificationTarget,
  registerPushToken,
  setPushCategory,
  unreadNotifications,
  unregisterPushToken,
} from './notifications.ts';
import { confirmEmailChange, requestEmailChange } from './email-change.ts';
import { displayNames, myProfile, removeAvatar, setAvatar, updateDisplayName } from './profile.ts';

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

const account = z.object({
  kind: z.enum(['bank', 'wallet']),
  provider: trimmed(1, 60),
  accountTitle: trimmed(1, 100),
  accountIdentifier: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9 -]{3,40}$/),
});

/** The signed-in person. Mounted at /v1/me. */
export const meRoutes = router()
  .get('/profile', async (c) => c.json({ profile: await myProfile(c.var.user.id) }))
  .patch('/profile', zValidator('json', z.object({ displayName: trimmed(1, 80) })), async (c) => {
    await updateDisplayName(c.var.user.id, c.req.valid('json').displayName);
    return c.body(null, 204);
  })
  .put('/avatar', async (c) => {
    await setAvatar(c.var.user.id, c.req.raw);
    return c.json({ profile: await myProfile(c.var.user.id) });
  })
  .delete('/avatar', async (c) => {
    await removeAvatar(c.var.user.id);
    return c.body(null, 204);
  })
  .post(
    '/email-change',
    zValidator('json', z.object({ newEmail: z.email().max(254) })),
    async (c) => {
      await requestEmailChange(c.req.raw.headers, c.var.user.email, c.req.valid('json').newEmail);
      return c.body(null, 204);
    },
  )
  .post(
    '/email-change/confirm',
    zValidator(
      'json',
      z.object({
        newEmail: z.email().max(254),
        currentCode: z.string().regex(/^\d{6}$/),
        newCode: z.string().regex(/^\d{6}$/),
      }),
    ),
    async (c) => {
      await confirmEmailChange(c.req.raw.headers, c.var.user.email, c.req.valid('json'));
      return c.body(null, 204);
    },
  )
  .get('/accounts', async (c) => c.json({ accounts: await myAccounts(c.var.user.id) }))
  .post('/accounts', zValidator('json', account), async (c) =>
    c.json({ id: await createAccount(c.var.user.id, c.req.valid('json')) }, 201),
  )
  .patch('/accounts/:accountId', zValidator('json', account), async (c) => {
    await updateAccount(c.var.user.id, c.req.param('accountId'), c.req.valid('json'));
    return c.body(null, 204);
  })
  .delete('/accounts/:accountId', async (c) => {
    await deleteAccount(c.var.user.id, c.req.param('accountId'));
    return c.body(null, 204);
  })
  .put('/accounts/:accountId/preferred', async (c) => {
    await setPreferred(c.var.user.id, c.req.param('accountId'));
    return c.body(null, 204);
  })
  .put('/accounts/:accountId/shares/:apartmentId', async (c) => {
    await shareAccount(c.var.user.id, c.req.param('accountId'), c.req.param('apartmentId'), true);
    return c.body(null, 204);
  })
  .delete('/accounts/:accountId/shares/:apartmentId', async (c) => {
    await shareAccount(c.var.user.id, c.req.param('accountId'), c.req.param('apartmentId'), false);
    return c.body(null, 204);
  })
  .get('/notifications/unread', async (c) =>
    c.json({ notifications: await unreadNotifications(c.var.user.id) }),
  )
  .get('/notifications/:notificationId', async (c) =>
    c.json({
      notification: await notificationTarget(c.var.user.id, c.req.param('notificationId')),
    }),
  )
  .post(
    '/notifications/read',
    zValidator('json', z.object({ ids: z.array(id).max(500).nullish() })),
    async (c) => c.json({ marked: await markRead(c.var.user.id, c.req.valid('json').ids ?? null) }),
  )
  .put(
    '/push-tokens',
    zValidator(
      'json',
      z.object({ token: z.string().max(256), platform: z.enum(['android', 'ios']) }),
    ),
    async (c) => {
      const { token, platform } = c.req.valid('json');
      await registerPushToken(c.var.user.id, token, platform);
      return c.body(null, 204);
    },
  )
  .delete(
    '/push-tokens',
    zValidator('json', z.object({ token: z.string().max(256) })),
    async (c) => {
      await unregisterPushToken(c.var.user.id, c.req.valid('json').token);
      return c.body(null, 204);
    },
  )
  .get('/push-preferences', async (c) => c.json({ muted: await mutedCategories(c.var.user.id) }))
  .put(
    '/push-preferences/:category',
    zValidator('param', z.object({ category: z.enum(PUSH_CATEGORIES) })),
    zValidator('json', z.object({ enabled: z.boolean() })),
    async (c) => {
      await setPushCategory(
        c.var.user.id,
        c.req.valid('param').category,
        c.req.valid('json').enabled,
      );
      return c.body(null, 204);
    },
  );

/** Names of people the caller shares an apartment with. Mounted at /v1/people. */
export const peopleRoutes = router().get(
  '/',
  zValidator('query', z.object({ ids: z.string().max(4000) })),
  async (c) => {
    const ids = c.req.valid('query').ids.split(',').filter(Boolean).slice(0, 100);
    return c.json({ names: await displayNames(c.var.user.id, ids) });
  },
);

const activityQuery = z.object({
  group: z.enum(ACTIVITY_GROUPS).optional(),
  actorId: id.optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

/** Mounted at /v1/apartments/:apartmentId. */
export const apartmentMeRoutes = router()
  .get('/activity', asMember, zValidator('query', activityQuery), async (c) => {
    const q = c.req.valid('query');
    return c.json({
      activity: await activity(c.var.apartmentId, {
        group: q.group ?? null,
        actorId: q.actorId ?? null,
        before: q.before ?? null,
        limit: q.limit,
      }),
    });
  })
  .get('/members/:userId/accounts', asHistory, async (c) =>
    c.json({
      accounts: await sharedAccounts(
        c.var.apartmentId,
        c.var.user.id,
        c.var.membership.leftAt === null,
        c.req.param('userId'),
      ),
    }),
  );
