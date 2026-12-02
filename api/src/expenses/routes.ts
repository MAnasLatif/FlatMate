import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

import { asHistory, asMember, router } from '../http/app.ts';
import { id, isoDate, minor, optionalText, page } from '../http/schemas.ts';
import { myBalances, myObligations, myPairBalances, myPairExpenses } from '../ledger/balances.ts';
import {
  expenseDetail,
  expenseReceipts,
  monthlySpending,
  myMonthlyShare,
  searchExpenses,
} from './queries.ts';
import {
  editExpense,
  postExpense,
  recordBillPayment,
  setBillCollector,
  setCategoryDetail,
  voidExpense,
} from './service.ts';

const participant = z.object({
  userId: id,
  basisPoints: z.number().int().min(0).max(10_000).optional(),
  amountMinor: minor.optional(),
});
const contribution = z.object({ userId: id, amountMinor: minor });

const expenseBody = {
  title: z.string().trim().min(1).max(100),
  amountMinor: minor,
  expenseDate: isoDate,
  splitMethod: z.enum(['equal', 'percentage', 'fixed']),
  participants: z.array(participant).max(50),
  payers: z.array(contribution).max(50).default([]),
  categoryId: id.nullish().transform((v) => v ?? null),
  description: optionalText(1000),
  dueDate: isoDate.nullish().transform((v) => v ?? null),
};

const newExpense = z.object({
  ...expenseBody,
  categoryDetail: optionalText(60),
  collectorId: id.nullish().transform((v) => v ?? null),
  clientRequestId: id.nullish().transform((v) => v ?? null),
});

const expenseEdit = z.object({
  ...expenseBody,
  expectedRevision: z.number().int().min(1),
  reason: optionalText(500),
});

const search = z.object({
  from: isoDate,
  to: isoDate,
  page,
  memberId: id.optional(),
  categoryId: id.optional(),
  status: z.enum(['provisional', 'disputed', 'final', 'void', 'unpaid']).optional(),
  minMinor: z.coerce.number().int().min(0).optional(),
  maxMinor: z.coerce.number().int().min(0).optional(),
  q: z.string().max(100).optional(),
});

export const PAIR_EXPENSES_PAGE_SIZE = 20;

/** An apartment's expenses and balances. Mounted at /v1/apartments/:apartmentId. */
export const apartmentExpenseRoutes = router()
  .post('/expenses', asMember, zValidator('json', newExpense), async (c) => {
    const expenseId = await postExpense(c.var.membership, c.req.valid('json'));
    return c.json({ id: expenseId }, 201);
  })
  .get('/expenses', asHistory, zValidator('query', search), async (c) => {
    const q = c.req.valid('query');
    const expenses = await searchExpenses(
      c.var.membership,
      {
        from: q.from,
        to: q.to,
        memberId: q.memberId ?? null,
        categoryId: q.categoryId ?? null,
        status: q.status ?? null,
        minMinor: q.minMinor ?? null,
        maxMinor: q.maxMinor ?? null,
        query: q.q ?? null,
      },
      q.page,
    );
    return c.json({ expenses });
  })
  .get('/balances', asHistory, async (c) =>
    c.json({ balances: await myBalances(c.var.apartmentId, c.var.user.id) }),
  )
  .get('/pair-balances', asHistory, async (c) =>
    c.json({ balances: await myPairBalances(c.var.apartmentId, c.var.user.id) }),
  )
  .get(
    '/pairs/:counterpartyId/expenses',
    asHistory,
    zValidator('query', z.object({ page })),
    async (c) => {
      const expenses = await myPairExpenses(
        c.var.apartmentId,
        c.var.user.id,
        c.req.param('counterpartyId'),
        PAIR_EXPENSES_PAGE_SIZE,
        c.req.valid('query').page * PAIR_EXPENSES_PAGE_SIZE,
      );
      return c.json({ expenses });
    },
  )
  .get('/pairs/:counterpartyId/obligations', asHistory, async (c) => {
    const counterpartyId = c.req.param('counterpartyId');
    const all = await myObligations(c.var.apartmentId, c.var.user.id);
    return c.json({ obligations: all.filter((o) => o.counterpartyId === counterpartyId) });
  })
  .get('/monthly-share', asHistory, zValidator('query', z.object({ month: isoDate })), async (c) =>
    c.json({
      shareMinor: await myMonthlyShare(
        c.var.apartmentId,
        c.var.user.id,
        c.req.valid('query').month,
      ),
    }),
  )
  .get(
    '/monthly-spending',
    asMember,
    zValidator('query', z.object({ months: z.coerce.number().int().min(1).max(24).default(6) })),
    async (c) =>
      c.json({
        months: await monthlySpending(
          c.var.apartmentId,
          c.var.user.id,
          c.req.valid('query').months,
        ),
      }),
  );

/** One expense. Mounted at /v1/expenses. */
export const expenseRoutes = router()
  .get('/:expenseId', async (c) =>
    c.json({ expense: await expenseDetail(c.req.param('expenseId'), c.var.user.id) }),
  )
  .get('/:expenseId/receipts', async (c) =>
    c.json({ receipts: await expenseReceipts(c.req.param('expenseId'), c.var.user.id) }),
  )
  .patch('/:expenseId', zValidator('json', expenseEdit), async (c) => {
    const revision = await editExpense(
      c.var.user.id,
      c.req.param('expenseId'),
      c.req.valid('json'),
    );
    return c.json({ revision });
  })
  .post(
    '/:expenseId/void',
    zValidator('json', z.object({ reason: optionalText(500) })),
    async (c) => {
      await voidExpense(c.var.user.id, c.req.param('expenseId'), c.req.valid('json').reason);
      return c.body(null, 204);
    },
  )
  .put(
    '/:expenseId/category-detail',
    zValidator('json', z.object({ detail: optionalText(60) })),
    async (c) => {
      await setCategoryDetail(c.var.user.id, c.req.param('expenseId'), c.req.valid('json').detail);
      return c.body(null, 204);
    },
  )
  .put(
    '/:expenseId/collector',
    zValidator('json', z.object({ collectorId: id.nullable() })),
    async (c) => {
      await setBillCollector(
        c.var.user.id,
        c.req.param('expenseId'),
        c.req.valid('json').collectorId,
      );
      return c.body(null, 204);
    },
  )
  .post(
    '/:expenseId/bill-payment',
    zValidator('json', z.object({ payers: z.array(contribution).min(1).max(50) })),
    async (c) => {
      await recordBillPayment(c.var.user.id, c.req.param('expenseId'), c.req.valid('json').payers);
      return c.body(null, 204);
    },
  );
