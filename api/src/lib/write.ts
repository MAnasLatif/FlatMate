import { env, waitUntil } from 'cloudflare:workers';

import { disconnect, emitChanges, type ChangeEvents } from '../events/broadcast.ts';
import { changesFor, eventStatements, type AuditEvent } from '../events/record.ts';
import { atomically, db, type Statement } from './db.ts';
import { AppError } from './errors.ts';

/** A change to commit: its statements, the activity it records, and what it returns. */
export type Write<T> = {
  statements: Statement[];
  events?: AuditEvent[];
  /** Change events beyond the ones the audit rows imply. */
  changes?: ChangeEvents;
  result: T;
};

/**
 * Runs a write as one transaction with its audit rows and notifications, then
 * tells the people affected. Everything after the commit is best effort: the
 * change has happened whatever a broadcast or the push queue does.
 */
export async function commit<T>(write: Write<T>, guard?: Statement): Promise<T> {
  const events = write.events ?? [];
  const statements = guard ? [guard, ...write.statements] : [...write.statements];
  const auditIndexes: number[] = [];
  for (const event of events) {
    auditIndexes.push(statements.length);
    statements.push(...eventStatements(event));
  }
  const results = await atomically(statements);
  const auditIds = auditIndexes
    .map((index) => (results[index]?.results[0] as { id?: number } | undefined)?.id)
    .filter((id): id is number => typeof id === 'number');
  afterCommit(events, auditIds, write.changes);
  return write.result;
}

function afterCommit(events: AuditEvent[], auditIds: number[], extra?: ChangeEvents): void {
  const changes = changesFor(events);
  emitChanges({
    apartments: [...(changes.apartments ?? []), ...(extra?.apartments ?? [])],
    users: [...(changes.users ?? []), ...(extra?.users ?? [])],
  });
  for (const event of events)
    if (
      event.entityType === 'member' &&
      (event.action === 'left' || event.action === 'removed') &&
      event.entityId
    )
      disconnect(event.apartmentId, event.entityId);
  if (auditIds.length > 0) waitUntil(deliverNotifications(auditIds));
}

/** Tells recipients' devices a notification exists, and queues its push. */
async function deliverNotifications(auditIds: number[]): Promise<void> {
  try {
    const { results } = await db()
      .prepare(
        `select id, user_id from notifications
         where audit_event_id in (select value from json_each(?))`,
      )
      .bind(JSON.stringify(auditIds))
      .all<{ id: string; user_id: string }>();
    await announceNotifications(results);
  } catch (error) {
    console.error('notifications not delivered', error instanceof Error ? error.message : error);
  }
}

/** Sends the change event and queues the push for notifications just created. */
export async function announceNotifications(
  results: { id: string; user_id: string }[],
): Promise<void> {
  if (results.length === 0) return;
  emitChanges({
    users: [...new Set(results.map((row) => row.user_id))].map((userId) => ({
      userId,
      kinds: ['notification'],
    })),
  });
  // A queue batch holds at most 100 messages.
  for (let start = 0; start < results.length; start += 100) {
    await env.PUSH_QUEUE.sendBatch(
      results.slice(start, start + 100).map((row) => ({ body: { notificationId: row.id } })),
    );
  }
}

const MAX_ATTEMPTS = 3;

/**
 * A write to one apartment. `build` reads what it needs and returns the
 * write; it commits behind a version guard, so if another write to the same
 * apartment lands in between, nothing is applied and `build` runs again on
 * fresh data. This replaces Postgres row locks: writes to one apartment are
 * serialized, and every check `build` makes holds when it commits.
 */
export async function writeApartment<T>(
  apartmentId: string,
  build: () => Promise<Write<T>>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    const version = await db()
      .prepare('select version from apartments where id = ?')
      .bind(apartmentId)
      .first<number>('version');
    if (version === null) throw new AppError('apartment_not_found', 404);
    const write = await build();
    // Nothing to change (an answer repeated, a setting already so): no guard,
    // so a no-op never makes a concurrent write start again.
    if (write.statements.length === 0 && !write.events?.length && !write.changes)
      return write.result;
    const guard = db()
      .prepare('insert into write_guards (apartment_id, expected_version) values (?, ?)')
      .bind(apartmentId, version);
    try {
      return await commit(write, guard);
    } catch (error) {
      const retry = error instanceof AppError && error.code === 'conflict_retry';
      if (!retry || attempt >= MAX_ATTEMPTS) throw error;
    }
  }
}
