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
  const spend = (payer: TestUser, people: TestUser[], amountMinor: number) =>
    call(payer, 'POST', `/v1/apartments/${flat}/expenses`, {
      title: 'Shared',
      amountMinor,
      expenseDate: today,
      splitMethod: 'equal',
      participants: people.map((p) => ({ userId: p.id })),
      payers: [{ userId: payer.id, amountMinor }],
    });
  // Anas paid 9,000 for all three: Zubair and Ajmal each owe him 3,000.
  await spend(anas, [anas, zubair, ajmal], 9_000);
  return { anas, zubair, ajmal, flat, spend };
}

const owes = async (user: TestUser, flat: string, other: TestUser) => {
  const balance = (
    (await call(user, 'GET', `/v1/apartments/${flat}/balances`)).json.balances as {
      counterpartyId: string;
      finalMinor: number;
      provisionalMinor: number;
    }[]
  ).find((b) => b.counterpartyId === other.id);
  return (balance?.finalMinor ?? 0) + (balance?.provisionalMinor ?? 0);
};

const pay = (from: TestUser, flat: string, to: TestUser, amountMinor: number, extra = {}) =>
  call(from, 'POST', `/v1/apartments/${flat}/payments`, {
    recipientId: to.id,
    amountMinor,
    ...extra,
  });

describe('payments', () => {
  it('records a payment against what is owed, oldest debt first', async () => {
    const { anas, zubair, flat } = await setup();
    expect((await pay(zubair, flat, anas, 3_001)).json.error).toBe('payment_exceeds_debt');
    expect((await pay(zubair, flat, zubair, 100)).json.error).toBe('cannot_pay_yourself');

    const paid = await pay(zubair, flat, anas, 1_000, {
      reference: ' TXN-1 ',
      clientRequestId: 'p-1',
    });
    expect(paid.status).toBe(201);
    expect((await pay(zubair, flat, anas, 1_000, { clientRequestId: 'p-1' })).json.id).toBe(
      paid.json.id,
    );
    expect(await owes(zubair, flat, anas)).toBe(2_000);

    const obligations = (
      await call(zubair, 'GET', `/v1/apartments/${flat}/pairs/${anas.id}/obligations`)
    ).json.obligations;
    expect(obligations).toEqual([
      expect.objectContaining({ direction: 'owe', amountMinor: 3_000, coveredMinor: 1_000 }),
    ]);
    const list = (
      await call(
        anas,
        'GET',
        `/v1/apartments/${flat}/expenses?from=${today.slice(0, 8)}01&to=2999-01-01`,
      )
    ).json.expenses;
    expect(list[0]).toMatchObject({ myPositionMinor: 6_000, myOpenMinor: 5_000 });

    const detail = (await call(anas, 'GET', `/v1/payments/${paid.json.id}`)).json;
    expect(detail.payment).toMatchObject({
      status: 'provisional',
      reference: 'TXN-1',
      amountMinor: 1_000,
    });
    const told = await env.DB.prepare(
      `select user_id from notifications where type = 'payment.recorded'`,
    ).first<string>('user_id');
    expect(told).toBe(anas.id);
    const pair = (await call(anas, 'GET', `/v1/apartments/${flat}/pairs/${zubair.id}/payments`))
      .json.payments;
    expect(pair).toHaveLength(1);
  });

  it('lets the recipient decline, which stops it counting until withdrawn', async () => {
    const { anas, zubair, flat } = await setup();
    const paymentId = (await pay(zubair, flat, anas, 1_000)).json.id;
    expect(
      (await call(zubair, 'POST', `/v1/payments/${paymentId}/decline`, { reason: 'x' })).status,
    ).toBe(404);
    const objection = await call(anas, 'POST', `/v1/payments/${paymentId}/decline`, {
      reason: 'Not received',
    });
    expect(objection.status).toBe(201);
    expect(await owes(zubair, flat, anas)).toBe(3_000);
    expect(
      (await call(anas, 'POST', `/v1/payment-objections/${objection.json.id}/withdraw`)).status,
    ).toBe(204);
    expect(await owes(zubair, flat, anas)).toBe(2_000);
    expect((await call(anas, 'GET', `/v1/payments/${paymentId}`)).json.payment.status).toBe(
      'provisional',
    );
  });

  it('lets the payer void a payment that is not final', async () => {
    const { anas, zubair, flat } = await setup();
    const paymentId = (await pay(zubair, flat, anas, 1_000)).json.id;
    expect((await call(anas, 'POST', `/v1/payments/${paymentId}/void`, {})).status).toBe(404);
    expect((await call(zubair, 'POST', `/v1/payments/${paymentId}/void`, {})).status).toBe(204);
    expect(await owes(zubair, flat, anas)).toBe(3_000);
    await env.DB.prepare(`update payments set status = 'final' where id = ?`)
      .bind((await pay(zubair, flat, anas, 500)).json.id)
      .run();
    const final = await env.DB.prepare(
      `select id from payments where status = 'final'`,
    ).first<string>('id');
    expect((await call(zubair, 'POST', `/v1/payments/${final}/void`, {})).json.error).toBe(
      'payment_final',
    );
  });

  it('settles a late objection with an adjustment', async () => {
    const { anas, zubair, flat } = await setup();
    const paymentId = (await pay(zubair, flat, anas, 1_000)).json.id;
    await env.DB.prepare(
      `update payments set finalize_after = '2000-01-01T00:00:00.000Z' where id = ?`,
    )
      .bind(paymentId)
      .run();
    const objectionId = (
      await call(anas, 'POST', `/v1/payments/${paymentId}/decline`, { reason: 'Never arrived' })
    ).json.id;
    // Late: it still counts until an adjustment says otherwise.
    expect(await owes(zubair, flat, anas)).toBe(2_000);
    const adjust = (actor: TestUser) =>
      call(actor, 'POST', `/v1/apartments/${flat}/adjustments`, {
        debtorId: zubair.id,
        creditorId: anas.id,
        amountMinor: 1_000,
        reason: 'Payment did not arrive',
        paymentDisputeId: objectionId,
      });
    expect((await adjust(anas)).json.error).toBe('not_allowed_to_adjust');
    expect((await adjust(zubair)).status).toBe(201);
    expect(await owes(zubair, flat, anas)).toBe(3_000);
    const detail = (await call(anas, 'GET', `/v1/payments/${paymentId}`)).json;
    expect(detail.objections[0]).toMatchObject({
      isLate: true,
      state: 'resolved',
      resolution: 'adjusted',
    });
  });

  it('nets two members off against each other', async () => {
    const { anas, zubair, ajmal, flat, spend } = await setup();
    expect(
      (await call(zubair, 'POST', `/v1/apartments/${flat}/offsets`, { counterpartyId: ajmal.id }))
        .json.error,
    ).toBe('nothing_to_offset');
    // Zubair pays 2,000 for himself and Anas: Anas owes Zubair 1,000.
    await spend(zubair, [anas, zubair], 2_000);
    const offset = await call(zubair, 'POST', `/v1/apartments/${flat}/offsets`, {
      counterpartyId: anas.id,
    });
    expect(offset.status).toBe(201);
    expect(await owes(zubair, flat, anas)).toBe(2_000);
    expect(await owes(anas, flat, zubair)).toBe(-2_000);
    const told = await env.DB.prepare(
      `select user_id, record_id from notifications where type = 'offset.netted_off'`,
    ).all();
    expect(told.results).toEqual([{ user_id: anas.id, record_id: zubair.id }]);
  });
});
