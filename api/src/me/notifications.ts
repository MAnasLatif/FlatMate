import { emitChanges } from '../events/broadcast.ts';
import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { nowIso } from '../lib/time.ts';
import { PUSH_CATEGORIES } from '../notifications/text.ts';

export type NotificationTarget = {
  id: string;
  apartmentId: string;
  recordType: string;
  recordId: string | null;
  type: string;
  createdAt: string;
  /** For a dispute: its expense, which is where the app opens it. */
  disputeExpenseId: string | null;
  /** For a payment: who paid and who received, so the app opens the right pair. */
  paymentPayerId: string | null;
  paymentRecipientId: string | null;
};

const TARGET = `select n.id, n.apartment_id as apartmentId, n.record_type as recordType, n.record_id as recordId,
    n.type, n.created_at as createdAt, d.expense_id as disputeExpenseId,
    p.payer_id as paymentPayerId, p.recipient_id as paymentRecipientId
  from notifications n
  left join disputes d on n.record_type = 'dispute' and d.id = n.record_id
  left join payments p on n.record_type = 'payment' and p.id = n.record_id`;

export const UNREAD_LIMIT = 500;

export async function unreadNotifications(userId: string): Promise<NotificationTarget[]> {
  const { results } = await db()
    .prepare(
      `${TARGET} where n.user_id = ? and n.read_at is null order by n.created_at desc limit ?`,
    )
    .bind(userId, UNREAD_LIMIT)
    .all<NotificationTarget>();
  return results;
}

export async function notificationTarget(userId: string, id: string): Promise<NotificationTarget> {
  const row = await db()
    .prepare(`${TARGET} where n.user_id = ? and n.id = ?`)
    .bind(userId, id)
    .first<NotificationTarget>();
  if (!row) throw new AppError('notification_not_found', 404);
  return row;
}

/** Marks some or all of the caller's notifications read; other devices hear of it. */
export async function markRead(userId: string, ids: string[] | null): Promise<number> {
  const { meta } = await db()
    .prepare(
      `update notifications set read_at = ?
       where user_id = ? and read_at is null and (?3 is null or id in (select value from json_each(?3)))`,
    )
    .bind(nowIso(), userId, ids ? JSON.stringify(ids) : null)
    .run();
  if (meta.changes > 0) emitChanges({ users: [{ userId, kinds: ['notification'] }] });
  return meta.changes;
}

const TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/;

export async function registerPushToken(
  userId: string,
  token: string,
  platform: 'android' | 'ios',
) {
  if (!TOKEN.test(token)) throw new AppError('invalid_push_token', 422);
  const now = nowIso();
  await db()
    .prepare(
      `insert into push_tokens (token, user_id, platform, created_at, updated_at) values (?, ?, ?, ?, ?)
       on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, updated_at = excluded.updated_at`,
    )
    .bind(token, userId, platform, now, now)
    .run();
}

export async function unregisterPushToken(userId: string, token: string) {
  await db()
    .prepare('delete from push_tokens where token = ? and user_id = ?')
    .bind(token, userId)
    .run();
}

export async function mutedCategories(userId: string): Promise<string[]> {
  const { results } = await db()
    .prepare('select category from notification_mutes where user_id = ? order by category')
    .bind(userId)
    .all<{ category: string }>();
  return results.map((r) => r.category);
}

export async function setPushCategory(
  userId: string,
  category: (typeof PUSH_CATEGORIES)[number],
  enabled: boolean,
) {
  const { meta } = enabled
    ? await db()
        .prepare('delete from notification_mutes where user_id = ? and category = ?')
        .bind(userId, category)
        .run()
    : await db()
        .prepare(
          `insert into notification_mutes (user_id, category, created_at) values (?, ?, ?) on conflict do nothing`,
        )
        .bind(userId, category, nowIso())
        .run();
  if (meta.changes > 0) emitChanges({ users: [{ userId, kinds: ['notification_preference'] }] });
}
