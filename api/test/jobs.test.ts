import { createMessageBatch } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { jobs } from '../src/jobs/index.ts';
import { addDays, todayIn } from '../src/lib/time.ts';
import { deliverPushes } from '../src/notifications/push.ts';
import type { PushJob } from '../src/notifications/push-job.ts';
import { call, join, newApartment, testUser } from './helpers.ts';

const today = todayIn('Asia/Karachi');

describe('scheduled jobs', () => {
  it('finalizes expenses and payments whose window closed, once', async () => {
    const anas = await testUser('Anas');
    const zubair = await testUser('Zubair');
    const flat = await newApartment(anas);
    await join(anas, flat, zubair);
    const expenseId = (
      await call(anas, 'POST', `/v1/apartments/${flat}/expenses`, {
        title: 'Gas',
        amountMinor: 2_000,
        expenseDate: today,
        splitMethod: 'equal',
        participants: [{ userId: anas.id }, { userId: zubair.id }],
        payers: [{ userId: anas.id, amountMinor: 2_000 }],
      })
    ).json.id;
    const paymentId = (
      await call(zubair, 'POST', `/v1/apartments/${flat}/payments`, {
        recipientId: anas.id,
        amountMinor: 500,
      })
    ).json.id;
    await env.DB.batch([
      env.DB.prepare(
        `update expenses set finalize_after = '2000-01-01T00:00:00.000Z' where id = ?`,
      ).bind(expenseId),
      env.DB.prepare(
        `update payments set finalize_after = '2000-01-01T00:00:00.000Z' where id = ?`,
      ).bind(paymentId),
    ]);
    expect(await jobs.finalizeDue('expenses')).toBe(1);
    expect(await jobs.finalizeDue('payments')).toBe(1);
    expect(await jobs.finalizeDue('expenses')).toBe(0);
    const balance = (await call(zubair, 'GET', `/v1/apartments/${flat}/balances`)).json.balances[0];
    expect(balance).toMatchObject({ finalMinor: 500, provisionalMinor: 0 });
    const told = await env.DB.prepare(
      `select user_id from notifications where type = 'payment.confirmed_by_app_policy'`,
    ).first<string>('user_id');
    expect(told).toBe(zubair.id);
  });

  it('reminds about bills due and budgets reached, once each', async () => {
    const anas = await testUser('Anas');
    const zubair = await testUser('Zubair');
    // Reminders go out from 09:00 local time; pick a zone where it is past that now.
    const zone = [
      'Pacific/Kiritimati',
      'Asia/Karachi',
      'Europe/London',
      'America/Los_Angeles',
      'Pacific/Pago_Pago',
    ].find(
      (z) =>
        Number(
          new Intl.DateTimeFormat('en-GB', {
            timeZone: z,
            hour: '2-digit',
            hourCycle: 'h23',
          }).format(new Date()),
        ) >= 9,
    ) as string;
    const flat = await newApartment(anas, { timezone: zone });
    await join(anas, flat, zubair);
    const local = todayIn(zone);
    await call(anas, 'POST', `/v1/apartments/${flat}/expenses`, {
      title: 'Water',
      amountMinor: 1_000,
      expenseDate: local,
      dueDate: addDays(local, 1),
      splitMethod: 'equal',
      participants: [{ userId: anas.id }, { userId: zubair.id }],
      payers: [],
      collectorId: zubair.id,
    });
    expect(await jobs.sendDueReminders()).toBeGreaterThanOrEqual(1);
    const reminded = await env.DB.prepare(
      `select user_id from notifications where type = 'reminder.bill_due_soon'`,
    ).all();
    expect(reminded.results).toEqual([{ user_id: zubair.id }]);
    await jobs.sendDueReminders();
    expect(
      await env.DB.prepare(
        `select count(*) n from notifications where type like 'reminder.%'`,
      ).first<number>('n'),
    ).toBe(1);

    await call(anas, 'PUT', `/v1/apartments/${flat}/budgets`, {
      categoryId: null,
      limitMinor: 1_200,
    });
    expect(await jobs.sendBudgetAlerts()).toBe(2);
    expect(await jobs.sendBudgetAlerts()).toBe(0);
    const month = `${local.slice(0, 7)}-01`;
    const [budget] = (await call(zubair, 'GET', `/v1/apartments/${flat}/budgets?month=${month}`))
      .json.budgets;
    expect(budget).toMatchObject({ limitMinor: 1_200, spentMinor: 1_000 });
  });
});

describe('push delivery', () => {
  it('sends to every device, drops gone tokens and skips muted kinds', async () => {
    const anas = await testUser('Anas');
    const zubair = await testUser('Zubair');
    const flat = await newApartment(anas);
    await call(zubair, 'PUT', '/v1/me/push-tokens', {
      token: 'ExponentPushToken[livetoken000]',
      platform: 'android',
    });
    await call(zubair, 'PUT', '/v1/me/push-tokens', {
      token: 'ExponentPushToken[Gonetoken000]',
      platform: 'ios',
    });
    await join(anas, flat, zubair);
    const approved = await env.DB.prepare(
      `select id from notifications where user_id = ? and type = 'join_request.approved'`,
    )
      .bind(zubair.id)
      .first<string>('id');

    const batch = createMessageBatch<PushJob>('flatmate-push', [
      {
        id: 'm1',
        timestamp: new Date(),
        attempts: 1,
        body: { notificationId: approved as string },
      },
    ]);
    await deliverPushes(batch);
    const row = await env.DB.prepare('select push_status from notifications where id = ?')
      .bind(approved)
      .first<string>('push_status');
    expect(row).toBe('sent');
    const tokens = await env.DB.prepare('select token from push_tokens where user_id = ?')
      .bind(zubair.id)
      .all();
    expect(tokens.results).toEqual([{ token: 'ExponentPushToken[livetoken000]' }]);

    await call(zubair, 'PUT', '/v1/me/push-preferences/members', { enabled: false });
    await env.DB.prepare(`update notifications set push_status = 'pending' where id = ?`)
      .bind(approved)
      .run();
    await deliverPushes(
      createMessageBatch<PushJob>('flatmate-push', [
        {
          id: 'm2',
          timestamp: new Date(),
          attempts: 1,
          body: { notificationId: approved as string },
        },
      ]),
    );
    const muted = await env.DB.prepare(
      'select push_status, push_error from notifications where id = ?',
    )
      .bind(approved)
      .first();
    expect(muted).toEqual({ push_status: 'skipped', push_error: 'muted' });
  });
});

describe('budgets, inventory and quick-adds', () => {
  it('keeps one budget per category, links costs to items and saves templates by title', async () => {
    const anas = await testUser('Anas');
    const zubair = await testUser('Zubair');
    const flat = await newApartment(anas);
    await join(anas, flat, zubair);
    const month = `${today.slice(0, 7)}-01`;
    await call(anas, 'PUT', `/v1/apartments/${flat}/budgets`, {
      categoryId: null,
      limitMinor: 5_000,
    });
    await call(anas, 'PUT', `/v1/apartments/${flat}/budgets`, {
      categoryId: null,
      limitMinor: 6_000,
    });
    expect(
      (
        await call(zubair, 'PUT', `/v1/apartments/${flat}/budgets`, {
          categoryId: null,
          limitMinor: 1,
        })
      ).json.error,
    ).toBe('not_admin');
    expect(
      (await call(anas, 'GET', `/v1/apartments/${flat}/budgets?month=${month}`)).json.budgets,
    ).toEqual([expect.objectContaining({ categoryId: null, limitMinor: 6_000, spentMinor: 0 })]);

    const itemId = (
      await call(zubair, 'POST', `/v1/apartments/${flat}/inventory`, {
        name: 'Fridge',
        ownerType: 'apartment',
        condition: 'good',
        status: 'in_use',
        clientRequestId: 'fridge',
      })
    ).json.id;
    const expenseId = (
      await call(zubair, 'POST', `/v1/apartments/${flat}/expenses`, {
        title: 'Fridge repair',
        amountMinor: 3_000,
        expenseDate: today,
        splitMethod: 'equal',
        participants: [{ userId: anas.id }, { userId: zubair.id }],
        payers: [{ userId: zubair.id, amountMinor: 3_000 }],
      })
    ).json.id;
    await call(zubair, 'PUT', `/v1/apartments/${flat}/expenses/${expenseId}/item`, {
      itemId,
      kind: 'maintenance',
    });
    const [item] = (await call(anas, 'GET', `/v1/apartments/${flat}/inventory`)).json.items;
    expect(item).toMatchObject({
      name: 'Fridge',
      maintenanceMinor: 3_000,
      costCount: 1,
      hasProvisional: true,
    });
    expect(
      (await call(anas, 'GET', `/v1/apartments/${flat}/expenses/${expenseId}/item`)).json.link,
    ).toMatchObject({ itemName: 'Fridge' });
    expect(
      (await call(zubair, 'DELETE', `/v1/apartments/${flat}/inventory/${itemId}`)).json.error,
    ).toBe('admin_required');

    await call(zubair, 'PUT', `/v1/apartments/${flat}/quick-adds`, {
      title: 'Milk',
      amountMinor: 300,
      splitMethod: 'equal',
      participants: null,
    });
    await call(zubair, 'PUT', `/v1/apartments/${flat}/quick-adds`, {
      title: 'milk',
      amountMinor: 350,
      splitMethod: 'equal',
      participants: null,
    });
    const saved = (await call(anas, 'GET', `/v1/apartments/${flat}/quick-adds`)).json.quickAdds;
    expect(saved).toEqual([
      expect.objectContaining({ title: 'milk', amountMinor: 350, participants: null }),
    ]);
  });
});
