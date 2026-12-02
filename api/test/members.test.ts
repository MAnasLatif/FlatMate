import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { call, join, newApartment, testUser } from './helpers.ts';

describe('members', () => {
  it('lists members and changes roles, keeping one admin', async () => {
    const anas = await testUser('Anas');
    const bilal = await testUser('Bilal');
    const flat = await newApartment(anas);
    await join(anas, flat, bilal);

    const { json } = await call(bilal, 'GET', `/v1/apartments/${flat}/members`);
    expect(json.members).toEqual([
      expect.objectContaining({ userId: anas.id, role: 'admin', displayName: 'Anas' }),
      expect.objectContaining({ userId: bilal.id, role: 'member', canAddExpense: true }),
    ]);

    const demoteSelf = await call(anas, 'PATCH', `/v1/apartments/${flat}/members/${anas.id}`, {
      role: 'member',
    });
    expect(demoteSelf.status).toBe(409);
    expect(demoteSelf.json.error).toBe('last_admin');

    // A member cannot change roles.
    const byMember = await call(bilal, 'PATCH', `/v1/apartments/${flat}/members/${bilal.id}`, {
      role: 'admin',
    });
    expect(byMember.json.error).toBe('not_admin');

    expect(
      (
        await call(anas, 'PATCH', `/v1/apartments/${flat}/members/${bilal.id}`, {
          role: 'admin',
          canAddExpense: false,
        })
      ).status,
    ).toBe(204);
    expect(
      (await call(anas, 'PATCH', `/v1/apartments/${flat}/members/${anas.id}`, { role: 'member' }))
        .status,
    ).toBe(204);
    const after = (await call(anas, 'GET', `/v1/apartments/${flat}/members`)).json.members;
    expect(after.map((m: { role: string }) => m.role)).toEqual(['member', 'admin']);
    expect(after[1].canAddExpense).toBe(false);

    const told = await env.DB.prepare(
      'select type from notifications where user_id = ? order by type',
    )
      .bind(bilal.id)
      .all<{ type: string }>();
    expect(told.results.map((r) => r.type)).toEqual([
      'join_request.approved',
      'member.expense_permission_changed',
      'member.role_changed',
    ]);
  });

  it('invites a former member back and hides them', async () => {
    const anas = await testUser('Anas');
    const bilal = await testUser('Bilal');
    const flat = await newApartment(anas);
    await join(anas, flat, bilal);

    expect(
      (await call(anas, 'POST', `/v1/apartments/${flat}/members/${bilal.id}/rejoin-invite`)).json
        .error,
    ).toBe('already_member');
    // Leaving lands with the balances module; mark it directly here.
    await env.DB.prepare(
      `update apartment_members set left_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), left_reason = 'left'
       where apartment_id = ? and user_id = ?`,
    )
      .bind(flat, bilal.id)
      .run();

    const sent = await call(
      anas,
      'POST',
      `/v1/apartments/${flat}/members/${bilal.id}/rejoin-invite`,
    );
    const again = await call(
      anas,
      'POST',
      `/v1/apartments/${flat}/members/${bilal.id}/rejoin-invite`,
    );
    expect(again.json.id).toBe(sent.json.id);
    expect(
      (await call(anas, 'GET', `/v1/apartments/${flat}/rejoin-invites`)).json.invites,
    ).toHaveLength(1);

    const mine = (await call(bilal, 'GET', '/v1/me/rejoin-invites')).json.invites;
    expect(mine).toEqual([
      expect.objectContaining({
        id: sent.json.id,
        apartmentName: 'Flat 4B',
        invitedByName: 'Anas',
      }),
    ]);
    const answer = await call(bilal, 'POST', `/v1/me/rejoin-invites/${sent.json.id}/answer`, {
      accept: true,
    });
    expect(answer.json.apartmentId).toBe(flat);
    expect((await call(bilal, 'GET', '/v1/apartments')).json.apartments).toHaveLength(1);

    // A current member cannot be hidden.
    expect(
      (await call(anas, 'POST', `/v1/apartments/${flat}/members/${bilal.id}/hide`)).json.error,
    ).toBe('still_a_member');
  });

  it('lets the invited person decline, and an admin withdraw', async () => {
    const anas = await testUser('Anas');
    const bilal = await testUser('Bilal');
    const flat = await newApartment(anas);
    await join(anas, flat, bilal);
    await env.DB.prepare(
      `update apartment_members set left_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), left_reason = 'removed'
       where apartment_id = ? and user_id = ?`,
    )
      .bind(flat, bilal.id)
      .run();

    const first = (
      await call(anas, 'POST', `/v1/apartments/${flat}/members/${bilal.id}/rejoin-invite`)
    ).json.id;
    expect(
      (await call(anas, 'DELETE', `/v1/apartments/${flat}/rejoin-invites/${first}`)).status,
    ).toBe(204);
    expect(
      (await call(bilal, 'POST', `/v1/me/rejoin-invites/${first}/answer`, { accept: true })).json
        .error,
    ).toBe('invite_not_pending');

    const second = (
      await call(anas, 'POST', `/v1/apartments/${flat}/members/${bilal.id}/rejoin-invite`)
    ).json.id;
    await call(bilal, 'POST', `/v1/me/rejoin-invites/${second}/answer`, { accept: false });
    const told = await env.DB.prepare(
      `select type from notifications where user_id = ? and type like 'rejoin%'`,
    )
      .bind(anas.id)
      .first<string>('type');
    expect(told).toBe('rejoin_invite.declined');

    expect(
      (await call(anas, 'POST', `/v1/apartments/${flat}/members/${bilal.id}/hide`)).status,
    ).toBe(204);
    const listed = (await call(anas, 'GET', `/v1/apartments/${flat}/members`)).json.members;
    expect(listed[1].hiddenAt).not.toBeNull();
    // The former member still reads the apartment's history.
    expect((await call(bilal, 'GET', `/v1/apartments/${flat}`)).status).toBe(200);
  });
});
