import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import { asAdmin, asHistory, router } from '../http/app.ts';
import { addCategory, archiveCategory, listCategories, renameCategory } from './service.ts';

const named = z.object({ name: z.string().trim().min(1).max(40) });

/** Mounted at /v1/apartments/:apartmentId. */
export const categoryRoutes = router()
  .get('/categories', asHistory, async (c) =>
    c.json({ categories: await listCategories(c.var.apartmentId) }),
  )
  .post('/categories', asAdmin, zValidator('json', named), async (c) => {
    const id = await addCategory(c.var.apartmentId, c.var.user.id, c.req.valid('json').name);
    return c.json({ id }, 201);
  })
  .patch('/categories/:categoryId', asAdmin, zValidator('json', named), async (c) => {
    await renameCategory(
      c.var.apartmentId,
      c.var.user.id,
      c.req.param('categoryId'),
      c.req.valid('json').name,
    );
    return c.body(null, 204);
  })
  .delete('/categories/:categoryId', asAdmin, async (c) => {
    await archiveCategory(c.var.apartmentId, c.var.user.id, c.req.param('categoryId'));
    return c.body(null, 204);
  });
