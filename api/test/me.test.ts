import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { todayIn } from '../src/lib/time.ts';
import { call, join, newApartment, testUser, type TestUser } from './helpers.ts';

// The smallest valid PNG.
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

const upload = (user: TestUser, path: string, body: BodyInit, type = 'image/png') =>
  exports.default.fetch(`http://api.test${path}`, {
    method: 'PUT',
    headers: { ...user.headers, 'content-type': type },
    body,
  });

describe('profile and people', () => {
  it('renames, sets a photo and shares names only with flatmates', async () => {
    const anas = await testUser('Anas');
    const bilal = await testUser('Bilal');
    const stranger = await testUser('Stranger');
    const flat = await newApartment(anas);
    await join(anas, flat, bilal);

    expect((await call(anas, 'PATCH', '/v1/me/profile', { displayName: '  Anas L ' })).status).toBe(
      204,
    );
    const names = (await call(bilal, 'GET', `/v1/people?ids=${anas.id},${stranger.id}`)).json.names;
    expect(names).toEqual({ [anas.id]: 'Anas L' });

    const set = await upload(anas, '/v1/me/avatar', PNG);
    expect(set.status).toBe(200);
    const { profile } = (await set.json()) as { profile: { avatarUrl: string } };
    const image = await exports.default.fetch(
      profile.avatarUrl.replace(env.PUBLIC_URL, 'http://api.test'),
    );
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/png');
    // A tampered link is refused.
    const tampered = await exports.default.fetch(
      profile.avatarUrl.replace(env.PUBLIC_URL, 'http://api.test').replace(/sig=./, 'sig=x'),
    );
    expect(tampered.status).toBe(403);
    const members = (await call(bilal, 'GET', `/v1/apartments/${flat}/members`)).json.members;
    expect(members[0].avatarUrl).toMatch(/\/files\/avatars\//);

    // Only real images, whatever the header says.
    expect((await upload(anas, '/v1/me/avatar', 'not an image')).status).toBe(415);
    expect((await call(anas, 'DELETE', '/v1/me/avatar')).status).toBe(204);
    expect((await call(anas, 'GET', '/v1/me/profile')).json.profile.avatarUrl).toBeNull();
  });
});

describe('receiving accounts', () => {
  it('stay private until shared in an apartment', async () => {
    const anas = await testUser('Anas');
    const bilal = await testUser('Bilal');
    const flat = await newApartment(anas);
    await join(anas, flat, bilal);
    const created = await call(anas, 'POST', '/v1/me/accounts', {
      kind: 'wallet',
      provider: 'JazzCash',
      accountTitle: 'Anas',
      accountIdentifier: '0300 1234567',
    });
    expect(created.status).toBe(201);
    const shared = () => call(bilal, 'GET', `/v1/apartments/${flat}/members/${anas.id}/accounts`);
    expect((await shared()).json.accounts).toEqual([]);
    await call(anas, 'PUT', `/v1/me/accounts/${created.json.id}/shares/${flat}`);
    await call(anas, 'PUT', `/v1/me/accounts/${created.json.id}/preferred`);
    expect((await shared()).json.accounts).toEqual([
      expect.objectContaining({ provider: 'JazzCash', isPreferred: true }),
    ]);
    expect(
      (
        await call(bilal, 'PATCH', `/v1/me/accounts/${created.json.id}`, {
          kind: 'bank',
          provider: 'X',
          accountTitle: 'X',
          accountIdentifier: '1234',
        })
      ).status,
    ).toBe(404);

    // Paying to it records where the money went, masked.
    await call(anas, 'POST', `/v1/apartments/${flat}/expenses`, {
      title: 'Rent',
      amountMinor: 2_000,
      expenseDate: todayIn('Asia/Karachi'),
      splitMethod: 'equal',
      participants: [{ userId: anas.id }, { userId: bilal.id }],
      payers: [{ userId: anas.id, amountMinor: 2_000 }],
    });
    const paymentId = (
      await call(bilal, 'POST', `/v1/apartments/${flat}/payments`, {
        recipientId: anas.id,
        amountMinor: 1_000,
        receivingAccountId: created.json.id,
      })
    ).json.id;
    const payment = (await call(anas, 'GET', `/v1/payments/${paymentId}`)).json.payment;
    expect(payment.paidTo).toMatchObject({ provider: 'JazzCash', identifierMasked: '•••• 4567' });
    expect(
      (await call(anas, 'GET', `/v1/accounts/${created.json.id}/payments`)).json.payments,
    ).toHaveLength(1);

    // A payment proof from the payer, readable through a signed link.
    const proofId = crypto.randomUUID();
    expect((await upload(bilal, `/v1/payments/${paymentId}/proofs/${proofId}`, PNG)).status).toBe(
      200,
    );
    expect((await upload(bilal, `/v1/payments/${paymentId}/proofs/${proofId}`, PNG)).status).toBe(
      200,
    );
    const proofs = (await call(anas, 'GET', `/v1/payments/${paymentId}`)).json.proofs;
    expect(proofs).toEqual([
      expect.objectContaining({ id: proofId, url: expect.stringContaining('/files/proofs/') }),
    ]);
    expect(
      (await upload(anas, `/v1/payments/${paymentId}/proofs/${crypto.randomUUID()}`, PNG)).status,
    ).toBe(404);
  });
});

describe('notifications and activity', () => {
  it('lists unread, marks read, and respects push preferences', async () => {
    const anas = await testUser('Anas');
    const bilal = await testUser('Bilal');
    const flat = await newApartment(anas);
    await join(anas, flat, bilal);
    const unread = (await call(bilal, 'GET', '/v1/me/notifications/unread')).json.notifications;
    expect(unread).toEqual([
      expect.objectContaining({
        type: 'join_request.approved',
        recordType: 'apartment',
        apartmentId: flat,
      }),
    ]);
    expect(
      (await call(bilal, 'GET', `/v1/me/notifications/${unread[0].id}`)).json.notification.type,
    ).toBe('join_request.approved');
    expect((await call(anas, 'GET', `/v1/me/notifications/${unread[0].id}`)).status).toBe(404);
    expect((await call(bilal, 'POST', '/v1/me/notifications/read', {})).json.marked).toBe(1);
    expect((await call(bilal, 'GET', '/v1/me/notifications/unread')).json.notifications).toEqual(
      [],
    );

    expect(
      (await call(bilal, 'PUT', '/v1/me/push-preferences/members', { enabled: false })).status,
    ).toBe(204);
    expect((await call(bilal, 'GET', '/v1/me/push-preferences')).json.muted).toEqual(['members']);
    expect(
      (await call(bilal, 'PUT', '/v1/me/push-tokens', { token: 'bad', platform: 'android' })).json
        .error,
    ).toBe('invalid_push_token');
    expect(
      (
        await call(bilal, 'PUT', '/v1/me/push-tokens', {
          token: 'ExponentPushToken[abcdefghijkl]',
          platform: 'android',
        })
      ).status,
    ).toBe(204);

    const feed = (await call(anas, 'GET', `/v1/apartments/${flat}/activity?group=members`)).json
      .activity;
    expect(
      feed.map((e: { entityType: string; action: string }) => `${e.entityType}.${e.action}`),
      // Making the join code counts as members activity too.
    ).toEqual([
      'join_request.approved',
      'member.joined',
      'join_request.requested',
      'invite.created',
    ]);
    const page = (
      await call(anas, 'GET', `/v1/apartments/${flat}/activity?limit=1&before=${feed[0].id}`)
    ).json.activity;
    expect(page[0].id).toBeLessThan(feed[0].id);
  });

  it('opens a realtime socket only for the caller’s own topics', async () => {
    const anas = await testUser('Anas');
    const stranger = await testUser('Stranger');
    const flat = await newApartment(anas);
    const open = (user: TestUser, topic: string) =>
      exports.default.fetch(`http://api.test/v1/realtime?topic=${topic}`, {
        headers: { ...user.headers, upgrade: 'websocket' },
      });
    const socket = await open(anas, `apartment:${flat}`);
    expect(socket.status).toBe(101);
    socket.webSocket?.accept();
    socket.webSocket?.close();
    expect((await open(stranger, `apartment:${flat}`)).status).toBe(403);
    expect((await open(stranger, `user:${anas.id}`)).status).toBe(403);
  });
});
