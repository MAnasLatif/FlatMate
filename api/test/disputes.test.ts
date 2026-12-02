import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { todayIn } from '../src/lib/time.ts';
import { call, join, newApartment, testUser, type TestUser } from './helpers.ts';

const today = todayIn('Asia/Karachi');

async function setup() {
  const anas = await testUser('Anas');
  const zubair = await testUser('Zubair');
  const ajmal = await testUser('Ajmal');
  const flat = await newApartment(anas);
  await join(anas, flat, zubair);
  await join(anas, flat, ajmal);
  // Zubair pays 9,000 for all three, so each owes 3,000.
  const expenseId = (
    await call(zubair, 'POST', `/v1/apartments/${flat}/expenses`, {
      title: 'Internet',
      amountMinor: 9_000,
      expenseDate: today,
      splitMethod: 'equal',
      participants: [anas, zubair, ajmal].map((p) => ({ userId: p.id })),
      payers: [{ userId: zubair.id, amountMinor: 9_000 }],
    })
  ).json.id as string;
  return { anas, zubair, ajmal, flat, expenseId };
}

const owes = async (user: TestUser, flat: string, other: TestUser, state = 'provisionalMinor') =>
  (
    (await call(user, 'GET', `/v1/apartments/${flat}/balances`)).json.balances as Record<
      string,
      number | string
    >[]
  ).find((b) => b.counterpartyId === other.id)?.[state] ?? 0;

describe('disputes', () => {
  it('holds the expense, and accepting applies the proposal as a new revision', async () => {
    const { anas, zubair, ajmal, flat, expenseId } = await setup();
    const raised = await call(ajmal, 'POST', `/v1/expenses/${expenseId}/disputes`, {
      kind: 'adjustment',
      reason: 'I was away half the month',
      proposedShareMinor: 1_000,
      clientRequestId: 'd-1',
    });
    expect(raised.status).toBe(201);
    // Retried: the same dispute.
    const again = await call(ajmal, 'POST', `/v1/expenses/${expenseId}/disputes`, {
      kind: 'adjustment',
      reason: 'I was away half the month',
      proposedShareMinor: 1_000,
      clientRequestId: 'd-1',
    });
    expect(again.json.id).toBe(raised.json.id);

    // Held: the whole expense counts as disputed, not payable.
    expect(await owes(ajmal, flat, zubair, 'disputedMinor')).toBe(3_000);
    expect(await owes(ajmal, flat, zubair)).toBe(0);
    // Nobody edits a held expense.
    expect((await call(zubair, 'POST', `/v1/expenses/${expenseId}/void`, {})).json.error).toBe(
      'expense_disputed',
    );
    // Only the expense's author answers.
    expect(
      (await call(anas, 'POST', `/v1/disputes/${raised.json.id}/response`, { accept: true })).json
        .error,
    ).toBe('not_expense_creator');

    expect(
      (await call(zubair, 'POST', `/v1/disputes/${raised.json.id}/response`, { accept: true }))
        .status,
    ).toBe(204);
    // Ajmal now owes 1,000; Anas takes 4,000 of the remaining 8,000 split as before.
    expect(await owes(ajmal, flat, zubair)).toBe(1_000);
    expect(await owes(anas, flat, zubair)).toBe(4_000);
    const detail = (await call(ajmal, 'GET', `/v1/disputes/${raised.json.id}`)).json;
    expect(detail.dispute).toMatchObject({ state: 'resolved', resolution: 'adjusted' });
    expect(detail.events.map((e: { action: string }) => e.action)).toEqual(['raised', 'accepted']);
    const expense = (await call(ajmal, 'GET', `/v1/expenses/${expenseId}`)).json.expense;
    expect(expense).toMatchObject({ revision: 2, status: 'provisional', splitMethod: 'fixed' });
  });

  it('escalates a rejection to an admin who is neither side', async () => {
    const { anas, zubair, ajmal, flat, expenseId } = await setup();
    const disputeId = (
      await call(ajmal, 'POST', `/v1/expenses/${expenseId}/disputes`, {
        kind: 'decline',
        reason: 'Not mine',
      })
    ).json.id;
    expect(
      (await call(zubair, 'POST', `/v1/disputes/${disputeId}/response`, { accept: false })).json
        .error,
    ).toBe('message_required');
    await call(zubair, 'POST', `/v1/disputes/${disputeId}/response`, {
      accept: false,
      message: 'You used it',
    });
    expect(
      (
        await call(ajmal, 'POST', `/v1/disputes/${disputeId}/decision`, {
          apply: true,
          message: 'x',
        })
      ).json.error,
    ).toBe('not_allowed_to_decide');

    await call(anas, 'POST', `/v1/disputes/${disputeId}/decision`, {
      apply: false,
      message: 'The bill stands',
    });
    expect(await owes(ajmal, flat, zubair)).toBe(3_000);
    const after = (await call(anas, 'GET', `/v1/expenses/${expenseId}/disputes`)).json.disputes;
    expect(after[0]).toMatchObject({ state: 'resolved', resolution: 'upheld' });
    const told = await env.DB.prepare(
      `select count(*) n from notifications where type = 'expense.dispute_decided'`,
    ).first<number>('n');
    expect(told).toBe(2);
  });

  it('lets the raiser withdraw, restoring the window', async () => {
    const { zubair, ajmal, flat, expenseId } = await setup();
    const before = (await call(ajmal, 'GET', `/v1/expenses/${expenseId}`)).json.expense
      .finalizeAfter;
    const disputeId = (
      await call(ajmal, 'POST', `/v1/expenses/${expenseId}/disputes`, {
        kind: 'decline',
        reason: 'Not mine',
      })
    ).json.id;
    expect((await call(zubair, 'POST', `/v1/disputes/${disputeId}/withdraw`)).json.error).toBe(
      'not_dispute_raiser',
    );
    expect((await call(ajmal, 'POST', `/v1/disputes/${disputeId}/withdraw`)).status).toBe(204);
    const expense = (await call(ajmal, 'GET', `/v1/expenses/${expenseId}`)).json.expense;
    expect(expense.status).toBe('provisional');
    // The window resumes with the time it had left, ending at a local midnight again.
    expect(expense.finalizeAfter >= before).toBe(true);
    expect(expense.finalizeAfter.endsWith('T19:00:00.000Z')).toBe(true);
    expect(await owes(ajmal, flat, zubair)).toBe(3_000);
  });

  it('refuses disputes that cannot stand', async () => {
    const { anas, zubair, expenseId } = await setup();
    const raise = (user: TestUser, body: object) =>
      call(user, 'POST', `/v1/expenses/${expenseId}/disputes`, body);
    expect((await raise(zubair, { kind: 'decline', reason: 'x' })).json.error).toBe(
      'cannot_dispute_own_expense',
    );
    expect(
      (await raise(anas, { kind: 'adjustment', reason: 'x', proposedShareMinor: 3_000 })).json
        .error,
    ).toBe('proposal_matches_share');
    expect(
      (await raise(anas, { kind: 'adjustment', reason: 'x', proposedShareMinor: 9_001 })).json
        .error,
    ).toBe('invalid_proposed_share');
    expect((await raise(anas, { kind: 'decline', reason: '  ' })).json.error).toBe(
      'reason_required',
    );
  });

  it('manages categories, keeping Other fixed', async () => {
    const { anas, zubair, flat } = await setup();
    const created = await call(anas, 'POST', `/v1/apartments/${flat}/categories`, {
      name: 'Utilities',
    });
    expect(created.status).toBe(201);
    expect(
      (await call(zubair, 'POST', `/v1/apartments/${flat}/categories`, { name: 'Mine' })).json
        .error,
    ).toBe('not_admin');
    expect(
      (await call(anas, 'POST', `/v1/apartments/${flat}/categories`, { name: 'utilities' })).json
        .error,
    ).toBe('already_exists');
    const list = (await call(zubair, 'GET', `/v1/apartments/${flat}/categories`)).json.categories;
    const other = list.find((c: { name: string }) => c.name === 'Other');
    expect(
      (await call(anas, 'PATCH', `/v1/apartments/${flat}/categories/${other.id}`, { name: 'Misc' }))
        .json.error,
    ).toBe('category_fixed');
    await call(anas, 'PATCH', `/v1/apartments/${flat}/categories/${created.json.id}`, {
      name: 'Bills',
    });
    await call(anas, 'DELETE', `/v1/apartments/${flat}/categories/${created.json.id}`);
    const names = (
      await call(zubair, 'GET', `/v1/apartments/${flat}/categories`)
    ).json.categories.map((c: { name: string }) => c.name);
    expect(names).toEqual(['Cleaning', 'Groceries', 'Household', 'Maintenance', 'Other']);
  });
});
