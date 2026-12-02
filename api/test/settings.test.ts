import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { call, FLAT, join, newApartment, testUser } from './helpers.ts';

describe('apartment settings', () => {
  it('changes settings and reminders, recording only real changes', async () => {
    const anas = await testUser('Anas');
    const bilal = await testUser('Bilal');
    const flat = await newApartment(anas);
    await join(anas, flat, bilal);
    const settings = {
      ...FLAT,
      location: 'Block 4',
      showLocation: true,
      settlementDay: 31,
      approvalDays: 3,
    };

    expect((await call(bilal, 'PATCH', `/v1/apartments/${flat}`, settings)).json.error).toBe(
      'not_admin',
    );
    expect((await call(anas, 'PATCH', `/v1/apartments/${flat}`, settings)).status).toBe(204);
    expect((await call(anas, 'PATCH', `/v1/apartments/${flat}`, settings)).status).toBe(204);
    const zone = await call(anas, 'PATCH', `/v1/apartments/${flat}`, {
      ...settings,
      timezone: 'Nowhere/Here',
    });
    expect(zone.json.error).toBe('invalid_timezone');

    const { apartment } = (await call(bilal, 'GET', `/v1/apartments/${flat}`)).json;
    expect(apartment).toMatchObject({
      location: 'Block 4',
      showLocation: true,
      settlementDay: 31,
      approvalDays: 3,
    });

    expect(
      (
        await call(anas, 'PUT', `/v1/apartments/${flat}/reminders`, {
          dueReminderDays: null,
          settlementReminderDays: 5,
        })
      ).status,
    ).toBe(204);
    const reminders = (await call(anas, 'GET', `/v1/apartments/${flat}`)).json.apartment;
    expect(reminders).toMatchObject({ dueReminderDays: null, settlementReminderDays: 5 });
    const bad = await call(anas, 'PUT', `/v1/apartments/${flat}/reminders`, {
      dueReminderDays: 15,
      settlementReminderDays: 5,
    });
    expect(bad.status).toBe(400);

    const actions = await env.DB.prepare(
      `select action from audit_events where apartment_id = ? and entity_type = 'apartment' order by id`,
    )
      .bind(flat)
      .all<{ action: string }>();
    expect(actions.results.map((row) => row.action)).toEqual([
      'created',
      'settings_changed',
      'reminders_changed',
    ]);
  });
});
