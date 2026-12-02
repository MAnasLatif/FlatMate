import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import { asAdmin, asHistory, router } from '../http/app.ts';
import {
  createApartment,
  getApartment,
  myApartments,
  updateReminders,
  updateSettings,
} from './service.ts';

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

const settings = {
  name: trimmed(1, 80),
  location: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((value) => (value ? value : null)),
  showLocation: z.boolean().default(false),
  timezone: z.string().min(1).max(64),
  settlementDay: z.number().int().min(1).max(31),
  approvalDays: z.number().int().min(1).max(30).default(7),
};

const newApartmentSchema = z.object({
  ...settings,
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/)
    .transform((value) => value.toUpperCase()),
});

const remindersSchema = z.object({
  dueReminderDays: z.number().int().min(0).max(14).nullable(),
  settlementReminderDays: z.number().int().min(1).max(14).nullable(),
});

/** Mounted at /v1/apartments. */
export const apartmentRoutes = router()
  .get('/', async (c) => c.json({ apartments: await myApartments(c.var.user.id) }))
  .post('/', zValidator('json', newApartmentSchema), async (c) => {
    const id = await createApartment(c.var.user.id, c.req.valid('json'));
    return c.json({ id }, 201);
  })
  .get('/:apartmentId', asHistory, async (c) =>
    c.json({ apartment: await getApartment(c.var.apartmentId) }),
  )
  .patch('/:apartmentId', asAdmin, zValidator('json', z.object(settings)), async (c) => {
    await updateSettings(c.var.apartmentId, c.var.user.id, c.req.valid('json'));
    return c.body(null, 204);
  })
  .put('/:apartmentId/reminders', asAdmin, zValidator('json', remindersSchema), async (c) => {
    await updateReminders(c.var.apartmentId, c.var.user.id, c.req.valid('json'));
    return c.body(null, 204);
  });
