import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { commit, writeApartment } from '../lib/write.ts';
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
  return commit({
    statements: [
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
          `insert into apartment_members (id, apartment_id, user_id, role, joined_at)
           values (?, ?, ?, 'admin', ?)`,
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
          `insert into settlement_periods (id, apartment_id, starts_on, ends_on, created_at)
           values (?, ?, ?, ?, ?)`,
        )
        .bind(newId(), id, period.startsOn, period.endsOn, now),
    ],
    events: [
      {
        apartmentId: id,
        actorId: creatorId,
        entityType: 'apartment',
        entityId: id,
        action: 'created',
      },
    ],
    result: id,
  });
}

export type MyApartment = {
  role: 'admin' | 'member';
  canAddExpense: boolean;
  apartment: Apartment;
};

/** The apartments the user currently belongs to, oldest membership first, with their role. */
export async function myApartments(userId: string): Promise<MyApartment[]> {
  const { results } = await db()
    .prepare(
      `select ${APARTMENT_COLUMNS}, m.role as member_role, m.can_add_expense as member_can_add
       from apartments a join apartment_members m on m.apartment_id = a.id
       where m.user_id = ? and m.left_at is null
       order by m.joined_at`,
    )
    .bind(userId)
    .all<ApartmentRow & { member_role: 'admin' | 'member'; member_can_add: number }>();
  return results.map(({ member_role, member_can_add, ...row }) => ({
    role: member_role,
    canAddExpense: member_can_add === 1,
    apartment: toApartment(row),
  }));
}

export async function getApartment(apartmentId: string): Promise<Apartment> {
  const row = await db()
    .prepare(`select ${APARTMENT_COLUMNS} from apartments a where a.id = ?`)
    .bind(apartmentId)
    .first<ApartmentRow>();
  if (!row) throw new AppError('apartment_not_found', 404);
  return toApartment(row);
}

export type ApartmentSettings = {
  name: string;
  location: string | null;
  showLocation: boolean;
  timezone: string;
  settlementDay: number;
  approvalDays: number;
};

const settingsOf = (a: Apartment) => ({
  name: a.name,
  location: a.location,
  show_location: a.showLocation,
  timezone: a.timezone,
  settlement_day: a.settlementDay,
  approval_days: a.approvalDays,
});

/** Changes an apartment's settings. Recorded only when something changed. Admins only. */
export async function updateSettings(
  apartmentId: string,
  adminId: string,
  input: ApartmentSettings,
): Promise<void> {
  if (!isValidTimezone(input.timezone)) throw new AppError('invalid_timezone', 422);
  await writeApartment(apartmentId, async () => {
    const before = await getApartment(apartmentId);
    const after = { ...before, ...input };
    const [was, now] = [settingsOf(before), settingsOf(after)];
    if (JSON.stringify(was) === JSON.stringify(now)) return { statements: [], result: undefined };
    return {
      statements: [
        db()
          .prepare(
            `update apartments set name = ?, location = ?, show_location = ?, timezone = ?,
               settlement_day = ?, approval_days = ?, updated_at = ? where id = ?`,
          )
          .bind(
            input.name,
            input.location,
            input.showLocation ? 1 : 0,
            input.timezone,
            input.settlementDay,
            input.approvalDays,
            nowIso(),
            apartmentId,
          ),
      ],
      events: [
        {
          apartmentId,
          actorId: adminId,
          entityType: 'apartment',
          entityId: apartmentId,
          action: 'settings_changed',
          details: { before: was, after: now },
        },
      ],
      result: undefined,
    };
  });
}

export type ReminderSchedule = {
  /** Days before a payment is due; null turns the reminder off. */
  dueReminderDays: number | null;
  /** Days before the settlement date; null turns the reminder off. */
  settlementReminderDays: number | null;
};

/** Sets how far ahead the apartment's reminders go out. Admins only. */
export async function updateReminders(
  apartmentId: string,
  adminId: string,
  schedule: ReminderSchedule,
): Promise<void> {
  await writeApartment(apartmentId, async () => {
    const before = await getApartment(apartmentId);
    if (
      before.dueReminderDays === schedule.dueReminderDays &&
      before.settlementReminderDays === schedule.settlementReminderDays
    )
      return { statements: [], result: undefined };
    return {
      statements: [
        db()
          .prepare(
            `update apartments set due_reminder_days = ?, settlement_reminder_days = ?, updated_at = ?
             where id = ?`,
          )
          .bind(schedule.dueReminderDays, schedule.settlementReminderDays, nowIso(), apartmentId),
      ],
      events: [
        {
          apartmentId,
          actorId: adminId,
          entityType: 'apartment',
          entityId: apartmentId,
          action: 'reminders_changed',
          details: {
            before: {
              due_reminder_days: before.dueReminderDays,
              settlement_reminder_days: before.settlementReminderDays,
            },
            after: {
              due_reminder_days: schedule.dueReminderDays,
              settlement_reminder_days: schedule.settlementReminderDays,
            },
          },
        },
      ],
      result: undefined,
    };
  });
}
