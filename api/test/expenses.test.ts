import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { todayIn } from '../src/lib/time.ts';

import { call, join, newApartment, testUser, type TestUser } from './helpers.ts';

// The apartment's own date, so the month never differs from the server's near midnight.
const today = todayIn('Asia/Karachi');

async function flatOfThree() {
  const anas = await testUser('Anas');
  const zubair = await testUser('Zubair');
  const ajmal = await testUser('Ajmal');
  const flat = await newApartment(anas);
  await join(anas, flat, zubair);
  await join(anas, flat, ajmal);
  return { anas, zubair, ajmal, flat, all: [anas, zubair, ajmal] };
}

const equally = (people: TestUser[]) => people.map((p) => ({ userId: p.id }));

function expense(payer: TestUser | null, people: TestUser[], amountMinor: number, extra = {}) {
  return {
    title: 'Groceries',
    amountMinor,
    expenseDate: today,
    splitMethod: 'equal',
    participants: equally(people),
    payers: payer ? [{ userId: payer.id, amountMinor }] : [],
    ...extra,
  };
}

const balanceWith = async (user: TestUser, flat: string, other: TestUser) =>
  (
    (await call(user, 'GET', `/v1/apartments/${flat}/balances`)).json.balances as {
      counterpartyId: string;
      provisionalMinor: number;
    }[]
  ).find((b) => b.counterpartyId === other.id)?.provisionalMinor ?? 0;

describe('expenses', () => {
  it('posts an equal split and derives balances (SRS 5.2)', async () => {
    const { anas, zubair, ajmal, flat, all } = await flatOfThree();
    const posted = await call(
      anas,
      'POST',
      `/v1/apartments/${flat}/expenses`,
      expense(anas, all, 100_000),
    );
    expect(posted.status).toBe(201);

    const owed = [await balanceWith(zubair, flat, anas), await balanceWith(ajmal, flat, anas)];
    // Rs 1,000.00 three ways: 333.34, 333.33, 333.33; the extra paisa follows id order.
    const first = all.map((p) => p.id).toSorted((a, b) => (a < b ? -1 : 1))[0];
    const share = (person: TestUser) => (person.id === first ? 33_334 : 33_333);
    expect(owed).toEqual([share(zubair), share(ajmal)]);
    expect(await balanceWith(anas, flat, zubair)).toBe(-(await balanceWith(zubair, flat, anas)));

    const { json } = await call(zubair, 'GET', `/v1/expenses/${posted.json.id}`);
    expect(json.expense).toMatchObject({
      status: 'provisional',
      revision: 1,
      splitMethod: 'equal',
    });
    expect(
      json.expense.splits.reduce((t: number, s: { amountMinor: number }) => t + s.amountMinor, 0),
    ).toBe(100_000);
    expect(json.expense.history[0].action).toBe('created');
    // The window closes at a local midnight in Karachi (UTC+5).
    expect(json.expense.finalizeAfter).toMatch(/T19:00:00.000Z$/);

    const told = await env.DB.prepare(
      `select count(*) n from notifications where type = 'expense.created'`,
    ).first<number>('n');
    expect(told).toBe(2);
  });

  it('returns the first expense for a retried submission', async () => {
    const { anas, flat, all } = await flatOfThree();
    const body = expense(anas, all, 3_000, { clientRequestId: 'retry-1' });
    const first = await call(anas, 'POST', `/v1/apartments/${flat}/expenses`, body);
    const second = await call(anas, 'POST', `/v1/apartments/${flat}/expenses`, body);
    expect(second.json.id).toBe(first.json.id);
    const count = await env.DB.prepare('select count(*) n from expenses where apartment_id = ?')
      .bind(flat)
      .first<number>('n');
    expect(count).toBe(1);
  });

  it('edits into a new revision and voids, reversing charges', async () => {
    const { anas, zubair, ajmal, flat, all } = await flatOfThree();
    const id = (
      await call(anas, 'POST', `/v1/apartments/${flat}/expenses`, expense(anas, all, 3_000))
    ).json.id;
    expect(await balanceWith(zubair, flat, anas)).toBe(1_000);

    const edit = {
      ...expense(anas, [anas, zubair], 4_000),
      expectedRevision: 1,
      reason: 'Ajmal was away',
    };
    const edited = await call(anas, 'PATCH', `/v1/expenses/${id}`, edit);
    expect(edited.json.revision).toBe(2);
    expect(await balanceWith(zubair, flat, anas)).toBe(2_000);
    expect(await balanceWith(ajmal, flat, anas)).toBe(0);

    // An edit based on revision 1 no longer applies.
    const stale = await call(anas, 'PATCH', `/v1/expenses/${id}`, {
      ...edit,
      amountMinor: 5_000,
      payers: [{ userId: anas.id, amountMinor: 5_000 }],
    });
    expect(stale.json.error).toBe('expense_changed');
    // Only the author or an admin edits.
    expect((await call(zubair, 'POST', `/v1/expenses/${id}/void`, {})).json.error).toBe(
      'not_allowed_to_edit_expense',
    );

    expect(
      (await call(anas, 'POST', `/v1/expenses/${id}/void`, { reason: 'Duplicate' })).status,
    ).toBe(204);
    expect(await balanceWith(zubair, flat, anas)).toBe(0);
    const kinds = await env.DB.prepare(
      'select kind, count(*) n from ledger_entries where expense_id = ? group by kind order by kind',
    )
      .bind(id)
      .all();
    expect(kinds.results).toEqual([
      { kind: 'charge', n: 3 },
      { kind: 'charge_reversal', n: 3 },
    ]);
    await expect(
      env.DB.prepare('update ledger_entries set amount_minor = 1').run(),
    ).rejects.toThrow(/immutable_record/);
  });

  it('records who paid a bill added as unpaid', async () => {
    const { anas, zubair, ajmal, flat, all } = await flatOfThree();
    const bill = expense(null, all, 9_000, { title: 'Electricity', collectorId: zubair.id });
    const id = (await call(anas, 'POST', `/v1/apartments/${flat}/expenses`, bill)).json.id;
    expect(await balanceWith(ajmal, flat, zubair)).toBe(0);
    const asked = await env.DB.prepare(
      `select user_id from notifications where type = 'expense.collector_set'`,
    ).first<string>('user_id');
    expect(asked).toBe(zubair.id);

    const unpaid = await call(
      ajmal,
      'GET',
      `/v1/apartments/${flat}/expenses?from=${today.slice(0, 8)}01&to=2999-01-01&status=unpaid`,
    );
    expect(unpaid.json.expenses).toEqual([
      expect.objectContaining({ id, myPositionMinor: null, myOpenMinor: null }),
    ]);

    await call(zubair, 'POST', `/v1/expenses/${id}/bill-payment`, {
      payers: [{ userId: zubair.id, amountMinor: 9_000 }],
    });
    expect(await balanceWith(ajmal, flat, zubair)).toBe(3_000);
    const detail = (await call(ajmal, 'GET', `/v1/expenses/${id}`)).json.expense;
    expect(detail).toMatchObject({ paidStatus: 'paid', revision: 2, collectorId: zubair.id });
    expect(
      (
        await call(zubair, 'POST', `/v1/expenses/${id}/bill-payment`, {
          payers: [{ userId: zubair.id, amountMinor: 9_000 }],
        })
      ).json.error,
    ).toBe('expense_not_unpaid');
  });

  it('enforces permissions and membership', async () => {
    const { anas, zubair, flat, all } = await flatOfThree();
    const stranger = await testUser('Stranger');
    expect(
      (
        await call(
          anas,
          'POST',
          `/v1/apartments/${flat}/expenses`,
          expense(anas, [anas, stranger], 1_000),
        )
      ).json.error,
    ).toBe('participant_not_member');
    expect(
      (
        await call(
          stranger,
          'POST',
          `/v1/apartments/${flat}/expenses`,
          expense(stranger, [stranger], 1_000),
        )
      ).status,
    ).toBe(403);
    await call(anas, 'PATCH', `/v1/apartments/${flat}/members/${zubair.id}`, {
      canAddExpense: false,
    });
    expect(
      (await call(zubair, 'POST', `/v1/apartments/${flat}/expenses`, expense(zubair, all, 1_000)))
        .json.error,
    ).toBe('not_allowed_to_add_expense');
    const id = (
      await call(anas, 'POST', `/v1/apartments/${flat}/expenses`, expense(anas, all, 1_000))
    ).json.id;
    expect((await call(stranger, 'GET', `/v1/expenses/${id}`)).status).toBe(404);
    const split = await call(anas, 'POST', `/v1/apartments/${flat}/expenses`, {
      ...expense(anas, [], 1_000),
      splitMethod: 'percentage',
      participants: [
        { userId: anas.id, basisPoints: 5_000 },
        { userId: zubair.id, basisPoints: 4_000 },
      ],
    });
    expect(split.json.error).toBe('percentages_must_total_100');
  });

  it('searches, pages and reports positions, pairs and months', async () => {
    const { anas, zubair, ajmal, flat, all } = await flatOfThree();
    await call(
      anas,
      'POST',
      `/v1/apartments/${flat}/expenses`,
      expense(anas, all, 3_000, { title: 'Milk 100%' }),
    );
    await call(
      zubair,
      'POST',
      `/v1/apartments/${flat}/expenses`,
      expense(zubair, [anas, zubair], 2_000, { title: 'Gas' }),
    );
    const from = `${today.slice(0, 8)}01`;
    const list = async (query: string) =>
      (
        await call(
          anas,
          'GET',
          `/v1/apartments/${flat}/expenses?from=${from}&to=2999-01-01${query}`,
        )
      ).json.expenses;

    const everything = await list('');
    expect(everything.map((e: { title: string }) => e.title).toSorted()).toEqual([
      'Gas',
      'Milk 100%',
    ]);
    const milk = everything.find((e: { title: string }) => e.title.startsWith('Milk'));
    expect(milk).toMatchObject({ myPositionMinor: 2_000, myOpenMinor: 2_000 });
    // A % in the search is literal.
    expect((await list('&q=100%25')).map((e: { title: string }) => e.title)).toEqual(['Milk 100%']);
    expect(await list('&q=50%25')).toEqual([]);
    expect((await list(`&memberId=${ajmal.id}`)).length).toBe(1);

    const pair = (await call(anas, 'GET', `/v1/apartments/${flat}/pair-balances`)).json.balances;
    const withZubair = pair.find((p: { counterpartyId: string }) => p.counterpartyId === zubair.id);
    expect(withZubair).toMatchObject({
      owe: { provisionalMinor: 1_000 },
      owed: { provisionalMinor: 1_000 },
    });

    const pairExpenses = (
      await call(anas, 'GET', `/v1/apartments/${flat}/pairs/${zubair.id}/expenses`)
    ).json.expenses;
    expect(pairExpenses).toHaveLength(2);
    const obligations = (
      await call(anas, 'GET', `/v1/apartments/${flat}/pairs/${zubair.id}/obligations`)
    ).json.obligations;
    expect(
      obligations
        .map((o: { direction: string; amountMinor: number; coveredMinor: number }) => [
          o.direction,
          o.amountMinor,
          o.coveredMinor,
        ])
        .toSorted(),
    ).toEqual([
      ['owe', 1_000, 0],
      ['owed', 1_000, 0],
    ]);

    expect(
      (await call(anas, 'GET', `/v1/apartments/${flat}/monthly-share?month=${from}`)).json
        .shareMinor,
    ).toBe(2_000);
    const months = (await call(anas, 'GET', `/v1/apartments/${flat}/monthly-spending?months=3`))
      .json.months;
    expect(months).toHaveLength(3);
    expect(months[2]).toMatchObject({ month: from, totalMinor: 5_000, myShareMinor: 2_000 });
  });
});
