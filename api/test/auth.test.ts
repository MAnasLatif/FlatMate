import { betterAuth } from 'better-auth';
import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { authOptions } from '../src/auth/options.ts';

/** Codes the Worker would have emailed, newest last, by address. */
const sent = new Map<string, string[]>();

// The Worker's own auth rules, with the email captured instead of sent.
const testAuth = betterAuth(
  authOptions({
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.PUBLIC_URL,
    appScheme: env.APP_SCHEME,
    sendCode: async (to, code) => {
      sent.set(to, [...(sent.get(to) ?? []), code]);
    },
  }),
);

let calls = 0;
const lastCode = (email: string) => sent.get(email)?.at(-1) as string;

async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const response = await testAuth.handler(
    new Request(`http://api.test/api/auth${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'flatmate://',
        // Rate limits are per client address, as Cloudflare reports it.
        'cf-connecting-ip': `203.0.113.${(calls += 1) % 250}`,
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
  const text = await response.text();
  return {
    status: response.status,
    token: response.headers.get('set-auth-token'),
    json: text ? JSON.parse(text) : null,
  };
}

describe('auth', () => {
  it('signs up with a code, signs in, resets the password and changes email', async () => {
    const email = `new${Date.now()}@example.test`;
    const signedUp = await post('/sign-up/email', {
      name: 'Nadia',
      email,
      password: 'first-password-1',
    });
    expect(signedUp.status).toBe(200);
    expect(signedUp.token).toBeNull();

    // Not verified yet: no session.
    expect((await post('/sign-in/email', { email, password: 'first-password-1' })).status).toBe(
      403,
    );
    expect((await post('/email-otp/verify-email', { email, otp: '000000' })).status).toBe(400);
    const verified = await post('/email-otp/verify-email', { email, otp: lastCode(email) });
    expect(verified.status).toBe(200);
    expect(verified.token).toBeTruthy();

    const signedIn = await post('/sign-in/email', { email, password: 'first-password-1' });
    expect(signedIn.token).toBeTruthy();
    const me = await exports.default.fetch('http://api.test/v1/me/profile', {
      headers: { authorization: `Bearer ${signedIn.token}` },
    });
    expect(((await me.json()) as { profile: { displayName: string } }).profile.displayName).toBe(
      'Nadia',
    );

    await post('/email-otp/request-password-reset', { email });
    expect(
      (
        await post('/email-otp/reset-password', {
          email,
          otp: lastCode(email),
          password: 'second-password-2',
        })
      ).status,
    ).toBe(200);
    expect((await post('/sign-in/email', { email, password: 'first-password-1' })).status).toBe(
      401,
    );
    const again = await post('/sign-in/email', { email, password: 'second-password-2' });
    expect(again.token).toBeTruthy();

    const newEmail = `moved${Date.now()}@example.test`;
    const auth = { authorization: `Bearer ${again.token}` };
    expect((await post('/email-otp/request-email-change', { newEmail }, auth)).status).toBe(200);
    expect(
      (await post('/email-otp/change-email', { newEmail, otp: lastCode(newEmail) }, auth)).status,
    ).toBe(200);
    expect(
      (await post('/sign-in/email', { email: newEmail, password: 'second-password-2' })).token,
    ).toBeTruthy();
  });

  it('closes the direct change-email endpoints, so both addresses are always checked', async () => {
    for (const path of [
      '/api/auth/email-otp/request-email-change',
      '/api/auth/email-otp/change-email',
    ]) {
      const response = await exports.default.fetch(`http://api.test${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(response.status).toBe(404);
    }
  });
});
