import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';

import { auth } from '../auth/auth.ts';
import { AppError } from '../lib/errors.ts';

export type SessionUser = { id: string; name: string; email: string };

export type AppEnv = { Variables: { user: SessionUser } };

/** Requires a signed-in user; the session comes from the Better Auth cookie or bearer token. */
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const session = await auth().api.getSession({ headers: c.req.raw.headers });
  if (!session) throw new AppError('not_signed_in', 401);
  c.set('user', { id: session.user.id, name: session.user.name, email: session.user.email });
  await next();
});

/** A router for signed-in routes. */
export const router = () => new Hono<AppEnv>();
