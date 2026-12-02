import { db, atomically, type Statement } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { isValidTimezone, nowIso, periodContaining, todayIn } from '../lib/time.ts';

/** The categories every new apartment starts with. */
export const DEFAULT_CATEGORIES = [
  'Groceries',
  'Household',
  'Cleaning',
  'Maintenance',
  'Other',
] as const;

export type NewApartment = {
  name: string;
  location: string | null;
  showLocation: boolean;
  currency: string;
  timezone: string;
  settlementDay: number;
  approvalDays: number;
};

export type Apartment = {
  id: string;
  name: string;
  location: string | null;
  showLocation: boolean;
  currency: string;
  timezone: string;
  settlementDay: number;
  approvalDays: number;
  dueReminderDays: number | null;
  settlementReminderDays: number | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

type ApartmentRow = {
  id: string;
  name: string;
  location: string | null;
  show_location: number;
  currency: string;
  timezone: string;
  settlement_day: number;
  approval_days: number;
  due_reminder_days: number | null;
  settlement_reminder_days: number | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

const APARTMENT_COLUMNS = `a.id, a.name, a.location, a.show_location, a.currency, a.timezone,
  a.settlement_day, a.approval_days, a.due_reminder_days, a.settlement_reminder_days,
  a.created_by, a.created_at, a.updated_at`;

export const toApartment = (row: ApartmentRow): Apartment => ({
  id: row.id,
  name: row.name,
  location: row.location,
  showLocation: row.show_location === 1,
  currency: row.currency,
  timezone: row.timezone,
  settlementDay: row.settlement_day,
  approvalDays: row.approval_days,
  dueReminderDays: row.due_reminder_days,
  settlementReminderDays: row.settlement_reminder_days,
  createdBy: row.created_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** An audit row in the same transaction as the change it records. */
export function auditStatement(event: {
  apartmentId: string;
  actorId: string | null;
  entityType: string;
  entityId: string | null;
  action: string;
  details?: Record<string, unknown>;
}): Statement {
  return db()
    .prepare(
      `insert into audit_events (apartment_id, actor_id, entity_type, entity_id, action, details)
       values (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      event.apartmentId,
      event.actorId,
      event.entityType,
      event.entityId,
      event.action,
      JSON.stringify(event.details ?? {}),
    );
}

/**
 * Creates an apartment with the creator as its admin, the default
 * categories and its first settlement period, in one transaction.
 */
export async function createApartment(creatorId: string, input: NewApartment): Promise<string> {
  if (!isValidTimezone(input.timezone)) throw new AppError('invalid_timezone', 422);
  const id = newId();
  const now = nowIso();
  const period = periodContaining(todayIn(input.timezone), input.settlementDay);
  const database = db();
  await atomically([
    database
      .prepare(
        `insert into apartments (id, name, location, show_location, currency, timezone,
           settlement_day, approval_days, created_by, created_at, updated_at)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.name,
        input.location,
        input.showLocation ? 1 : 0,
        input.currency,
        input.timezone,
        input.settlementDay,
        input.approvalDays,
        creatorId,
        now,
        now,
      ),
    database
      .prepare(
        `insert into apartment_members (id, apartment_id, user_id, role, joined_at) values (?, ?, ?, 'admin', ?)`,
      )
      .bind(newId(), id, creatorId, now),
    ...DEFAULT_CATEGORIES.map((name) =>
      database
        .prepare(
          'insert into expense_categories (id, apartment_id, name, created_at) values (?, ?, ?, ?)',
        )
        .bind(newId(), id, name, now),
    ),
    database
      .prepare(
        'insert into settlement_periods (id, apartment_id, starts_on, ends_on, created_at) values (?, ?, ?, ?, ?)',
      )
      .bind(newId(), id, period.startsOn, period.endsOn, now),
    auditStatement({
      apartmentId: id,
      actorId: creatorId,
      entityType: 'apartment',
      entityId: id,
      action: 'created',
    }),
  ]);
  return id;
}

/** The apartments the user currently belongs to, newest membership first. */
export async function myApartments(userId: string): Promise<Apartment[]> {
  const { results } = await db()
    .prepare(
      `select ${APARTMENT_COLUMNS}
       from apartments a join apartment_members m on m.apartment_id = a.id
       where m.user_id = ? and m.left_at is null
       order by m.joined_at desc`,
    )
    .bind(userId)
    .all<ApartmentRow>();
  return results.map(toApartment);
}

export async function getApartment(apartmentId: string): Promise<Apartment> {
  const row = await db()
    .prepare(`select ${APARTMENT_COLUMNS} from apartments a where a.id = ?`)
    .bind(apartmentId)
    .first<ApartmentRow>();
  if (!row) throw new AppError('apartment_not_found', 404);
  return toApartment(row);
}
