import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import { asAdmin, asMember, router } from '../http/app.ts';
import { id, isoDate, minor } from '../http/schemas.ts';
import {
  budgets,
  deleteQuickAdd,
  expenseItemLink,
  inventory,
  itemCosts,
  linkCost,
  quickAdds,
  removeBudget,
  removeItem,
  saveItem,
  saveQuickAdd,
  setBudget,
  unlinkCost,
} from './service.ts';

const nullable = <T extends z.ZodType>(schema: T) => schema.nullish().transform((v) => v ?? null);
const participant = z.object({
  userId: id,
  basisPoints: z.number().int().min(0).max(10_000).optional(),
  amountMinor: minor.optional(),
});

const item = z.object({
  name: z.string().max(80),
  notes: nullable(z.string().max(500)),
  ownerType: z.enum(['apartment', 'member']),
  ownerId: nullable(id),
  condition: z.enum(['new', 'good', 'fair', 'poor']),
  status: z.enum(['in_use', 'needs_repair', 'gone']),
  clientRequestId: nullable(id),
});

const quickAdd = z.object({
  title: z.string().max(100),
  amountMinor: nullable(minor),
  categoryId: nullable(id),
  categoryDetail: nullable(z.string().max(60)),
  splitMethod: z.enum(['equal', 'percentage', 'fixed']),
  participants: nullable(z.array(participant).max(50)),
});

/** Mounted at /v1/apartments/:apartmentId. */
export const extrasRoutes = router()
  .get('/budgets', asMember, zValidator('query', z.object({ month: isoDate })), async (c) =>
    c.json({ budgets: await budgets(c.var.apartmentId, c.req.valid('query').month) }),
  )
  .put(
    '/budgets',
    asAdmin,
    zValidator('json', z.object({ categoryId: nullable(id), limitMinor: minor })),
    async (c) => {
      const { categoryId, limitMinor } = c.req.valid('json');
      return c.json({ id: await setBudget(c.var.membership, categoryId, limitMinor) });
    },
  )
  .delete(
    '/budgets',
    asAdmin,
    zValidator('json', z.object({ categoryId: nullable(id) })),
    async (c) => {
      await removeBudget(c.var.membership, c.req.valid('json').categoryId);
      return c.body(null, 204);
    },
  )
  .get('/inventory', asMember, async (c) => c.json({ items: await inventory(c.var.apartmentId) }))
  .post('/inventory', asMember, zValidator('json', item), async (c) => {
    const { clientRequestId, ...input } = c.req.valid('json');
    return c.json({ id: await saveItem(c.var.membership, null, input, clientRequestId) }, 201);
  })
  .patch('/inventory/:itemId', asMember, zValidator('json', item), async (c) => {
    const { clientRequestId, ...input } = c.req.valid('json');
    return c.json({
      id: await saveItem(c.var.membership, c.req.param('itemId'), input, clientRequestId),
    });
  })
  .delete('/inventory/:itemId', asMember, async (c) => {
    await removeItem(c.var.membership, c.req.param('itemId'));
    return c.body(null, 204);
  })
  .get('/inventory/:itemId/costs', asMember, async (c) =>
    c.json({ costs: await itemCosts(c.var.apartmentId, c.req.param('itemId')) }),
  )
  .get('/expenses/:expenseId/item', asMember, async (c) =>
    c.json({ link: await expenseItemLink(c.var.apartmentId, c.req.param('expenseId')) }),
  )
  .put(
    '/expenses/:expenseId/item',
    asMember,
    zValidator('json', z.object({ itemId: id, kind: z.enum(['purchase', 'maintenance']) })),
    async (c) => {
      const { itemId, kind } = c.req.valid('json');
      await linkCost(c.var.membership, c.req.param('expenseId'), itemId, kind);
      return c.body(null, 204);
    },
  )
  .delete('/expenses/:expenseId/item', asMember, async (c) => {
    await unlinkCost(c.var.membership, c.req.param('expenseId'));
    return c.body(null, 204);
  })
  .get('/quick-adds', asMember, async (c) =>
    c.json({ quickAdds: await quickAdds(c.var.apartmentId) }),
  )
  .put('/quick-adds', asMember, zValidator('json', quickAdd), async (c) =>
    c.json({ id: await saveQuickAdd(c.var.membership, c.req.valid('json')) }),
  )
  .delete('/quick-adds/:templateId', asMember, async (c) => {
    await deleteQuickAdd(c.var.membership, c.req.param('templateId'));
    return c.body(null, 204);
  });
