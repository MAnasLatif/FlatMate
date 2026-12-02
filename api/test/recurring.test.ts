import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { addDays, todayIn } from '../src/lib/time.ts';
import {
  chargeNextPeriod,
  dueTemplates,
  followingBillDate,
  roomPeriodOf,
} from '../src/recurring/service.ts';
import { call, join, newApartment, testUser } from './helpers.ts';

const today = todayIn('Asia/Karachi');

async function setup() {
  const anas = await testUser('Anas');
  const zubair = await testUser('Zubair');
  const flat = await newApartment(anas);
  await join(anas, flat, zubair);
  return { anas, zubair, flat };
}

describe('schedule', () => {
  it('keeps monthly bills on their day, clamped to short months', () => {
    expect(followingBillDate('2026-01-31', 'month', 1, 31)).toBe('2026-02-28');
    expect(followingBillDate('2026-02-28', 'month', 1, 31)).toBe('2026-03-31');
    expect(followingBillDate('2026-03-05', 'week', 2, null)).toBe('2026-03-19');
    expect(roomPeriodOf('2026-03-01', 'month', 1, 1, 'arrears')).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(roomPeriodOf('2026-03-01', 'month', 1, 1, 'advance')).toEqual({
      from: '2026-03-01',
      to: '2026-03-31',
    });
  });
});

describe('rooms', () => {
  it('splits by room weight and days lived', async () => {
    const { anas, zubair, flat } = await setup();
    const big = (
      await call(anas, 'POST', `/v1/apartments/${flat}/rooms`, { name: 'Big', weight: 2 })
    ).json.id;
    const small = (
      await call(anas, 'POST', `/v1/apartments/${flat}/rooms`, { name: 'Small', weight: 1 })
    ).json.id;
    expect(
      (await call(anas, 'POST', `/v1/apartments/${flat}/rooms`, { name: 'big', weight: 1 })).json
        .error,
    ).toBe('room_name_taken');
    expect(
      (await call(zubair, 'POST', `/v1/apartments/${flat}/rooms`, { name: 'Mine', weight: 1 })).json
        .error,
    ).toBe('admin_required');
    await call(anas, 'POST', `/v1/apartments/${flat}/rooms/${big}/occupants`, {
      userId: anas.id,
      startsOn: '2026-01-01',
    });
    await call(anas, 'POST', `/v1/apartments/${flat}/rooms/${small}/occupants`, {
      userId: zubair.id,
      startsOn: '2026-01-01',
    });
    const overlap = await call(anas, 'POST', `/v1/apartments/${flat}/rooms/${small}/occupants`, {
      userId: anas.id,
      startsOn: '2026-02-01',
    });
    expect(overlap.json.error).toBe('occupancy_overlaps');

    const shares = (
      await call(
        zubair,
        'GET',
        `/v1/apartments/${flat}/room-split?amountMinor=30001&from=2026-03-01&to=2026-03-31`,
      )
    ).json.shares;
    const byUser = Object.fromEntries(
      shares.map((s: { userId: string; amountMinor: number }) => [s.userId, s.amountMinor]),
    );
    // Weights 2 and 1: 20,000.67 and 10,000.33; the leftover unit goes to the larger remainder.
    expect(byUser[anas.id]).toBe(20_001);
    expect(byUser[zubair.id]).toBe(10_000);
    expect((await call(anas, 'DELETE', `/v1/apartments/${flat}/rooms/${big}`)).json.error).toBe(
      'room_occupied',
    );
  });
});

describe('repeatable expenses', () => {
  it('charges a fixed bill once per period', async () => {
    const { anas, zubair, flat } = await setup();
    const created = await call(anas, 'POST', `/v1/apartments/${flat}/recurring`, {
      title: 'Internet',
      kind: 'fixed',
      amountMinor: 6_000,
      repeatUnit: 'day',
      repeatEvery: 1,
      splitMethod: 'equal',
      participants: [{ userId: anas.id }, { userId: zubair.id }],
      collectorId: anas.id,
      dueAfterDays: 3,
    });
    expect(created.status).toBe(201);
    expect(await dueTemplates()).toContain(created.json.id);
    expect(await chargeNextPeriod(created.json.id)).toBe(true);
    // Next one is tomorrow: nothing more today.
    expect(await chargeNextPeriod(created.json.id)).toBe(false);
    const expense = await env.DB.prepare(
      `select title, paid_status, due_date, collector_id from expenses where apartment_id = ?`,
    )
      .bind(flat)
      .first();
    expect(expense).toMatchObject({
      title: 'Internet',
      paid_status: 'unpaid',
      due_date: addDays(today, 3),
      collector_id: anas.id,
    });
    const list = (await call(anas, 'GET', `/v1/apartments/${flat}/recurring`)).json;
    expect(list.templates[0]).toMatchObject({ nextBillDate: addDays(today, 1), isPaused: false });
    expect(list.waiting).toEqual([]);
  });

  it('waits for the real amount of a variable bill', async () => {
    const { anas, zubair, flat } = await setup();
    const templateId = (
      await call(anas, 'POST', `/v1/apartments/${flat}/recurring`, {
        title: 'Electricity',
        kind: 'variable',
        repeatUnit: 'day',
        repeatEvery: 1,
        splitMethod: 'equal',
        participants: [{ userId: anas.id }, { userId: zubair.id }],
      })
    ).json.id;
    expect(
      (
        await call(anas, 'POST', `/v1/apartments/${flat}/recurring`, {
          title: 'Bad',
          kind: 'variable',
          amountMinor: 100,
          repeatUnit: 'day',
          repeatEvery: 1,
          splitMethod: 'equal',
          participants: [{ userId: anas.id }],
        })
      ).json.error,
    ).toBe('variable_amount_not_allowed');
    await chargeNextPeriod(templateId);
    const { waiting } = (await call(anas, 'GET', `/v1/apartments/${flat}/recurring`)).json;
    expect(waiting).toEqual([expect.objectContaining({ reason: 'amount_needed' })]);
    const told = await env.DB.prepare(
      `select user_id from notifications where type = 'recurring_bill.amount_needed'`,
    ).all();
    expect(told.results).toEqual([{ user_id: anas.id }]);

    const posted = await call(
      anas,
      'POST',
      `/v1/apartments/${flat}/recurring-bills/${waiting[0].id}/post`,
      {
        amountMinor: 4_321,
        splitMethod: 'equal',
        participants: [{ userId: anas.id }, { userId: zubair.id }],
      },
    );
    expect(posted.status).toBe(201);
    const again = await call(
      anas,
      'POST',
      `/v1/apartments/${flat}/recurring-bills/${waiting[0].id}/post`,
      {
        amountMinor: 1,
        splitMethod: 'equal',
        participants: [{ userId: anas.id }],
      },
    );
    expect(again.json.expenseId).toBe(posted.json.expenseId);

    await call(anas, 'PUT', `/v1/apartments/${flat}/recurring/${templateId}/paused`, {
      paused: true,
    });
    expect(await dueTemplates()).not.toContain(templateId);
  });
});
