import { env } from 'cloudflare:workers';

import { currentMembership } from '../authz/membership.ts';
import { sendInviteEmail } from '../email/send.ts';
import { withUrls } from '../files/storage.ts';
import { generateCode, hashCode, sha256Hex, showCode } from '../lib/codes.ts';
import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { nowIso } from '../lib/time.ts';
import { commit, writeApartment } from '../lib/write.ts';

/** The apartment's one join code never expires until an admin replaces it. */
const NEVER = '9999-12-31T23:59:59.999Z';
/** Failed codes a person may try in a window before joining pauses (SRS FR-02.3). */
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Invite emails per admin per day, and per address per apartment per day. */
const EMAILS_PER_SENDER = 20;
const EMAILS_PER_RECIPIENT = 3;

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

async function activeCode(apartmentId: string): Promise<string | null> {
  return db()
    .prepare(
      `select code from apartment_invites
       where apartment_id = ? and revoked_at is null and expires_at > ? and code is not null
       order by expires_at desc, created_at desc limit 1`,
    )
    .bind(apartmentId, nowIso())
    .first<string>('code');
}

async function newInviteStatement(apartmentId: string, adminId: string) {
  const code = generateCode();
  const id = newId();
  return {
    id,
    shown: showCode(code),
    statement: db()
      .prepare(
        `insert into apartment_invites (id, apartment_id, code_hash, code, created_by, created_at, expires_at)
         values (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, apartmentId, await hashCode(code), showCode(code), adminId, nowIso(), NEVER),
  };
}

/** Issues a code. Codes are random, so a clash is retried with a new one. */
async function issueCode(apartmentId: string, adminId: string, replace: boolean): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await writeApartment(apartmentId, async () => {
        if (!replace) {
          // Another admin may have made one while this request waited.
          const current = await activeCode(apartmentId);
          if (current) return { statements: [], result: current };
        }
        const invite = await newInviteStatement(apartmentId, adminId);
        const now = nowIso();
        const { results: revoked } = replace
          ? await db()
              .prepare(
                `select id from apartment_invites
                 where apartment_id = ? and revoked_at is null and expires_at > ?`,
              )
              .bind(apartmentId, now)
              .all<{ id: string }>()
          : { results: [] };
        return {
          statements: [
            ...(replace
              ? [
                  db()
                    .prepare(
                      `update apartment_invites set revoked_at = ?
                       where apartment_id = ? and revoked_at is null and expires_at > ?`,
                    )
                    .bind(now, apartmentId, now),
                ]
              : []),
            invite.statement,
          ],
          events: [
            ...revoked.map((row) => ({
              apartmentId,
              actorId: adminId,
              entityType: 'invite',
              entityId: row.id,
              action: 'revoked',
            })),
            {
              apartmentId,
              actorId: adminId,
              entityType: 'invite',
              entityId: invite.id,
              action: 'created',
            },
          ],
          result: invite.shown,
        };
      });
    } catch (error) {
      const clash = error instanceof AppError && error.code === 'already_exists';
      if (!clash || attempt >= 3) throw error;
    }
  }
}

/** The apartment's join code, made the first time an admin asks. */
export async function getJoinCode(apartmentId: string, adminId: string): Promise<string> {
  return (await activeCode(apartmentId)) ?? issueCode(apartmentId, adminId, false);
}

/** Replaces the join code; every older code stops working. */
export const changeJoinCode = (apartmentId: string, adminId: string) =>
  issueCode(apartmentId, adminId, true);

export type JoinResult =
  | {
      status: 'requested' | 'pending';
      requestId: string;
      apartmentId: string;
      apartmentName: string;
    }
  | { status: 'already_member'; apartmentId: string }
  | { status: 'invalid_code' }
  | { status: 'rate_limited' };

/**
 * Asks to join the apartment a code belongs to. Joining waits for an admin's
 * approval (SRS FR-02.3). Wrong codes are counted so codes cannot be guessed.
 */
export async function joinApartment(userId: string, code: string): Promise<JoinResult> {
  const { success } = await env.JOIN_LIMITER.limit({ key: userId });
  if (!success) return { status: 'rate_limited' };

  const database = db();
  const failures = await database
    .prepare(
      `select count(*) as n from join_attempts
       where user_id = ? and succeeded = 0 and attempted_at > ?`,
    )
    .bind(userId, ago(FAILURE_WINDOW_MS))
    .first<number>('n');
  if ((failures ?? 0) >= MAX_FAILURES) return { status: 'rate_limited' };

  const invite = await database
    .prepare(
      `select i.id, i.apartment_id, a.name as apartment_name
       from apartment_invites i join apartments a on a.id = i.apartment_id
       where i.code_hash = ? and i.revoked_at is null and i.expires_at > ?`,
    )
    .bind(await hashCode(code), nowIso())
    .first<{ id: string; apartment_id: string; apartment_name: string }>();

  const attempt = (succeeded: boolean) =>
    database
      .prepare('insert into join_attempts (user_id, attempted_at, succeeded) values (?, ?, ?)')
      .bind(userId, nowIso(), succeeded ? 1 : 0);

  if (!invite) {
    await attempt(false).run();
    return { status: 'invalid_code' };
  }
  const apartmentId = invite.apartment_id;
  if (await currentMembership(apartmentId, userId)) {
    await attempt(true).run();
    return { status: 'already_member', apartmentId };
  }
  const waiting = await pendingRequest(apartmentId, userId);
  if (waiting) {
    await attempt(true).run();
    return {
      status: 'pending',
      requestId: waiting,
      apartmentId,
      apartmentName: invite.apartment_name,
    };
  }

  const requestId = newId();
  try {
    await commit({
      statements: [
        attempt(true),
        database
          .prepare(
            `insert into join_requests (id, apartment_id, user_id, invite_id, created_at)
             values (?, ?, ?, ?, ?)`,
          )
          .bind(requestId, apartmentId, userId, invite.id, nowIso()),
      ],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'join_request',
          entityId: requestId,
          action: 'requested',
          details: { user_id: userId, invite_id: invite.id },
        },
      ],
      result: undefined,
    });
  } catch (error) {
    // The same person asked twice at once: the first request stands.
    if (!(error instanceof AppError && error.code === 'already_exists')) throw error;
    const first = await pendingRequest(apartmentId, userId);
    if (!first) throw error;
    return {
      status: 'pending',
      requestId: first,
      apartmentId,
      apartmentName: invite.apartment_name,
    };
  }
  return { status: 'requested', requestId, apartmentId, apartmentName: invite.apartment_name };
}

function pendingRequest(apartmentId: string, userId: string): Promise<string | null> {
  return db()
    .prepare(
      `select id from join_requests where apartment_id = ? and user_id = ? and state = 'pending'`,
    )
    .bind(apartmentId, userId)
    .first<string>('id');
}

export type MyJoinRequest = {
  id: string;
  apartmentId: string;
  apartmentName: string;
  createdAt: string;
};

export async function myJoinRequests(userId: string): Promise<MyJoinRequest[]> {
  const { results } = await db()
    .prepare(
      `select r.id, r.apartment_id as apartmentId, a.name as apartmentName, r.created_at as createdAt
       from join_requests r join apartments a on a.id = r.apartment_id
       where r.user_id = ? and r.state = 'pending'
       order by r.created_at desc`,
    )
    .bind(userId)
    .all<MyJoinRequest>();
  return results;
}

export type JoinRequest = {
  id: string;
  userId: string;
  displayName: string | null;
  avatarUrl: string | null;
  createdAt: string;
};

/** People waiting for an admin to let them in, oldest first. */
export async function joinRequests(apartmentId: string): Promise<JoinRequest[]> {
  const { results } = await db()
    .prepare(
      `select r.id, r.user_id as userId, u.name as displayName, u.avatarPath as storageKey,
         r.created_at as createdAt
       from join_requests r join "user" u on u.id = r.user_id
       where r.apartment_id = ? and r.state = 'pending'
       order by r.created_at`,
    )
    .bind(apartmentId)
    .all<Omit<JoinRequest, 'avatarUrl'> & { storageKey: string | null }>();
  return (await withUrls(results)).map(({ url, ...request }) => ({ ...request, avatarUrl: url }));
}

type RequestRow = {
  id: string;
  apartment_id: string;
  user_id: string;
  invite_id: string | null;
  state: string;
};

function findRequest(requestId: string): Promise<RequestRow | null> {
  return db()
    .prepare('select id, apartment_id, user_id, invite_id, state from join_requests where id = ?')
    .bind(requestId)
    .first<RequestRow>();
}

/** An admin lets someone in, or turns them away. The first admin to act decides. */
export async function decideJoinRequest(
  apartmentId: string,
  adminId: string,
  requestId: string,
  approve: boolean,
): Promise<void> {
  await writeApartment(apartmentId, async () => {
    const request = await findRequest(requestId);
    if (!request || request.apartment_id !== apartmentId)
      throw new AppError('request_not_found', 404);
    if (request.state !== 'pending') throw new AppError('request_not_pending', 409);
    const now = nowIso();
    const joins = approve && !(await currentMembership(apartmentId, request.user_id));
    const database = db();
    return {
      statements: [
        database
          .prepare(
            `update join_requests set state = ?, decided_at = ?, decided_by = ? where id = ?`,
          )
          .bind(approve ? 'approved' : 'declined', now, adminId, requestId),
        ...(joins
          ? [
              database
                .prepare(
                  `insert into apartment_members (id, apartment_id, user_id, role, joined_at)
                   values (?, ?, ?, 'member', ?)`,
                )
                .bind(newId(), apartmentId, request.user_id, now),
            ]
          : []),
      ],
      events: [
        ...(joins
          ? [
              {
                apartmentId,
                actorId: request.user_id,
                entityType: 'member',
                entityId: request.user_id,
                action: 'joined',
                details: {
                  invite_id: request.invite_id,
                  join_request_id: request.id,
                  approved_by: adminId,
                },
              },
            ]
          : []),
        {
          apartmentId,
          actorId: adminId,
          entityType: 'join_request',
          entityId: requestId,
          action: approve ? 'approved' : 'declined',
          details: { user_id: request.user_id },
        },
      ],
      result: undefined,
    };
  });
}

/** The person who asked withdraws their request. */
export async function cancelJoinRequest(userId: string, requestId: string): Promise<void> {
  const request = await findRequest(requestId);
  if (!request || request.user_id !== userId) throw new AppError('request_not_found', 404);
  await writeApartment(request.apartment_id, async () => {
    const fresh = await findRequest(requestId);
    if (fresh?.state !== 'pending') throw new AppError('request_not_pending', 409);
    return {
      statements: [
        db()
          .prepare(
            `update join_requests set state = 'cancelled', decided_at = ?, decided_by = ? where id = ?`,
          )
          .bind(nowIso(), userId, requestId),
      ],
      events: [
        {
          apartmentId: request.apartment_id,
          actorId: userId,
          entityType: 'join_request',
          entityId: requestId,
          action: 'cancelled',
          details: { user_id: userId },
        },
      ],
      result: undefined,
    };
  });
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Emails the apartment's join code to someone (SRS FR-02.4). The daily limits
 * count every attempt, so a failing address cannot be retried endlessly. Only
 * a hash of the address is kept.
 */
export async function emailInvite(
  apartmentId: string,
  admin: { id: string; name: string },
  rawEmail: string,
): Promise<void> {
  const email = rawEmail.trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) throw new AppError('invalid_email', 400);
  const recipient = await sha256Hex(email);
  const since = ago(DAY_MS);
  const database = db();
  const [bySender, byRecipient] = await database.batch<{ n: number }>([
    database
      .prepare('select count(*) as n from invite_emails where sent_by = ? and created_at > ?')
      .bind(admin.id, since),
    database
      .prepare(
        `select count(*) as n from invite_emails
         where apartment_id = ? and recipient_hash = ? and created_at > ?`,
      )
      .bind(apartmentId, recipient, since),
  ]);
  if (
    (bySender?.results[0]?.n ?? 0) >= EMAILS_PER_SENDER ||
    (byRecipient?.results[0]?.n ?? 0) >= EMAILS_PER_RECIPIENT
  )
    throw new AppError('rate_limited', 429);

  await database
    .prepare(
      `insert into invite_emails (id, apartment_id, sent_by, recipient_hash, created_at)
       values (?, ?, ?, ?, ?)`,
    )
    .bind(newId(), apartmentId, admin.id, recipient, nowIso())
    .run();

  const code = await getJoinCode(apartmentId, admin.id);
  const apartmentName = await database
    .prepare('select name from apartments where id = ?')
    .bind(apartmentId)
    .first<string>('name');
  try {
    await sendInviteEmail(email, {
      code,
      apartmentName: apartmentName ?? '',
      inviterName: admin.name,
    });
  } catch (error) {
    console.error('invite email not sent', error instanceof Error ? error.message : 'unknown');
    throw new AppError('send_failed', 502);
  }
}
