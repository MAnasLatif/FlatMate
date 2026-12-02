import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';

/**
 * Authorization lives here, not in the database: every apartment route
 * resolves the caller's membership first and checks it before reading or
 * writing anything. Hiding a button in the app is never the access control.
 */

export type Membership = {
  id: string;
  apartmentId: string;
  userId: string;
  role: 'admin' | 'member';
  canAddExpense: boolean;
  leftAt: string | null;
};

type Row = {
  id: string;
  apartment_id: string;
  user_id: string;
  role: 'admin' | 'member';
  can_add_expense: number;
  left_at: string | null;
};

const toMembership = (row: Row): Membership => ({
  id: row.id,
  apartmentId: row.apartment_id,
  userId: row.user_id,
  role: row.role,
  canAddExpense: row.can_add_expense === 1,
  leftAt: row.left_at,
});

/** The caller's current membership, or null. */
export async function currentMembership(
  apartmentId: string,
  userId: string,
): Promise<Membership | null> {
  const row = await db()
    .prepare(
      `select id, apartment_id, user_id, role, can_add_expense, left_at
       from apartment_members where apartment_id = ? and user_id = ? and left_at is null`,
    )
    .bind(apartmentId, userId)
    .first<Row>();
  return row ? toMembership(row) : null;
}

/**
 * The caller's membership, current or former (latest first). Former members
 * keep read access to the records they were part of (SRS section 2).
 */
export async function anyMembership(
  apartmentId: string,
  userId: string,
): Promise<Membership | null> {
  const row = await db()
    .prepare(
      `select id, apartment_id, user_id, role, can_add_expense, left_at
       from apartment_members where apartment_id = ? and user_id = ?
       order by left_at is null desc, left_at desc limit 1`,
    )
    .bind(apartmentId, userId)
    .first<Row>();
  return row ? toMembership(row) : null;
}

/** Throws unless the caller is a current member. Unknown and foreign apartments look the same. */
export async function requireMember(apartmentId: string, userId: string): Promise<Membership> {
  const membership = await currentMembership(apartmentId, userId);
  if (!membership) throw new AppError('not_a_member', 403);
  return membership;
}

export async function requireAdmin(apartmentId: string, userId: string): Promise<Membership> {
  const membership = await requireMember(apartmentId, userId);
  if (membership.role !== 'admin') throw new AppError('admin_only', 403);
  return membership;
}

/** Current or former member: enough to read what they were part of. */
export async function requireHistory(apartmentId: string, userId: string): Promise<Membership> {
  const membership = await anyMembership(apartmentId, userId);
  if (!membership) throw new AppError('not_a_member', 403);
  return membership;
}
