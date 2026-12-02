import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { call, testUser } from './helpers.ts';

const flat = {
  name: '  Flat 4B ',
  location: '',
  currency: 'pkr',
  timezone: 'Asia/Karachi',
  settlementDay: 1,
};

describe('apartments', () => {
  it('creates an apartment with its admin, default categories and first period', async () => {
    const anas = await testUser('Anas');
    const created = await call(anas, 'POST', '/v1/apartments', flat);
    expect(created.status).toBe(201);
    const id = created.json.id as string;

    const { json } = await call(anas, 'GET', `/v1/apartments/${id}`);
    expect(json.apartment).toMatchObject({
      name: 'Flat 4B',
      location: null,
      currency: 'PKR',
      settlementDay: 1,
      approvalDays: 7,
    });

    const member = await env.DB.prepare(
      'select role from apartment_members where apartment_id = ? and user_id = ?',
    )
      .bind(id, anas.id)
      .first<{ role: string }>();
    expect(member?.role).toBe('admin');
    const categories = await env.DB.prepare(
      'select count(*) n from expense_categories where apartment_id = ?',
    )
      .bind(id)
      .first<number>('n');
    expect(categories).toBe(5);
    const period = await env.DB.prepare(
      `select starts_on, ends_on from settlement_periods where apartment_id = ? and state = 'open'`,
    )
      .bind(id)
      .first<{ starts_on: string; ends_on: string }>();
    expect(period?.starts_on.endsWith('-01')).toBe(true);
    const audit = await env.DB.prepare(`select action from audit_events where apartment_id = ?`)
      .bind(id)
      .first<string>('action');
    expect(audit).toBe('created');
  });

  it('lists only the caller’s apartments and hides other apartments', async () => {
    const anas = await testUser('Anas');
    const zubair = await testUser('Zubair');
    const mine = (await call(anas, 'POST', '/v1/apartments', flat)).json.id;
    await call(zubair, 'POST', '/v1/apartments', { ...flat, name: 'Other flat' });

    const list = await call(anas, 'GET', '/v1/apartments');
    expect(list.json.apartments.map((a: { apartment: { id: string } }) => a.apartment.id)).toEqual([
      mine,
    ]);
    expect(list.json.apartments[0]).toMatchObject({ role: 'admin', canAddExpense: true });

    const foreign = await call(zubair, 'GET', `/v1/apartments/${mine}`);
    expect(foreign.status).toBe(403);
    expect(foreign.json.error).toBe('not_a_member');
  });

  it('refuses a signed-out caller, bad input and an unknown time zone', async () => {
    expect((await call(null, 'GET', '/v1/apartments')).status).toBe(401);
    const anas = await testUser('Anas');
    expect((await call(anas, 'POST', '/v1/apartments', { ...flat, name: '' })).status).toBe(400);
    expect(
      (await call(anas, 'POST', '/v1/apartments', { ...flat, settlementDay: 32 })).status,
    ).toBe(400);
    const zone = await call(anas, 'POST', '/v1/apartments', { ...flat, timezone: 'Mars/Olympus' });
    expect(zone.status).toBe(422);
    expect(zone.json.error).toBe('invalid_timezone');
  });
});
