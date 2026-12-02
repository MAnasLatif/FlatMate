import { env } from 'cloudflare:workers';

import { db } from '../lib/db.ts';
import { nowIso } from '../lib/time.ts';
import type { PushJob } from './push-job.ts';
import { notificationCategory, pushText } from './text.ts';

/**
 * Push delivery through Expo. Each new notification is a queue message; the
 * consumer sends it to every device of its recipient, keeps Expo's tickets to
 * check receipts later, and lets the queue retry what Expo could not take.
 */

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const EXPO_TIMEOUT_MS = 10_000;
const DAY_MS = 86_400_000;
/** Receipts are ready about 15 minutes after sending. */
const RECEIPT_DELAY_MS = 15 * 60 * 1000;
/** The Android channel the app creates; without it Android shows nothing. */
const ANDROID_CHANNEL_ID = 'default';

type Claimed = {
  id: string;
  user_id: string;
  type: string;
  created_at: string;
  push_status: string;
};
type ExpoTicket = { status: 'ok' | 'error'; id?: string; details?: { error?: string } };

const headers = () => ({
  'content-type': 'application/json',
  accept: 'application/json',
  ...(env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}),
});

const mark = (id: string, status: string, error: string | null, pushed: boolean) =>
  db()
    .prepare(
      `update notifications set push_status = ?, push_error = ?, push_attempts = push_attempts + 1,
         pushed_at = case when ? then ? else pushed_at end where id = ?`,
    )
    .bind(status, error, pushed ? 1 : 0, nowIso(), id);

/** Delivers one queue batch. Messages Expo could not take are retried with backoff. */
export async function deliverPushes(batch: MessageBatch<PushJob>): Promise<void> {
  const database = db();
  const ids = batch.messages.map((m) => m.body.notificationId);
  const { results: rows } = await database
    .prepare(
      `select id, user_id, type, created_at, push_status from notifications
       where id in (select value from json_each(?))`,
    )
    .bind(JSON.stringify(ids))
    .all<Claimed>();
  const byId = new Map(rows.map((row) => [row.id, row]));
  const users = [...new Set(rows.map((row) => row.user_id))];
  const [tokens, mutes] = await database.batch<{
    user_id: string;
    token?: string;
    category?: string;
  }>([
    database
      .prepare(
        'select user_id, token from push_tokens where user_id in (select value from json_each(?))',
      )
      .bind(JSON.stringify(users)),
    database
      .prepare(
        'select user_id, category from notification_mutes where user_id in (select value from json_each(?))',
      )
      .bind(JSON.stringify(users)),
  ]);
  const devices = new Map<string, string[]>();
  for (const row of tokens?.results ?? [])
    devices.set(row.user_id, [...(devices.get(row.user_id) ?? []), row.token as string]);
  const muted = new Set((mutes?.results ?? []).map((row) => `${row.user_id}|${row.category}`));

  const outgoing: { message: Message<PushJob>; notification: Claimed; token: string }[] = [];
  const updates: D1PreparedStatement[] = [];
  const statuses = new Map<string, { status: string; error: string | null; pushed: boolean }>();
  for (const message of batch.messages) {
    const notification = byId.get(message.body.notificationId);
    // Gone, or already handled by an earlier delivery of this message.
    if (
      !notification ||
      notification.push_status === 'sent' ||
      notification.push_status === 'skipped'
    ) {
      message.ack();
      continue;
    }
    const category = notificationCategory(notification.type);
    const reason =
      Date.parse(notification.created_at) < Date.now() - DAY_MS
        ? 'expired'
        : category && muted.has(`${notification.user_id}|${category}`)
          ? 'muted'
          : (devices.get(notification.user_id)?.length ?? 0) === 0
            ? 'no_device'
            : null;
    if (reason) {
      statuses.set(notification.id, { status: 'skipped', error: reason, pushed: false });
      message.ack();
      continue;
    }
    for (const token of devices.get(notification.user_id) ?? [])
      outgoing.push({ message, notification, token });
  }

  const tickets: { ticketId: string; notificationId: string; token: string }[] = [];
  const goneTokens = new Set<string>();
  const outcome = new Map<string, { ok: boolean; errors: Set<string> }>();
  // Expo takes at most 100 messages per request.
  for (let start = 0; start < outgoing.length; start += 100) {
    const chunk = outgoing.slice(start, start + 100);
    let results: ExpoTicket[];
    try {
      const response = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(
          chunk.map(({ notification, token }) => ({
            to: token,
            title: 'FlatMate',
            body: pushText(notification.type),
            // The app opens the notification by its id and checks access there.
            data: { notificationId: notification.id },
            channelId: ANDROID_CHANNEL_ID,
            sound: 'default',
            priority: 'high',
          })),
        ),
        signal: AbortSignal.timeout(EXPO_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`Expo HTTP ${response.status}`);
      results = ((await response.json()) as { data?: ExpoTicket[] }).data ?? [];
    } catch (error) {
      console.error('push not sent', error instanceof Error ? error.message : 'unknown');
      results = [];
    }
    chunk.forEach(({ notification, token }, index) => {
      const ticket = results[index];
      const state = outcome.get(notification.id) ?? { ok: false, errors: new Set<string>() };
      if (ticket?.status === 'ok' && ticket.id) {
        state.ok = true;
        tickets.push({ ticketId: ticket.id, notificationId: notification.id, token });
      } else {
        const error = ticket?.details?.error ?? 'ExpoUnreachable';
        state.errors.add(error);
        if (error === 'DeviceNotRegistered') goneTokens.add(token);
      }
      outcome.set(notification.id, state);
    });
  }

  const checkAfter = new Date(Date.now() + RECEIPT_DELAY_MS).toISOString();
  for (const ticket of tickets)
    updates.push(
      database
        .prepare(
          `insert into push_tickets (ticket_id, notification_id, token, check_after) values (?, ?, ?, ?)
           on conflict (ticket_id) do nothing`,
        )
        .bind(ticket.ticketId, ticket.notificationId, ticket.token, checkAfter),
    );
  for (const token of goneTokens)
    updates.push(database.prepare('delete from push_tokens where token = ?').bind(token));
  const retry = new Set<Message<PushJob>>();
  for (const { message, notification } of outgoing) {
    const state = outcome.get(notification.id);
    if (!state) continue;
    const allGone = [...state.errors].every((e) => e === 'DeviceNotRegistered');
    if (state.ok) statuses.set(notification.id, { status: 'sent', error: null, pushed: true });
    else if (allGone)
      statuses.set(notification.id, {
        status: 'skipped',
        error: 'DeviceNotRegistered',
        pushed: false,
      });
    else {
      statuses.set(notification.id, {
        status: 'failed',
        error: [...state.errors].join(',').slice(0, 200),
        pushed: false,
      });
      retry.add(message);
    }
  }
  for (const [id, { status, error, pushed }] of statuses)
    updates.push(mark(id, status, error, pushed));
  if (updates.length > 0) await database.batch(updates);
  for (const message of batch.messages) {
    if (retry.has(message))
      message.retry({ delaySeconds: Math.min(2 ** message.attempts * 30, 3600) });
    else message.ack();
  }
}

/**
 * Checks Expo's receipts for pushes sent a while ago. A device that is no
 * longer registered loses its token; credential errors are logged loudly,
 * since every push fails until a maintainer fixes them.
 */
export async function checkReceipts(): Promise<void> {
  const database = db();
  const now = nowIso();
  await database
    .prepare('delete from push_tickets where created_at < ?')
    .bind(new Date(Date.now() - DAY_MS).toISOString())
    .run();
  const { results } = await database
    .prepare(
      'select ticket_id, token from push_tickets where check_after <= ? order by check_after limit 1000',
    )
    .bind(now)
    .all<{ ticket_id: string; token: string }>();
  if (results.length === 0) return;
  let receipts: Record<string, ExpoTicket>;
  try {
    const response = await fetch(EXPO_RECEIPTS_URL, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ ids: results.map((r) => r.ticket_id) }),
      signal: AbortSignal.timeout(EXPO_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Expo HTTP ${response.status}`);
    receipts = ((await response.json()) as { data?: Record<string, ExpoTicket> }).data ?? {};
  } catch (error) {
    console.error('push receipts not checked', error instanceof Error ? error.message : 'unknown');
    return;
  }
  const statements = [];
  for (const { ticket_id, token } of results) {
    const receipt = receipts[ticket_id];
    if (!receipt) continue;
    const error = receipt.details?.error;
    if (receipt.status === 'error' && error === 'DeviceNotRegistered')
      statements.push(database.prepare('delete from push_tokens where token = ?').bind(token));
    if (
      receipt.status === 'error' &&
      ['InvalidCredentials', 'MismatchSenderId', 'InvalidProviderToken'].includes(error ?? '')
    )
      console.error('push credentials rejected', error);
    statements.push(
      database.prepare('delete from push_tickets where ticket_id = ?').bind(ticket_id),
    );
  }
  if (statements.length > 0) await database.batch(statements);
}
