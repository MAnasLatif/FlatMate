import { env, exports } from 'cloudflare:workers';
import { hashPassword } from 'better-auth/crypto';

import { auth } from '../src/auth/auth.ts';

export type TestUser = { id: string; name: string; email: string; headers: Record<string, string> };

let counter = 0;

/** Creates a verified user and signs them in through Better Auth, returning bearer headers. */
export async function testUser(name: string): Promise<TestUser> {
  counter += 1;
  const id = crypto.randomUUID();
  const email = `${name.toLowerCase()}${counter}@example.test`;
  const now = new Date().toISOString();
  const password = 'password-1234';
  await env.DB.batch([
    env.DB.prepare(
      `insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`,
    ).bind(id, name, email, now, now),
    env.DB.prepare(
      `insert into account (id, accountId, providerId, userId, password, createdAt, updatedAt)
       values (?, ?, 'credential', ?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), id, id, await hashPassword(password), now, now),
  ]);
  const response = await auth().api.signInEmail({ body: { email, password }, asResponse: true });
  const token = response.headers.get('set-auth-token');
  if (!token) throw new Error(`sign-in failed: ${response.status}`);
  return { id, name, email, headers: { Authorization: `Bearer ${token}` } };
}

/** Calls the Worker as `user`. */
export async function call(
  user: TestUser | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  const response = await exports.default.fetch(`http://api.test${path}`, {
    method,
    headers: {
      ...user?.headers,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null };
}
