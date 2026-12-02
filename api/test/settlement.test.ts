import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { closePeriod, duePeriods } from '../src/settlement/service.ts';
import { todayIn } from '../src/lib/time.ts';
import { call, join, newApartment, testUser, type TestUser } from './helpers.ts';

const today = todayIn('Asia/Karachi');

async function trio() {
  const anas = await testUser('Anas');
  const zubair = await testUser('Zubair');
  const ajmal = await testUser('Ajmal');
  const flat = await newApartment(anas);
  await join(anas, flat, zubair);
  await join(anas, flat, ajmal);
  const spend = (payer: TestUser, people: TestUser[], amountMinor: number) =>
    call(payer, 'POST', `/v1/apartments/${flat}/expenses`, {
      title: 'Shared',
      amountMinor,
      expenseDate: today,
      splitMethod: 'equal',
      participants: people.map((p) => ({ userId: p.id })),
      payers: [{ userId: payer.id, amountMinor }],
    });
  return { anas, zubair, ajmal, flat, spend };
}

const net = async (user: TestUser, flat: string, other: TestUser) => {
  const b = (
    (await call(user, 'GET', `/v1/apartments/${flat}/balances`)).json.balances as {
      counterpartyId: string;
      finalMinor: number;
      provisionalMinor: number;
    }[]
  ).find((x) => x.counterpartyId === other.id);
  return (b?.finalMinor ?? 0) + (b?.provisionalMinor ?? 0);
};

describe('debt simplification', () => {
  it('replaces A→B→C with A→C once all three accept', async () => {
    const { anas, zubair, ajmal, flat, spend } = await trio();
    // Zubair owes Anas 1,000 (Anas paid for both); Ajmal owes Zubair 1,000.
    await spend(anas, [anas, zubair], 2_000);
    await spend(zubair, [zubair, ajmal], 2_000);
    const suggested = (
      await call(ajmal, 'GET', `/v1/apartments/${flat}/debt-transfers/suggestions`)
    ).json.suggestions;
    expect(suggested).toEqual([
      { debtorId: ajmal.id, middleId: zubair.id, creditorId: anas.id, amountMinor: 1_000 },
    ]);

    const proposed = await call(ajmal, 'POST', `/v1/apartments/${flat}/debt-transfers`, {
      ...suggested[0],
      clientRequestId: 't-1',
    });
    expect(proposed.status).toBe(201);
    expect(
      (await call(ajmal, 'GET', `/v1/apartments/${flat}/debt-transfers/suggestions`)).json
        .suggestions,
    ).toEqual([]);
    expect(
      (
        await call(zubair, 'POST', `/v1/debt-transfers/${proposed.json.id}/answer`, {
          accept: true,
        })
      ).json.state,
    ).toBe('proposed');
    expect(
      (await call(anas, 'POST', `/v1/debt-transfers/${proposed.json.id}/answer`, { accept: true }))
        .json.state,
    ).toBe('applied');

    expect(await net(ajmal, flat, anas)).toBe(1_000);
    expect(await net(ajmal, flat, zubair)).toBe(0);
    expect(await net(zubair, flat, anas)).toBe(0);
    const obligations = (
      await call(ajmal, 'GET', `/v1/apartments/${flat}/pairs/${anas.id}/obligations`)
    ).json.obligations;
    expect(obligations[0]).toMatchObject({
      source: 'simplification',
      title: 'Debts simplified through Zubair',
    });
    const list = (await call(anas, 'GET', `/v1/apartments/${flat}/debt-transfers`)).json.transfers;
    expect(list[0]).toMatchObject({ state: 'applied' });
    expect(list[0].answers).toHaveLength(3);
  });

  it('declines when anyone says no', async () => {
    const { anas, zubair, ajmal, flat, spend } = await trio();
    await spend(anas, [anas, zubair], 2_000);
    await spend(zubair, [zubair, ajmal], 2_000);
    const step = {
      debtorId: ajmal.id,
      middleId: zubair.id,
      creditorId: anas.id,
      amountMinor: 1_000,
    };
    const transferId = (await call(ajmal, 'POST', `/v1/apartments/${flat}/debt-transfers`, step))
      .json.id;
    expect(
      (await call(ajmal, 'POST', `/v1/apartments/${flat}/debt-transfers`, step)).json.error,
    ).toBe('transfer_already_proposed');
    expect(
      (await call(anas, 'POST', `/v1/debt-transfers/${transferId}/answer`, { accept: false })).json
        .state,
    ).toBe('declined');
    expect(await net(ajmal, flat, zubair)).toBe(1_000);
  });
});

describe('settlement', () => {
  it('closes a period with a snapshot and opens the next', async () => {
    const { anas, zubair, flat, spend } = await trio();
    await spend(anas, [anas, zubair], 2_000);
    const preview = (await call(zubair, 'GET', `/v1/apartments/${flat}/settlement`)).json;
    expect(preview.rows).toEqual([
      expect.objectContaining({ counterpartyId: anas.id, oweMinor: 1_000, owedMinor: 0 }),
    ]);

    // Pretend the period ended yesterday.
    const daysAgo = (days: number) =>
      new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    await env.DB.prepare(`update settlement_periods set starts_on = ?, ends_on = ? where id = ?`)
      .bind(daysAgo(40), daysAgo(2), preview.period.id)
      .run();
    expect(await duePeriods()).toContain(preview.period.id);
    expect(await closePeriod(preview.period.id)).toBe(true);
    expect(await closePeriod(preview.period.id)).toBe(false);

    const closed = (await call(zubair, 'GET', `/v1/apartments/${flat}/periods/closed`)).json
      .periods;
    expect(closed).toHaveLength(1);
    expect(closed[0].balances).toHaveLength(1);
    expect(Math.abs(closed[0].balances[0].provisionalMinor)).toBe(1_000);
    // Nothing is zeroed: the debt carries on.
    expect(await net(zubair, flat, anas)).toBe(1_000);
    const told = await env.DB.prepare(
      `select count(*) n from notifications where type = 'settlement_period.closed'`,
    ).first<number>('n');
    expect(told).toBe(3);

    const statement = (
      await call(zubair, 'GET', `/v1/apartments/${flat}/periods/${preview.period.id}/statement`)
    ).json;
    expect(statement.people).toEqual([
      expect.objectContaining({ personId: anas.id, closingMinor: expect.any(Number) }),
    ]);
    expect(
      (await call(zubair, 'GET', `/v1/apartments/${flat}/periods/${preview.period.id}/report`)).json
        .error,
    ).toBe('not_admin');
    const report = (
      await call(anas, 'GET', `/v1/apartments/${flat}/periods/${preview.period.id}/report`)
    ).json;
    expect(
      report.members
        .map((m: { personId: string }) => m.personId)
        .toSorted((a: string, b: string) => (a < b ? -1 : 1)),
    ).toEqual([anas.id, zubair.id].toSorted((a, b) => (a < b ? -1 : 1)));
  });
});

describe('leaving', () => {
  it('keeps what was owed at the moment someone leaves', async () => {
    const { anas, zubair, ajmal, flat, spend } = await trio();
    await spend(anas, [anas, zubair], 2_000);
    expect((await call(anas, 'POST', `/v1/apartments/${flat}/leave`)).json.error).toBe(
      'last_admin',
    );
    expect(
      (await call(anas, 'DELETE', `/v1/apartments/${flat}/members/${anas.id}`)).json.error,
    ).toBe('use_leave');
    expect((await call(zubair, 'POST', `/v1/apartments/${flat}/leave`)).status).toBe(204);
    const exits = (await call(zubair, 'GET', '/v1/me/exits')).json.exits;
    expect(exits[0]).toMatchObject({ reason: 'left', apartmentName: 'Flat 4B' });
    expect(exits[0].balances).toEqual([
      { counterpartyId: anas.id, payableMinor: 1_000, heldMinor: 0 },
    ]);
    // A former member still pays what they owe.
    expect(
      (
        await call(zubair, 'POST', `/v1/apartments/${flat}/payments`, {
          recipientId: anas.id,
          amountMinor: 1_000,
        })
      ).status,
    ).toBe(201);

    expect((await call(anas, 'DELETE', `/v1/apartments/${flat}/members/${ajmal.id}`)).status).toBe(
      204,
    );
    const told = await env.DB.prepare(
      `select type from notifications where user_id = ? and type like 'member.%'`,
    )
      .bind(ajmal.id)
      .first<string>('type');
    expect(told).toBe('member.you_were_removed');
  });
});
