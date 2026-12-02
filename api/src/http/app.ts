import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';

import { auth } from '../auth/auth.ts';
import {
  requireAdmin,
  requireHistory,
  requireMember,
  type Membership,
} from '../authz/membership.ts';
import { AppError } from '../lib/errors.ts';

export type SessionUser = { id: string; name: string; email: string };

export type AppEnv = {
  Variables: { user: SessionUser; apartmentId: string; membership: Membership };
};

/** Requires a signed-in user; the session comes from the Better Auth cookie or bearer token. */
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const session = await auth().api.getSession({ headers: c.req.raw.headers });
  if (!session) throw new AppError('not_signed_in', 401);
  c.set('user', { id: session.user.id, name: session.user.name, email: session.user.email });
  await next();
});

/**
 * Resolves the `:apartmentId` in the path and the caller's membership of it,
 * so a handler only runs for someone allowed in.
 */
const inApartment = (check: (apartmentId: string, userId: string) => Promise<Membership>) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const apartmentId = c.req.param('apartmentId');
    if (!apartmentId) throw new AppError('apartment_not_found', 404);
    c.set('apartmentId', apartmentId);
    c.set('membership', await check(apartmentId, c.var.user.id));
    await next();
  });

/** A current member. */
export const asMember = inApartment(requireMember);
/** A current admin. */
export const asAdmin = inApartment(requireAdmin);
/** A current or former member: enough to read what they were part of. */
export const asHistory = inApartment(requireHistory);

/** A router for signed-in routes; the session is checked once for all of /v1. */
export const router = () => new Hono<AppEnv>();
