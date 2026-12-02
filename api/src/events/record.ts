import { db, type Statement } from '../lib/db.ts';
import type { ChangeEvents } from './broadcast.ts';

/**
 * One entry in an apartment's activity (`audit_events`). Every financial or
 * membership write records its events in the same batch as the change, and
 * the notifications they cause go in with them. This replaces the Postgres
 * triggers on audit_events.
 */
export type AuditEvent = {
  apartmentId: string;
  actorId: string | null;
  entityType: string;
  entityId: string | null;
  action: string;
  details?: Record<string, unknown>;
};

// A random UUID v4 made inside SQLite, for rows an INSERT ... SELECT creates.
const SQL_UUID = `lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
  substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) ||
  substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))`;

/**
 * Who a notification goes to: SQL returning `user_id` and `record_id`, with
 * its parameters. It runs after the change, so it sees the new state.
 */
type Recipients = { type: string; recordType: string; sql: string; params: unknown[] };

const CURRENT_ADMINS = `select user_id, ? as record_id from apartment_members
  where apartment_id = ? and left_at is null and role = 'admin'`;

const one = (userId: unknown, recordId: unknown) => ({
  sql: 'select ? as user_id, ? as record_id where ? is not null',
  params: [userId, recordId, userId],
});

const detail = (event: AuditEvent, key: string) => event.details?.[key] ?? null;

/** The notifications an event causes (SRS section 8). Extended as each module lands. */
function recipients(event: AuditEvent): Recipients[] {
  const type = `${event.entityType}.${event.action}`;
  const { apartmentId, entityId } = event;
  switch (type) {
    case 'member.joined':
    case 'member.left':
    case 'member.removed': {
      const admins: Recipients = {
        type,
        recordType: 'members',
        sql: `${CURRENT_ADMINS} and user_id <> ?`,
        params: [entityId, apartmentId, entityId],
      };
      if (event.action !== 'removed') return [admins];
      // The removed member still sees the apartment as a former member.
      return [
        admins,
        { type: 'member.you_were_removed', recordType: 'apartment', ...one(entityId, apartmentId) },
      ];
    }
    case 'member.role_changed':
    case 'member.expense_permission_changed':
      return [{ type, recordType: 'members', ...one(entityId, entityId) }];
    case 'join_request.requested':
      // Every admin can decide; the first to act does.
      return [
        { type, recordType: 'members', sql: CURRENT_ADMINS, params: [entityId, apartmentId] },
      ];
    case 'join_request.approved':
      return [{ type, recordType: 'apartment', ...one(detail(event, 'user_id'), apartmentId) }];
    case 'join_request.declined':
      // They cannot open the apartment, so the notification leads home.
      return [{ type, recordType: 'join_request', ...one(detail(event, 'user_id'), entityId) }];
    case 'rejoin_invite.sent':
      return [{ type, recordType: 'rejoin_invite', ...one(detail(event, 'user_id'), entityId) }];
    case 'rejoin_invite.declined':
      // The admin who invited, if they still are one. Accepting is told as member.joined.
      return [
        {
          type,
          recordType: 'members',
          sql: `${CURRENT_ADMINS} and user_id = ?`,
          params: [entityId, apartmentId, detail(event, 'invited_by')],
        },
      ];
    default:
      return [];
  }
}

/**
 * The statements that record `event`: its audit row (returning the id) and
 * one insert per kind of recipient. The inserts must follow the audit row
 * directly: they find it as the newest audit id, which holds because D1 runs
 * a batch alone.
 */
export function eventStatements(event: AuditEvent): Statement[] {
  const database = db();
  const audit = database
    .prepare(
      `insert into audit_events (apartment_id, actor_id, entity_type, entity_id, action, details)
       values (?, ?, ?, ?, ?, ?) returning id`,
    )
    .bind(
      event.apartmentId,
      event.actorId,
      event.entityType,
      event.entityId,
      event.action,
      JSON.stringify(event.details ?? {}),
    );
  const notifications = recipients(event).map((r) =>
    database
      .prepare(
        `insert into notifications
           (id, user_id, apartment_id, audit_event_id, type, record_type, record_id, actor_id)
         select ${SQL_UUID}, r.user_id, ?, (select max(id) from audit_events), ?, ?, r.record_id, ?
         from (${r.sql}) r
         where r.user_id is not ?
         on conflict do nothing`,
      )
      .bind(event.apartmentId, r.type, r.recordType, event.actorId, ...r.params, event.actorId),
  );
  return [audit, ...notifications];
}

/** Which change events a set of audit rows sends (kinds only, never ids). */
export function changesFor(events: AuditEvent[]): ChangeEvents {
  const apartments = new Map<string, Set<string>>();
  const people = new Set<string>();
  for (const event of events) {
    const kinds = apartments.get(event.apartmentId) ?? new Set<string>();
    kinds.add(event.entityType);
    apartments.set(event.apartmentId, kinds);

    // Whose list of apartments, requests or invitations changes.
    if (event.entityType === 'member' && event.entityId && event.action !== 'hidden')
      people.add(event.entityId);
    if (event.entityType === 'apartment' && event.action === 'created' && event.actorId)
      people.add(event.actorId);
    const subject = detail(event, 'user_id');
    if (
      (event.entityType === 'join_request' || event.entityType === 'rejoin_invite') &&
      typeof subject === 'string'
    )
      people.add(subject);
  }
  return {
    apartments: [...apartments].map(([apartmentId, kinds]) => ({
      apartmentId,
      kinds: [...kinds],
    })),
    users: [...people].map((userId) => ({ userId, kinds: ['membership'] })),
  };
}
