import { env } from 'cloudflare:workers';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import { anyMembership } from '../authz/membership.ts';
import { router } from '../http/app.ts';
import { AppError } from '../lib/errors.ts';
import type { ApartmentHub } from './hub.ts';

/**
 * Opens a WebSocket for change events (SRS section 7): the caller's own
 * topic, or an apartment they belong or belonged to. Mounted at /v1/realtime.
 */
export const realtimeRoutes = router().get(
  '/',
  zValidator('query', z.object({ topic: z.string().regex(/^(user|apartment):[\w-]{1,64}$/) })),
  async (c) => {
    if (c.req.header('upgrade') !== 'websocket') throw new AppError('websocket_required', 426);
    const topic = c.req.valid('query').topic;
    const [scope, id] = topic.split(':') as ['user' | 'apartment', string];
    const me = c.var.user.id;
    if (scope === 'user' ? id !== me : !(await anyMembership(id, me)))
      throw new AppError('not_a_member', 403);
    const hub = (env.HUB as DurableObjectNamespace<ApartmentHub>).getByName(topic);
    const headers = new Headers({ upgrade: 'websocket', 'x-flatmate-user': me });
    return hub.fetch(new Request(c.req.url, { headers }));
  },
);
