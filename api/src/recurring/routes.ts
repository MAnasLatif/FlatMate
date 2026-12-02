import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import { asAdmin, asMember, router } from '../http/app.ts';
import { id, isoDate, minor } from '../http/schemas.ts';
import { roomSplit } from '../rooms/split.ts';
import {
  addOccupant,
  archiveRoom,
  endOccupancy,
  listRooms,
  removeOccupancy,
  saveRoom,
} from '../rooms/service.ts';
import {
  archiveTemplate,
  createTemplate,
  listRecurring,
  postBill,
  setPaused,
  skipBill,
  updateTemplate,
} from './service.ts';

const nullable = <T extends z.ZodType>(schema: T) => schema.nullish().transform((v) => v ?? null);
const participant = z.object({
  userId: id,
  basisPoints: z.number().int().min(0).max(10_000).optional(),
  amountMinor: minor.optional(),
});
const split = z.enum(['equal', 'percentage', 'fixed', 'room']);

const template = {
  title: z.string().max(100),
  amountMinor: nullable(minor),
  repeatUnit: z.enum(['day', 'week', 'month']),
  repeatEvery: z.number().int(),
  billDay: nullable(z.number().int()),
  dueAfterDays: nullable(z.number().int()),
  splitMethod: split,
  participants: z.array(participant).max(50).default([]),
  collectorId: nullable(id),
  roomPeriod: nullable(z.enum(['advance', 'arrears'])),
};

/** Repeatable expenses and rooms. Mounted at /v1/apartments/:apartmentId. */
export const recurringRoutes = router()
  .get('/recurring', asAdmin, async (c) => c.json(await listRecurring(c.var.apartmentId)))
  .post(
    '/recurring',
    asAdmin,
    zValidator(
      'json',
      z.object({
        ...template,
        kind: z.enum(['fixed', 'variable']),
        firstDate: nullable(isoDate),
        clientRequestId: nullable(id),
      }),
    ),
    async (c) => c.json({ id: await createTemplate(c.var.membership, c.req.valid('json')) }, 201),
  )
  .patch('/recurring/:templateId', asAdmin, zValidator('json', z.object(template)), async (c) => {
    await updateTemplate(c.var.membership, c.req.param('templateId'), c.req.valid('json'));
    return c.body(null, 204);
  })
  .put(
    '/recurring/:templateId/paused',
    asAdmin,
    zValidator('json', z.object({ paused: z.boolean() })),
    async (c) => {
      await setPaused(c.var.membership, c.req.param('templateId'), c.req.valid('json').paused);
      return c.body(null, 204);
    },
  )
  .delete('/recurring/:templateId', asAdmin, async (c) => {
    await archiveTemplate(c.var.membership, c.req.param('templateId'));
    return c.body(null, 204);
  })
  .post(
    '/recurring-bills/:instanceId/post',
    asAdmin,
    zValidator(
      'json',
      z.object({
        amountMinor: minor,
        splitMethod: split,
        participants: z.array(participant).max(50).default([]),
        dueDate: nullable(isoDate),
        collectorId: nullable(id),
      }),
    ),
    async (c) =>
      c.json(
        {
          expenseId: await postBill(
            c.var.membership,
            c.req.param('instanceId'),
            c.req.valid('json'),
          ),
        },
        201,
      ),
  )
  .post('/recurring-bills/:instanceId/skip', asAdmin, async (c) => {
    await skipBill(c.var.membership, c.req.param('instanceId'));
    return c.body(null, 204);
  })
  .get('/rooms', asMember, async (c) => c.json(await listRooms(c.var.apartmentId)))
  .post(
    '/rooms',
    asMember,
    zValidator(
      'json',
      z.object({
        roomId: nullable(id),
        name: z.string().max(60),
        weight: z.number().int(),
        clientRequestId: nullable(id),
      }),
    ),
    async (c) => c.json({ id: await saveRoom(c.var.membership, c.req.valid('json')) }),
  )
  .delete('/rooms/:roomId', asMember, async (c) => {
    await archiveRoom(c.var.membership, c.req.param('roomId'));
    return c.body(null, 204);
  })
  .post(
    '/rooms/:roomId/occupants',
    asMember,
    zValidator('json', z.object({ userId: id, startsOn: isoDate, endsOn: nullable(isoDate) })),
    async (c) =>
      c.json(
        { id: await addOccupant(c.var.membership, c.req.param('roomId'), c.req.valid('json')) },
        201,
      ),
  )
  .post(
    '/occupancies/:occupancyId/end',
    asMember,
    zValidator('json', z.object({ endsOn: isoDate })),
    async (c) => {
      await endOccupancy(c.var.membership, c.req.param('occupancyId'), c.req.valid('json').endsOn);
      return c.body(null, 204);
    },
  )
  .delete('/occupancies/:occupancyId', asMember, async (c) => {
    await removeOccupancy(c.var.membership, c.req.param('occupancyId'));
    return c.body(null, 204);
  })
  .get(
    '/room-split',
    asMember,
    zValidator(
      'query',
      z.object({ amountMinor: z.coerce.number().int(), from: isoDate, to: isoDate }),
    ),
    async (c) => {
      const { amountMinor, from, to } = c.req.valid('query');
      return c.json({ shares: await roomSplit(c.var.apartmentId, amountMinor, from, to) });
    },
  );
