import { currentMembership, type Membership } from '../authz/membership.ts';
import { withUrls } from '../files/storage.ts';
import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { nowIso } from '../lib/time.ts';
import { writeApartment } from '../lib/write.ts';

export type Member = {
  membershipId: string;
  userId: string;
  role: 'admin' | 'member';
  canAddExpense: boolean;
  joinedAt: string;
  leftAt: string | null;
  leftReason: 'left' | 'removed' | null;
  /** Set when an admin removed this former member from the list. Their records stay. */
  hiddenAt: string | null;
  displayName: string | null;
  /** A link valid for an hour, or null without a photo. */
  avatarUrl: string | null;
};

/** Everyone who belongs or belonged to the apartment, in the order they joined. */
export async function listMembers(apartmentId: string): Promise<Member[]> {
  const { results } = await db()
    .prepare(
      `select m.id as membershipId, m.user_id as userId, m.role, m.can_add_expense,
         m.joined_at as joinedAt, m.left_at as leftAt, m.left_reason as leftReason,
         m.hidden_at as hiddenAt, u.name as displayName, u.avatarPath as storageKey
       from apartment_members m join "user" u on u.id = m.user_id
       where m.apartment_id = ?
       order by m.joined_at`,
    )
    .bind(apartmentId)
    .all<
      Omit<Member, 'canAddExpense' | 'avatarUrl'> & {
        can_add_expense: number;
        storageKey: string | null;
      }
    >();
  const signed = await withUrls(results);
  return signed.map(({ can_add_expense, url, ...member }) => ({
    ...member,
    avatarUrl: url,
    canAddExpense: can_add_expense === 1,
  }));
}

async function activeMember(apartmentId: string, userId: string): Promise<Membership> {
  const membership = await currentMembership(apartmentId, userId);
  if (!membership) throw new AppError('member_not_found', 404);
  return membership;
}

/** Makes a member an admin or not. An apartment always keeps one admin. */
export async function setMemberRole(
  apartmentId: string,
  adminId: string,
  userId: string,
  role: 'admin' | 'member',
): Promise<void> {
  await writeApartment(apartmentId, async () => {
    const membership = await activeMember(apartmentId, userId);
    if (membership.role === role) return { statements: [], result: undefined };
    if (membership.role === 'admin') {
      const admins = await db()
        .prepare(
          `select count(*) as n from apartment_members
           where apartment_id = ? and left_at is null and role = 'admin'`,
        )
        .bind(apartmentId)
        .first<number>('n');
      if (admins === 1) throw new AppError('last_admin', 409);
    }
    return {
      statements: [
        db()
          .prepare('update apartment_members set role = ? where id = ?')
          .bind(role, membership.id),
      ],
      events: [
        {
          apartmentId,
          actorId: adminId,
          entityType: 'member',
          entityId: userId,
          action: 'role_changed',
          details: { from: membership.role, to: role },
        },
      ],
      result: undefined,
    };
  });
}

/** Lets a member add expenses, or stops them. */
export async function setMemberCanAddExpense(
  apartmentId: string,
  adminId: string,
  userId: string,
  allowed: boolean,
): Promise<void> {
  await writeApartment(apartmentId, async () => {
    const membership = await activeMember(apartmentId, userId);
    if (membership.canAddExpense === allowed) return { statements: [], result: undefined };
    return {
      statements: [
        db()
          .prepare('update apartment_members set can_add_expense = ? where id = ?')
          .bind(allowed ? 1 : 0, membership.id),
      ],
      events: [
        {
          apartmentId,
          actorId: adminId,
          entityType: 'member',
          entityId: userId,
          action: 'expense_permission_changed',
          details: { can_add_expense: allowed },
        },
      ],
      result: undefined,
    };
  });
}

/** Hides a former member from the apartment's list. Their records and balances stay. */
export async function hideFormerMember(
  apartmentId: string,
  adminId: string,
  userId: string,
): Promise<void> {
  await writeApartment(apartmentId, async () => {
    if (await currentMembership(apartmentId, userId)) throw new AppError('still_a_member', 409);
    const visible = await db()
      .prepare(
        `select count(*) as total, sum(hidden_at is null) as visible
         from apartment_members where apartment_id = ? and user_id = ?`,
      )
      .bind(apartmentId, userId)
      .first<{ total: number; visible: number | null }>();
    if (!visible?.total) throw new AppError('member_not_found', 404);
    if (!visible.visible) return { statements: [], result: undefined };
    return {
      statements: [
        db()
          .prepare(
            `update apartment_members set hidden_at = ?
             where apartment_id = ? and user_id = ? and left_at is not null and hidden_at is null`,
          )
          .bind(nowIso(), apartmentId, userId),
      ],
      events: [
        { apartmentId, actorId: adminId, entityType: 'member', entityId: userId, action: 'hidden' },
      ],
      result: undefined,
    };
  });
}

type RejoinRow = {
  id: string;
  apartment_id: string;
  user_id: string;
  invited_by: string | null;
  state: string;
};

function findRejoinInvite(inviteId: string): Promise<RejoinRow | null> {
  return db()
    .prepare('select id, apartment_id, user_id, invited_by, state from rejoin_invites where id = ?')
    .bind(inviteId)
    .first<RejoinRow>();
}

function pendingRejoinInvite(apartmentId: string, userId: string): Promise<string | null> {
  return db()
    .prepare(
      `select id from rejoin_invites where apartment_id = ? and user_id = ? and state = 'pending'`,
    )
    .bind(apartmentId, userId)
    .first<string>('id');
}

/** Invites a former member back. Asking again while one waits returns that one. */
export async function inviteBack(
  apartmentId: string,
  adminId: string,
  userId: string,
): Promise<string> {
  return writeApartment(apartmentId, async () => {
    if (await currentMembership(apartmentId, userId)) throw new AppError('already_member', 409);
    const former = await db()
      .prepare(
        `select 1 from apartment_members
         where apartment_id = ? and user_id = ? and left_at is not null limit 1`,
      )
      .bind(apartmentId, userId)
      .first();
    if (!former) throw new AppError('not_former_member', 404);
    const waiting = await pendingRejoinInvite(apartmentId, userId);
    if (waiting) return { statements: [], result: waiting };
    const id = newId();
    return {
      statements: [
        db()
          .prepare(
            `insert into rejoin_invites (id, apartment_id, user_id, invited_by, created_at)
             values (?, ?, ?, ?, ?)`,
          )
          .bind(id, apartmentId, userId, adminId, nowIso()),
      ],
      events: [
        {
          apartmentId,
          actorId: adminId,
          entityType: 'rejoin_invite',
          entityId: id,
          action: 'sent',
          details: { user_id: userId },
        },
      ],
      result: id,
    };
  });
}

/** An admin withdraws an invitation that has not been answered. */
export async function cancelRejoinInvite(
  apartmentId: string,
  adminId: string,
  inviteId: string,
): Promise<void> {
  await writeApartment(apartmentId, async () => {
    const invite = await findRejoinInvite(inviteId);
    if (!invite || invite.apartment_id !== apartmentId) throw new AppError('invite_not_found', 404);
    if (invite.state !== 'pending') throw new AppError('invite_not_pending', 409);
    return {
      statements: [
        db()
          .prepare(`update rejoin_invites set state = 'cancelled', decided_at = ? where id = ?`)
          .bind(nowIso(), inviteId),
      ],
      events: [
        {
          apartmentId,
          actorId: adminId,
          entityType: 'rejoin_invite',
          entityId: inviteId,
          action: 'cancelled',
          details: { user_id: invite.user_id },
        },
      ],
      result: undefined,
    };
  });
}

/** The former member accepts or declines. Answers with the apartment, which accepting joins. */
export async function answerRejoinInvite(
  userId: string,
  inviteId: string,
  accept: boolean,
): Promise<string> {
  const invite = await findRejoinInvite(inviteId);
  if (!invite || invite.user_id !== userId) throw new AppError('invite_not_found', 404);
  const apartmentId = invite.apartment_id;
  return writeApartment(apartmentId, async () => {
    const fresh = await findRejoinInvite(inviteId);
    if (fresh?.state !== 'pending') throw new AppError('invite_not_pending', 409);
    const now = nowIso();
    const joins = accept && !(await currentMembership(apartmentId, userId));
    const database = db();
    const by = { user_id: userId, invited_by: invite.invited_by };
    return {
      statements: [
        database
          .prepare('update rejoin_invites set state = ?, decided_at = ? where id = ?')
          .bind(accept ? 'accepted' : 'declined', now, inviteId),
        ...(joins
          ? [
              database
                .prepare(
                  `insert into apartment_members (id, apartment_id, user_id, role, joined_at)
                   values (?, ?, ?, 'member', ?)`,
                )
                .bind(newId(), apartmentId, userId, now),
            ]
          : []),
      ],
      events: [
        ...(joins
          ? [
              {
                apartmentId,
                actorId: userId,
                entityType: 'member',
                entityId: userId,
                action: 'joined',
                details: { rejoin_invite_id: inviteId, invited_by: invite.invited_by },
              },
            ]
          : []),
        {
          apartmentId,
          actorId: userId,
          entityType: 'rejoin_invite',
          entityId: inviteId,
          action: accept ? 'accepted' : 'declined',
          details: by,
        },
      ],
      result: apartmentId,
    };
  });
}

export type RejoinInvite = { id: string; userId: string; createdAt: string };

export async function rejoinInvites(apartmentId: string): Promise<RejoinInvite[]> {
  const { results } = await db()
    .prepare(
      `select id, user_id as userId, created_at as createdAt from rejoin_invites
       where apartment_id = ? and state = 'pending' order by created_at`,
    )
    .bind(apartmentId)
    .all<RejoinInvite>();
  return results;
}

export type MyRejoinInvite = {
  id: string;
  apartmentId: string;
  apartmentName: string;
  invitedByName: string | null;
  createdAt: string;
};

export async function myRejoinInvites(userId: string): Promise<MyRejoinInvite[]> {
  const { results } = await db()
    .prepare(
      `select r.id, r.apartment_id as apartmentId, a.name as apartmentName,
         u.name as invitedByName, r.created_at as createdAt
       from rejoin_invites r
       join apartments a on a.id = r.apartment_id
       left join "user" u on u.id = r.invited_by
       where r.user_id = ? and r.state = 'pending'
       order by r.created_at desc`,
    )
    .bind(userId)
    .all<MyRejoinInvite>();
  return results;
}
