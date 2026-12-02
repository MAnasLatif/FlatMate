import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { todayIn } from '../src/lib/time.ts';
import { call, join, newApartment, testUser, type TestUser } from './helpers.ts';

const net = async (user: TestUser, flat: string, other: TestUser) => {
  const b = (
    (await call(user, 'GET', `/v1/apartments/${flat}/balances`)).json.balances as {
      counterpartyId: string;
      finalMinor: number;
    }[]
  ).find((x) => x.counterpartyId === other.id);
  return b?.finalMinor ?? 0;
};

describe('deposits', () => {
  it('records shares, takes one over, returns it with a deduction, and undoes the latest', async () => {
    const anas = await testUser('Anas');
    const zubair = await testUser('Zubair');
    const flat = await newApartment(anas);
    await join(anas, flat, zubair);

    // Anas paid a 40,000 deposit; half of it is Zubair's share.
    const recorded = await call(anas, 'POST', `/v1/apartments/${flat}/deposits`, {
      title: 'Flat deposit',
      amountMinor: 40_000,
      paidOn: todayIn('Asia/Karachi'),
      payers: [{ userId: anas.id, amountMinor: 40_000 }],
      splitMethod: 'equal',
      participants: [{ userId: anas.id }, { userId: zubair.id }],
      clientRequestId: 'dep-1',
    });
    expect(recorded.status).toBe(201);
    const depositId = recorded.json.id;
    expect(await net(zubair, flat, anas)).toBe(20_000);
    expect((await call(zubair, 'POST', `/v1/apartments/${flat}/deposits`, {})).json.error).toBe(
      'not_admin',
    );

    // The landlord returns 36,000 to Anas after a 4,000 deduction shared by both.
    const returned = await call(anas, 'POST', `/v1/deposits/${depositId}/return`, {
      receivedBy: anas.id,
      refundedMinor: 36_000,
      deductions: [{ amountMinor: 4_000, reason: 'Repainting' }],
    });
    expect(returned.status).toBe(201);
    // Anas now owes Zubair his 18,000 back, which nets against the 20,000.
    expect(await net(zubair, flat, anas)).toBe(2_000);

    const [deposit] = (await call(zubair, 'GET', `/v1/apartments/${flat}/deposits`)).json.deposits;
    expect(deposit.actions.map((a: { kind: string }) => a.kind)).toEqual(['recorded', 'returned']);
    expect(deposit.actions[1].deductions).toEqual([{ amountMinor: 4_000, reason: 'Repainting' }]);
    const held = deposit.entries.reduce(
      (sum: number, e: { amountMinor: number }) => sum + e.amountMinor,
      0,
    );
    expect(held).toBe(0);

    // Only the latest action can be undone.
    expect(
      (await call(anas, 'POST', `/v1/deposit-actions/${deposit.actions[0].id}/undo`, {})).json
        .error,
    ).toBe('not_latest_action');
    expect(
      (await call(anas, 'POST', `/v1/deposit-actions/${deposit.actions[1].id}/undo`, {})).status,
    ).toBe(201);
    expect(await net(zubair, flat, anas)).toBe(20_000);

    const told = await env.DB.prepare(
      `select type from notifications where user_id = ? and type like 'deposit.%' order by created_at`,
    )
      .bind(zubair.id)
      .all<{ type: string }>();
    expect(told.results.map((r) => r.type)).toEqual([
      'deposit.recorded',
      'deposit.returned',
      'deposit.undone',
    ]);
  });

  it('moves part of a share to someone else', async () => {
    const anas = await testUser('Anas');
    const zubair = await testUser('Zubair');
    const ajmal = await testUser('Ajmal');
    const flat = await newApartment(anas);
    await join(anas, flat, zubair);
    await join(anas, flat, ajmal);
    const depositId = (
      await call(anas, 'POST', `/v1/apartments/${flat}/deposits`, {
        title: 'Deposit',
        amountMinor: 20_000,
        paidOn: todayIn('Asia/Karachi'),
        payers: [{ userId: zubair.id, amountMinor: 20_000 }],
        splitMethod: 'fixed',
        participants: [{ userId: zubair.id, amountMinor: 20_000 }],
      })
    ).json.id;
    const over = (amountMinor: number) =>
      call(anas, 'POST', `/v1/deposits/${depositId}/takeover`, {
        fromId: zubair.id,
        toId: ajmal.id,
        amountMinor,
      });
    expect((await over(20_001)).json.error).toBe('more_than_share');
    expect((await over(5_000)).status).toBe(201);
    expect(await net(ajmal, flat, zubair)).toBe(5_000);
  });
});
