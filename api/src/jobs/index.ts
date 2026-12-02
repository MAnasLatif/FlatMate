import type { AuditEvent } from '../events/record.ts';
import { pairBalancesNow } from '../ledger/balances.ts';
import { db } from '../lib/db.ts';
import { addDays, nowIso, todayIn } from '../lib/time.ts';
import { announceNotifications, writeApartment } from '../lib/write.ts';
import { checkReceipts } from '../notifications/push.ts';
import { chargeNextPeriod, dueTemplates } from '../recurring/service.ts';
import { closePeriod, duePeriods } from '../settlement/service.ts';

/**
 * Scheduled work (SRS section 8). Every job can run twice without doing its
 * work twice: finalization checks state behind the apartment's version
 * guard, charges are unique per period, reminders per key.
 */

/** Apartments per run, so one run stays well inside D1's per-invocation query limit. */
const APARTMENTS_PER_RUN = 40;
const PER_APARTMENT = 100;
/** Reminders go out from this local hour on. */
const REMINDER_HOUR = 9;

async function logged(name: string, job: () => Promise<number>): Promise<void> {
  try {
    const done = await job();
    if (done > 0) console.log(JSON.stringify({ job: name, done }));
  } catch (error) {
    // Visible to maintainers in Workers logs; the next run tries again.
    console.error(
      JSON.stringify({ job: name, error: error instanceof Error ? error.message : String(error) }),
    );
  }
}

/**
 * Expenses and payments whose objection window has closed become final. A
 * final payment is "confirmed by app policy": nobody objected in time; it is
 * not bank verification (SRS section 1).
 */
async function finalizeDue(table: 'expenses' | 'payments'): Promise<number> {
  const now = nowIso();
  const { results } = await db()
    .prepare(
      `select distinct apartment_id from ${table} where status = 'provisional' and finalize_after <= ? limit ?`,
    )
    .bind(now, APARTMENTS_PER_RUN)
    .all<{ apartment_id: string }>();
  let finalized = 0;
  for (const { apartment_id: apartmentId } of results) {
    finalized += await writeApartment(apartmentId, async () => {
      const { results: due } = await db()
        .prepare(
          `select id from ${table} where apartment_id = ? and status = 'provisional' and finalize_after <= ?
           order by finalize_after limit ?`,
        )
        .bind(apartmentId, now, PER_APARTMENT)
        .all<{ id: string }>();
      const events: AuditEvent[] = due.map((row) => ({
        apartmentId,
        actorId: null,
        entityType: table === 'expenses' ? 'expense' : 'payment',
        entityId: row.id,
        action: table === 'expenses' ? 'finalized' : 'confirmed_by_app_policy',
      }));
      return {
        statements: due.map((row) =>
          db()
            .prepare(`update ${table} set status = 'final', finalized_at = ? where id = ?`)
            .bind(now, row.id),
        ),
        events,
        result: due.length,
      };
    });
  }
  return finalized;
}

async function closeDuePeriods(): Promise<number> {
  let closed = 0;
  for (const id of await duePeriods(APARTMENTS_PER_RUN)) if (await closePeriod(id)) closed += 1;
  return closed;
}

async function chargeRecurring(): Promise<number> {
  let charged = 0;
  for (const id of await dueTemplates(APARTMENTS_PER_RUN))
    if (await chargeNextPeriod(id)) charged += 1;
  return charged;
}

type Reminder = {
  user_id: string;
  apartment_id: string;
  type: string;
  record_type: string;
  record_id: string;
  reminder_key: string;
};

async function insertReminders(rows: Reminder[]): Promise<number> {
  if (rows.length === 0) return 0;
  const database = db();
  const now = nowIso();
  const results = await database.batch<{ id: string; user_id: string }>(
    rows.map((r) =>
      database
        .prepare(
          `insert into notifications (id, user_id, apartment_id, type, record_type, record_id, reminder_key, created_at)
           values (?, ?, ?, ?, ?, ?, ?, ?)
           on conflict (user_id, reminder_key) where reminder_key is not null do nothing
           returning id, user_id`,
        )
        .bind(
          crypto.randomUUID(),
          r.user_id,
          r.apartment_id,
          r.type,
          r.record_type,
          r.record_id,
          r.reminder_key,
          now,
        ),
    ),
  );
  const created = results.flatMap((r) => r.results);
  await announceNotifications(created);
  return created.length;
}

/** The hour of the day it is in `timezone`. */
const localHour = (timezone: string, at = new Date()) =>
  Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(at),
  );

/**
 * Bills due soon go to whoever was asked to pay them, or the admins; the
 * settlement reminder goes to everyone who owes something (FR-08.2).
 */
async function sendDueReminders(): Promise<number> {
  const { results: apartments } = await db()
    .prepare(
      `select id, timezone, due_reminder_days, settlement_reminder_days from apartments
       where due_reminder_days is not null or settlement_reminder_days is not null`,
    )
    .all<{
      id: string;
      timezone: string;
      due_reminder_days: number | null;
      settlement_reminder_days: number | null;
    }>();
  let sent = 0;
  for (const apartment of apartments) {
    if (localHour(apartment.timezone) < REMINDER_HOUR) continue;
    const today = todayIn(apartment.timezone);
    const database = db();
    const rows: Reminder[] = [];
    if (apartment.due_reminder_days !== null) {
      const { results: bills } = await database
        .prepare(
          `select x.id, x.due_date, x.collector_id,
             exists (select 1 from apartment_members m
                     where m.apartment_id = x.apartment_id and m.user_id = x.collector_id and m.left_at is null) as collector_here
           from expenses x
           where x.apartment_id = ? and x.paid_status = 'unpaid' and x.status <> 'void'
             and x.due_date is not null and x.due_date >= ? and x.due_date <= ?`,
        )
        .bind(apartment.id, today, addDays(today, apartment.due_reminder_days))
        .all<{
          id: string;
          due_date: string;
          collector_id: string | null;
          collector_here: number;
        }>();
      const { results: admins } = await database
        .prepare(
          `select user_id from apartment_members where apartment_id = ? and left_at is null and role = 'admin'`,
        )
        .bind(apartment.id)
        .all<{ user_id: string }>();
      for (const bill of bills) {
        const type = bill.due_date === today ? 'reminder.bill_due_today' : 'reminder.bill_due_soon';
        const to =
          bill.collector_id && bill.collector_here
            ? [bill.collector_id]
            : admins.map((a) => a.user_id);
        for (const user_id of to)
          rows.push({
            user_id,
            apartment_id: apartment.id,
            type,
            record_type: 'expense',
            record_id: bill.id,
            reminder_key: `${type}:${bill.id}:${bill.due_date}`,
          });
      }
    }
    if (apartment.settlement_reminder_days !== null) {
      const period = await database
        .prepare(
          `select id, ends_on from settlement_periods where apartment_id = ? and state = 'open'`,
        )
        .bind(apartment.id)
        .first<{ id: string; ends_on: string }>();
      if (
        period &&
        today >= addDays(period.ends_on, 1 - apartment.settlement_reminder_days) &&
        today <= period.ends_on
      ) {
        // Whoever owes on each pair's net payable balance; held amounts wait.
        const members = new Set(
          (
            await database
              .prepare(
                'select user_id from apartment_members where apartment_id = ? and left_at is null',
              )
              .bind(apartment.id)
              .all<{ user_id: string }>()
          ).results.map((m) => m.user_id),
        );
        const debtors = new Set<string>();
        for (const pair of await pairBalancesNow(apartment.id)) {
          const payable = pair.finalMinor + pair.provisionalMinor;
          const debtor = payable > 0 ? pair.memberA : pair.memberB;
          if (payable !== 0 && members.has(debtor)) debtors.add(debtor);
        }
        for (const user_id of debtors)
          rows.push({
            user_id,
            apartment_id: apartment.id,
            type: 'reminder.settlement_soon',
            record_type: 'settlement',
            record_id: period.id,
            reminder_key: `reminder.settlement_soon:${period.id}`,
          });
      }
    }
    sent += await insertReminders(rows);
  }
  return sent;
}

/** Tells everyone in an apartment when a budget reaches 80% and 100% in a month (FR-10.4). */
async function sendBudgetAlerts(): Promise<number> {
  const { results: budgets } = await db()
    .prepare(
      `select b.id, b.apartment_id, b.category_id, b.limit_minor, a.timezone from budgets b
       join apartments a on a.id = b.apartment_id
       left join expense_categories c on c.id = b.category_id
       where b.category_id is null or c.archived_at is null`,
    )
    .all<{
      id: string;
      apartment_id: string;
      category_id: string | null;
      limit_minor: number;
      timezone: string;
    }>();
  let sent = 0;
  const database = db();
  for (const budget of budgets) {
    const month = `${todayIn(budget.timezone).slice(0, 7)}-01`;
    const spent =
      (await database
        .prepare(
          `select coalesce(sum(amount_minor), 0) as n from expenses
           where apartment_id = ? and status <> 'void' and expense_date >= ? and expense_date < date(?, '+1 month')
             and (? is null or category_id = ?)`,
        )
        .bind(budget.apartment_id, month, month, budget.category_id, budget.category_id)
        .first<number>('n')) ?? 0;
    const level =
      spent >= budget.limit_minor ? 100 : spent * 5 >= budget.limit_minor * 4 ? 80 : null;
    if (level === null) continue;
    const raised = await database
      .prepare(
        `insert into budget_alerts (budget_id, month, level) values (?, ?, ?)
         on conflict (budget_id, month) do update set level = excluded.level where budget_alerts.level < excluded.level
         returning level`,
      )
      .bind(budget.id, month, level)
      .first<number>('level');
    if (raised === null) continue;
    const { results: members } = await database
      .prepare('select user_id from apartment_members where apartment_id = ? and left_at is null')
      .bind(budget.apartment_id)
      .all<{ user_id: string }>();
    sent += await insertReminders(
      members.map(({ user_id }) => ({
        user_id,
        apartment_id: budget.apartment_id,
        type: level === 100 ? 'budget.over_limit' : 'budget.near_limit',
        record_type: 'apartment',
        record_id: budget.apartment_id,
        reminder_key: `budget:${budget.id}:${month}:${level}`,
      })),
    );
  }
  return sent;
}

/** Runs the jobs for one cron schedule (see cloudflare.config.ts). */
export async function runScheduled(cron: string): Promise<void> {
  if (cron === '*/5 * * * *') {
    await logged('finalize_expenses', () => finalizeDue('expenses'));
    await logged('finalize_payments', () => finalizeDue('payments'));
    await logged('budget_alerts', sendBudgetAlerts);
  } else if (cron === '*/15 * * * *') {
    await logged('due_reminders', sendDueReminders);
    await logged('recurring_charges', chargeRecurring);
    await logged('push_receipts', async () => {
      await checkReceipts();
      return 0;
    });
  } else if (cron === '5 * * * *') {
    await logged('close_periods', closeDuePeriods);
  }
}

export const jobs = {
  finalizeDue,
  closeDuePeriods,
  chargeRecurring,
  sendDueReminders,
  sendBudgetAlerts,
};
