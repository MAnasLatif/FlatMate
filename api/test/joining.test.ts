import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { call, newApartment, testUser } from './helpers.ts';

const notificationsOf = async (userId: string) =>
  (
    await env.DB.prepare('select type from notifications where user_id = ? order by created_at')
      .bind(userId)
      .all<{ type: string }>()
  ).results.map((row) => row.type);

describe('joining', () => {
  it('joins with a code after an admin approves', async () => {
    const anas = await testUser('Anas');
    const bilal = await testUser('Bilal');
    const flat = await newApartment(anas);

    const first = await call(anas, 'GET', `/v1/apartments/${flat}/join-code`);
    expect(first.json.code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    // One code per apartment: asking again gives the same one.
    expect((await call(anas, 'GET', `/v1/apartments/${flat}/join-code`)).json.code).toBe(
      first.json.code,
    );

    // Typed loosely: lower case, no dash, O for zero, I or L for one.
    const typed = (first.json.code as string)
      .replace('-', ' ')
      .toLowerCase()
      .replaceAll('0', 'o')
      .replaceAll('1', 'l');
    const asked = await call(bilal, 'POST', '/v1/join', { code: typed });
    expect(asked.json).toMatchObject({
      status: 'requested',
      apartmentId: flat,
      apartmentName: 'Flat 4B',
    });
    const again = await call(bilal, 'POST', '/v1/join', { code: first.json.code });
    expect(again.json).toMatchObject({ status: 'pending', requestId: asked.json.requestId });

    expect((await call(bilal, 'GET', '/v1/me/join-requests')).json.requests).toHaveLength(1);
    const waiting = await call(anas, 'GET', `/v1/apartments/${flat}/join-requests`);
    expect(waiting.json.requests).toEqual([
      expect.objectContaining({ userId: bilal.id, displayName: 'Bilal' }),
    ]);
    expect(await notificationsOf(anas.id)).toEqual(['join_request.requested']);

    // Not a member yet: no access.
    expect((await call(bilal, 'GET', `/v1/apartments/${flat}`)).status).toBe(403);

    const approved = await call(
      anas,
      'POST',
      `/v1/apartments/${flat}/join-requests/${asked.json.requestId}/decision`,
      { approve: true },
    );
    expect(approved.status).toBe(204);
    expect((await call(bilal, 'GET', `/v1/apartments/${flat}`)).status).toBe(200);
    expect(await notificationsOf(bilal.id)).toEqual(['join_request.approved']);
    // Admins hear that Bilal joined; Bilal is that event's actor.
    expect(await notificationsOf(anas.id)).toEqual(['join_request.requested', 'member.joined']);

    const twice = await call(
      anas,
      'POST',
      `/v1/apartments/${flat}/join-requests/${asked.json.requestId}/decision`,
      { approve: false },
    );
    expect(twice.json.error).toBe('request_not_pending');
    expect((await call(bilal, 'POST', '/v1/join', { code: first.json.code })).json).toEqual({
      status: 'already_member',
      apartmentId: flat,
    });
  });

  it('declines and cancels requests', async () => {
    const anas = await testUser('Anas');
    const bilal = await testUser('Bilal');
    const flat = await newApartment(anas);
    const { code } = (await call(anas, 'GET', `/v1/apartments/${flat}/join-code`)).json;

    const asked = (await call(bilal, 'POST', '/v1/join', { code })).json;
    const cancelled = await call(bilal, 'DELETE', `/v1/me/join-requests/${asked.requestId}`);
    expect(cancelled.status).toBe(204);
    expect((await call(anas, 'GET', `/v1/apartments/${flat}/join-requests`)).json.requests).toEqual(
      [],
    );

    const again = (await call(bilal, 'POST', '/v1/join', { code })).json;
    expect(again.status).toBe('requested');
    await call(anas, 'POST', `/v1/apartments/${flat}/join-requests/${again.requestId}/decision`, {
      approve: false,
    });
    expect((await call(bilal, 'GET', `/v1/apartments/${flat}`)).status).toBe(403);
    expect(await notificationsOf(bilal.id)).toEqual(['join_request.declined']);
  });

  it('replaces the code, and pauses after five wrong codes', async () => {
    const anas = await testUser('Anas');
    const guesser = await testUser('Guesser');
    const flat = await newApartment(anas);
    const old = (await call(anas, 'GET', `/v1/apartments/${flat}/join-code`)).json.code;
    const fresh = (await call(anas, 'POST', `/v1/apartments/${flat}/join-code`)).json.code;
    expect(fresh).not.toBe(old);
    expect((await call(guesser, 'POST', '/v1/join', { code: old })).json.status).toBe(
      'invalid_code',
    );

    for (let i = 0; i < 4; i += 1) await call(guesser, 'POST', '/v1/join', { code: 'XXXX-XXXX' });
    // Five failures: even the right code waits now.
    expect((await call(guesser, 'POST', '/v1/join', { code: fresh })).json.status).toBe(
      'rate_limited',
    );
  });

  it('keeps join codes and requests to admins', async () => {
    const anas = await testUser('Anas');
    const stranger = await testUser('Stranger');
    const flat = await newApartment(anas);
    for (const [method, path] of [
      ['GET', 'join-code'],
      ['POST', 'join-code'],
      ['GET', 'join-requests'],
    ] as const) {
      const response = await call(stranger, method, `/v1/apartments/${flat}/${path}`);
      expect(response.status).toBe(403);
    }
  });

  it('emails an invite within the daily limits', async () => {
    const anas = await testUser('Anas');
    const flat = await newApartment(anas);
    const send = (email: string) =>
      call(anas, 'POST', `/v1/apartments/${flat}/invite-emails`, { email });

    expect((await send('not-an-email')).json.error).toBe('invalid_email');
    for (let i = 0; i < 3; i += 1) expect((await send(' Friend@Example.com ')).status).toBe(200);
    // Three a day to one address, however it is written.
    const fourth = await send('friend@example.com');
    expect(fourth.status).toBe(429);
    expect(fourth.json.error).toBe('rate_limited');
    const stored = await env.DB.prepare(
      'select recipient_hash from invite_emails limit 1',
    ).first<string>('recipient_hash');
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
  });
});
