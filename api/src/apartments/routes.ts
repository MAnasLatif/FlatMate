import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import { requireHistory } from '../authz/membership.ts';
import { emitChanges } from '../events/broadcast.ts';
import { requireUser, router } from '../http/app.ts';
import { createApartment, getApartment, myApartments } from './service.ts';

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

const newApartmentSchema = z.object({
  name: trimmed(1, 80),
  location: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((value) => (value ? value : null)),
  showLocation: z.boolean().default(false),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/)
    .transform((value) => value.toUpperCase()),
  timezone: z.string().min(1).max(64),
  settlementDay: z.number().int().min(1).max(31),
  approvalDays: z.number().int().min(1).max(30).default(7),
});

export const apartmentRoutes = router()
  .use(requireUser)
  .get('/', async (c) => c.json({ apartments: await myApartments(c.var.user.id) }))
  .post('/', zValidator('json', newApartmentSchema), async (c) => {
    const user = c.var.user;
    const id = await createApartment(user.id, c.req.valid('json'));
    emitChanges({
      apartments: [{ apartmentId: id, kinds: ['apartment'] }],
      users: [{ userId: user.id, kinds: ['membership'] }],
    });
    return c.json({ id }, 201);
  })
  .get('/:apartmentId', async (c) => {
    const apartmentId = c.req.param('apartmentId');
    await requireHistory(apartmentId, c.var.user.id);
    return c.json({ apartment: await getApartment(apartmentId) });
  });
