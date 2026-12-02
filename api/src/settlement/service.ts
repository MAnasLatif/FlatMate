import type { AuditEvent } from '../events/record.ts';
import {
  myBalances,
  myPairBalances,
  pairBalancesNow,
  type PairTotals,
} from '../ledger/balances.ts';
import { db, type Statement } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import {
  addDays,
  nextSettlementDate,
  nowIso,
  periodContaining,
  todayIn,
  type IsoDate,
} from '../lib/time.ts';
import { writeApartment } from '../lib/write.ts';

/**
 * Settlement periods run from one settlement day to the day before the next,
 * in the apartment's time zone. Closing one snapshots every pair's balance;
 * nothing is zeroed, and unresolved amounts carry into the next period (SRS
 * section 9).
 */

export type Period = { id: string; startsOn: IsoDate; endsOn: IsoDate };

type PeriodRow = {
  id: string;
  apartment_id: string;
  starts_on: string;
  ends_on: string;
  state: 'open' | 'closed';
  closed_at: string | null;
  open_dispute_count: number | null;
};

const toPeriod = (row: PeriodRow): Period => ({
  id: row.id,
  startsOn: row.starts_on,
  endsOn: row.ends_on,
});

function openPeriodRow(apartmentId: string) {
  return db()
    .prepare(`select * from settlement_periods where apartment_id = ? and state = 'open'`)
    .bind(apartmentId)
    .first<PeriodRow>();
}

/** The open period, opened now if none is (an apartment always has one). */
export async function ensureOpenPeriod(apartmentId: string): Promise<Period> {
  const open = await openPeriodRow(apartmentId);
  if (open) return toPeriod(open);
  const apartment = await db()
    .prepare('select timezone, settlement_day from apartments where id = ?')
    .bind(apartmentId)
    .first<{ timezone: string; settlement_day: number }>();
  if (!apartment) throw new AppError('apartment_not_found', 404);
  const period = periodContaining(todayIn(apartment.timezone), apartment.settlement_day);
  try {
    await db()
      .prepare(
        `insert into settlement_periods (id, apartment_id, starts_on, ends_on, created_at)
         values (?, ?, ?, ?, ?)`,
      )
      .bind(newId(), apartmentId, period.startsOn, period.endsOn, nowIso())
      .run();
  } catch {
    // Opened by someone else at the same moment.
  }
  const opened = await openPeriodRow(apartmentId);
  if (!opened) throw new Error(`apartment ${apartmentId} has no open period`);
  return toPeriod(opened);
}

async function openDisputeCount(apartmentId: string): Promise<number> {
  const count = await db()
    .prepare(
      `select (select count(*) from disputes where apartment_id = ?1 and state <> 'resolved')
            + (select count(*) from payment_disputes where apartment_id = ?1 and state = 'open') as n`,
    )
    .bind(apartmentId)
    .first<number>('n');
  return count ?? 0;
}

/**
 * Closes a period that has ended: the balance snapshot, the next period, and
 * an activity entry that tells every member. Safe to run twice.
 */
export async function closePeriod(periodId: string): Promise<boolean> {
  const first = await db()
    .prepare('select apartment_id from settlement_periods where id = ?')
    .bind(periodId)
    .first<string>('apartment_id');
  if (!first) return false;
  return writeApartment(first, async () => {
    const period = await db()
      .prepare('select * from settlement_periods where id = ?')
      .bind(periodId)
      .first<PeriodRow>();
    if (!period || period.state !== 'open') return { statements: [], result: false };
    const apartment = await db()
      .prepare('select settlement_day from apartments where id = ?')
      .bind(period.apartment_id)
      .first<number>('settlement_day');
    const at = nowIso();
    const nextStart = addDays(period.ends_on, 1);
    const database = db();
    const balances = (await pairBalancesNow(period.apartment_id)).filter(
      (b) => b.finalMinor !== 0 || b.provisionalMinor !== 0 || b.disputedMinor !== 0,
    );
    const statements: Statement[] = [
      ...balances.map((b) =>
        database
          .prepare(
            `insert into settlement_balances (period_id, member_a, member_b, final_minor, provisional_minor, disputed_minor)
             values (?, ?, ?, ?, ?, ?)`,
          )
          .bind(period.id, b.memberA, b.memberB, b.finalMinor, b.provisionalMinor, b.disputedMinor),
      ),
      database
        .prepare(
          `update settlement_periods set state = 'closed', closed_at = ?, open_dispute_count = ? where id = ?`,
        )
        .bind(at, await openDisputeCount(period.apartment_id), period.id),
      database
        .prepare(
          `insert into settlement_periods (id, apartment_id, starts_on, ends_on, created_at)
           values (?, ?, ?, ?, ?)`,
        )
        .bind(
          newId(),
          period.apartment_id,
          nextStart,
          addDays(nextSettlementDate(nextStart, apartment ?? 1), -1),
          at,
        ),
    ];
    const event: AuditEvent = {
      apartmentId: period.apartment_id,
      actorId: null,
      entityType: 'settlement_period',
      entityId: period.id,
      action: 'closed',
      details: { starts_on: period.starts_on, ends_on: period.ends_on },
    };
    return { statements, events: [event], result: true };
  });
}

/** Every open period whose last day has passed in its apartment's time zone. */
export async function duePeriods(limit = 50): Promise<string[]> {
  const { results } = await db()
    .prepare(
      `select sp.id, sp.ends_on, a.timezone from settlement_periods sp
       join apartments a on a.id = sp.apartment_id
       where sp.state = 'open' and sp.ends_on < ?
       order by sp.ends_on limit ?`,
    )
    // Coarse filter in UTC terms (no zone is more than a day ahead), then exact per zone.
    .bind(addDays(todayIn('UTC'), 1), limit)
    .all<{ id: string; ends_on: string; timezone: string }>();
  return results.filter((p) => p.ends_on < todayIn(p.timezone)).map((p) => p.id);
}

export type PreviewRow = {
  counterpartyId: string;
  oweMinor: number;
  owedMinor: number;
  heldOweMinor: number;
  heldOwedMinor: number;
};

/** The open period and what the caller would settle with each person now. */
export async function settlementPreview(
  apartmentId: string,
  me: string,
): Promise<{ period: Period; rows: PreviewRow[] }> {
  const period = await ensureOpenPeriod(apartmentId);
  const rows = (await myPairBalances(apartmentId, me))
    .map((b) => ({
      counterpartyId: b.counterpartyId,
      oweMinor: b.owe.finalMinor + b.owe.provisionalMinor,
      owedMinor: b.owed.finalMinor + b.owed.provisionalMinor,
      heldOweMinor: b.owe.disputedMinor,
      heldOwedMinor: b.owed.disputedMinor,
    }))
    .filter((r) => r.oweMinor || r.owedMinor || r.heldOweMinor || r.heldOwedMinor);
  return { period, rows };
}

export type ClosedPeriod = Period & {
  closedAt: string;
  openDisputeCount: number;
  balances: PairTotals[];
};

export const CLOSED_PERIODS_PAGE_SIZE = 6;

export async function closedPeriods(apartmentId: string, page: number): Promise<ClosedPeriod[]> {
  const { results } = await db()
    .prepare(
      `select p.*, (select json_group_array(json_object('memberA', b.member_a, 'memberB', b.member_b,
                      'finalMinor', b.final_minor, 'provisionalMinor', b.provisional_minor,
                      'disputedMinor', b.disputed_minor))
                    from settlement_balances b where b.period_id = p.id) as balances
       from settlement_periods p
       where p.apartment_id = ? and p.state = 'closed'
       order by p.starts_on desc limit ? offset ?`,
    )
    .bind(apartmentId, CLOSED_PERIODS_PAGE_SIZE, page * CLOSED_PERIODS_PAGE_SIZE)
    .all<PeriodRow & { balances: string }>();
  return results.map((row) => ({
    ...toPeriod(row),
    closedAt: row.closed_at ?? '',
    openDisputeCount: row.open_dispute_count ?? 0,
    balances: JSON.parse(row.balances) as PairTotals[],
  }));
}

export type StatementPeriod = Period & { state: 'open' | 'closed' };

/** The latest periods, for picking a statement. */
export async function statementPeriods(apartmentId: string): Promise<StatementPeriod[]> {
  const { results } = await db()
    .prepare(
      `select * from settlement_periods where apartment_id = ? order by starts_on desc limit 24`,
    )
    .bind(apartmentId)
    .all<PeriodRow>();
  return results.map((row) => ({ ...toPeriod(row), state: row.state }));
}

async function findPeriod(apartmentId: string, periodId: string): Promise<PeriodRow> {
  const row = await db()
    .prepare('select * from settlement_periods where id = ? and apartment_id = ?')
    .bind(periodId, apartmentId)
    .first<PeriodRow>();
  if (!row) throw new AppError('period_not_found', 404);
  return row;
}

type PeriodPair = {
  memberA: string;
  memberB: string;
  openingMinor: number;
  openingDisputedMinor: number;
  closingMinor: number;
  closingDisputedMinor: number;
};

/** Each pair's payable and disputed balance at the start and end of a period. */
async function periodPairBalances(period: PeriodRow): Promise<PeriodPair[]> {
  const database = db();
  const snapshot = (periodId: string) =>
    database
      .prepare(
        `select member_a as memberA, member_b as memberB, final_minor as finalMinor,
           provisional_minor as provisionalMinor, disputed_minor as disputedMinor
         from settlement_balances where period_id = ?`,
      )
      .bind(periodId)
      .all<PairTotals>()
      .then((r) => r.results);
  const previous = await database
    .prepare(
      `select id from settlement_periods where apartment_id = ? and state = 'closed' and ends_on = ?`,
    )
    .bind(period.apartment_id, addDays(period.starts_on, -1))
    .first<string>('id');
  const opening = previous ? await snapshot(previous) : [];
  const closing =
    period.state === 'closed'
      ? await snapshot(period.id)
      : await pairBalancesNow(period.apartment_id);
  const pairs = new Map<string, PeriodPair>();
  const at = (a: string, b: string) => {
    const key = `${a}|${b}`;
    const pair = pairs.get(key) ?? {
      memberA: a,
      memberB: b,
      openingMinor: 0,
      openingDisputedMinor: 0,
      closingMinor: 0,
      closingDisputedMinor: 0,
    };
    pairs.set(key, pair);
    return pair;
  };
  for (const b of opening) {
    const pair = at(b.memberA, b.memberB);
    pair.openingMinor = b.finalMinor + b.provisionalMinor;
    pair.openingDisputedMinor = b.disputedMinor;
  }
  for (const b of closing) {
    const pair = at(b.memberA, b.memberB);
    pair.closingMinor = b.finalMinor + b.provisionalMinor;
    pair.closingDisputedMinor = b.disputedMinor;
  }
  return [...pairs.values()].filter(
    (p) => p.openingMinor || p.openingDisputedMinor || p.closingMinor || p.closingDisputedMinor,
  );
}

/** The local date a payment was made, as statements group it. */
const paidOn = (paidAt: string, timezone: string) => todayIn(timezone, new Date(paidAt));

async function apartmentZone(apartmentId: string): Promise<string> {
  const zone = await db()
    .prepare('select timezone from apartments where id = ?')
    .bind(apartmentId)
    .first<string>('timezone');
  if (!zone) throw new AppError('apartment_not_found', 404);
  return zone;
}

/** The caller's statement for one period (FR-09.3): their expenses, payments and balances. */
export async function myStatement(apartmentId: string, me: string, periodId: string) {
  const period = await findPeriod(apartmentId, periodId);
  const timezone = await apartmentZone(apartmentId);
  const database = db();
  const [expenses, payments] = await database.batch([
    database
      .prepare(
        `select x.expense_date as date, x.title, x.amount_minor as amountMinor, x.status,
           x.paid_status as paidStatus, coalesce(s.amount_minor, 0) as shareMinor,
           coalesce(p.amount_minor, 0) as paidMinor
         from expenses x
         left join expense_splits s on s.expense_id = x.id and s.revision = x.revision and s.user_id = ?1
         left join expense_payers p on p.expense_id = x.id and p.revision = x.revision and p.user_id = ?1
         where x.apartment_id = ?2 and x.status <> 'void' and x.expense_date between ?3 and ?4
           and (s.user_id is not null or p.user_id is not null)
         order by x.expense_date, x.created_at`,
      )
      .bind(me, apartmentId, period.starts_on, period.ends_on),
    // Wide window in UTC; the exact local dates are checked below.
    database
      .prepare(
        `select paid_at, payer_id, recipient_id, amount_minor, status from payments
         where apartment_id = ?2 and status <> 'void' and (payer_id = ?1 or recipient_id = ?1)
           and paid_at >= ?3 and paid_at < ?4
         order by paid_at`,
      )
      .bind(me, apartmentId, addDays(period.starts_on, -1), addDays(period.ends_on, 2)),
  ]);
  const people = (await periodPairBalances(period))
    .filter((b) => b.memberA === me || b.memberB === me)
    .map((b) => {
      const sign = b.memberA === me ? 1 : -1;
      return {
        personId: b.memberA === me ? b.memberB : b.memberA,
        openingMinor: sign * b.openingMinor,
        openingDisputedMinor: sign * b.openingDisputedMinor,
        closingMinor: sign * b.closingMinor,
        closingDisputedMinor: sign * b.closingDisputedMinor,
      };
    });
  type PaymentRow = {
    paid_at: string;
    payer_id: string;
    recipient_id: string;
    amount_minor: number;
    status: string;
  };
  return {
    period: { ...toPeriod(period), state: period.state },
    expenses: expenses?.results ?? [],
    payments: ((payments?.results ?? []) as PaymentRow[])
      .map((p) => ({
        date: paidOn(p.paid_at, timezone),
        direction: p.payer_id === me ? ('sent' as const) : ('received' as const),
        personId: p.payer_id === me ? p.recipient_id : p.payer_id,
        amountMinor: p.amount_minor,
        status: p.status,
      }))
      .filter((p) => p.date >= period.starts_on && p.date <= period.ends_on),
    people,
  };
}

/** The whole apartment's period at a glance, for admins (FR-09.4). */
export async function apartmentReport(apartmentId: string, periodId: string) {
  const period = await findPeriod(apartmentId, periodId);
  const timezone = await apartmentZone(apartmentId);
  const database = db();
  const [total, shares, paid, payments] = await database.batch([
    database
      .prepare(
        `select coalesce(sum(amount_minor), 0) as n from expenses
         where apartment_id = ? and status <> 'void' and expense_date between ? and ?`,
      )
      .bind(apartmentId, period.starts_on, period.ends_on),
    database
      .prepare(
        `select s.user_id as person, sum(s.amount_minor) as amount from expenses x
         join expense_splits s on s.expense_id = x.id and s.revision = x.revision
         where x.apartment_id = ? and x.status <> 'void' and x.expense_date between ? and ?
         group by s.user_id`,
      )
      .bind(apartmentId, period.starts_on, period.ends_on),
    database
      .prepare(
        `select p.user_id as person, sum(p.amount_minor) as amount from expenses x
         join expense_payers p on p.expense_id = x.id and p.revision = x.revision
         where x.apartment_id = ? and x.status <> 'void' and x.expense_date between ? and ?
         group by p.user_id`,
      )
      .bind(apartmentId, period.starts_on, period.ends_on),
    database
      .prepare(
        `select paid_at, payer_id, recipient_id, amount_minor from payments
         where apartment_id = ? and status <> 'void' and paid_at >= ? and paid_at < ?`,
      )
      .bind(apartmentId, addDays(period.starts_on, -1), addDays(period.ends_on, 2)),
  ]);
  type Amount = { person: string; amount: number };
  type Member = {
    personId: string;
    shareMinor: number;
    paidMinor: number;
    sentMinor: number;
    receivedMinor: number;
    openingMinor: number;
    closingMinor: number;
    closingDisputedMinor: number;
  };
  const members = new Map<string, Member>();
  const member = (personId: string) => {
    const row = members.get(personId) ?? {
      personId,
      shareMinor: 0,
      paidMinor: 0,
      sentMinor: 0,
      receivedMinor: 0,
      openingMinor: 0,
      closingMinor: 0,
      closingDisputedMinor: 0,
    };
    members.set(personId, row);
    return row;
  };
  for (const s of (shares?.results ?? []) as Amount[]) member(s.person).shareMinor = s.amount;
  for (const p of (paid?.results ?? []) as Amount[]) member(p.person).paidMinor = p.amount;
  type PaymentRow = {
    paid_at: string;
    payer_id: string;
    recipient_id: string;
    amount_minor: number;
  };
  for (const p of (payments?.results ?? []) as PaymentRow[]) {
    const date = paidOn(p.paid_at, timezone);
    if (date < period.starts_on || date > period.ends_on) continue;
    member(p.payer_id).sentMinor += p.amount_minor;
    member(p.recipient_id).receivedMinor += p.amount_minor;
  }
  for (const b of await periodPairBalances(period)) {
    const a = member(b.memberA);
    const z = member(b.memberB);
    a.openingMinor += b.openingMinor;
    a.closingMinor += b.closingMinor;
    a.closingDisputedMinor += b.closingDisputedMinor;
    z.openingMinor -= b.openingMinor;
    z.closingMinor -= b.closingMinor;
    z.closingDisputedMinor -= b.closingDisputedMinor;
  }
  return {
    period: { ...toPeriod(period), state: period.state },
    totalMinor: (total?.results[0] as { n: number } | undefined)?.n ?? 0,
    openDisputes:
      period.state === 'closed'
        ? (period.open_dispute_count ?? 0)
        : await openDisputeCount(apartmentId),
    members: [...members.values()].sort((a, b) => (a.personId < b.personId ? -1 : 1)),
  };
}

/** Leaving or removal: the membership ends and the balances at that moment are kept (FR-02.6). */
async function exitStatements(
  apartmentId: string,
  userId: string,
  reason: 'left' | 'removed',
  actorId: string,
  at: string,
) {
  const exitId = newId();
  const database = db();
  const balances = await myBalances(apartmentId, userId);
  return [
    database
      .prepare(
        `update apartment_members set left_at = ?, left_reason = ?
         where apartment_id = ? and user_id = ? and left_at is null`,
      )
      .bind(at, reason, apartmentId, userId),
    database
      .prepare(
        `insert into member_exits (id, apartment_id, user_id, reason, exited_by, exited_at)
         values (?, ?, ?, ?, ?, ?)`,
      )
      .bind(exitId, apartmentId, userId, reason, actorId, at),
    ...balances
      .filter((b) => b.finalMinor || b.provisionalMinor || b.disputedMinor)
      .map((b) =>
        database
          .prepare(
            `insert into member_exit_balances (exit_id, counterparty_id, final_minor, provisional_minor, disputed_minor)
             values (?, ?, ?, ?, ?)`,
          )
          .bind(exitId, b.counterpartyId, b.finalMinor, b.provisionalMinor, b.disputedMinor),
      ),
  ];
}

async function currentRole(apartmentId: string, userId: string) {
  return db()
    .prepare(
      'select role from apartment_members where apartment_id = ? and user_id = ? and left_at is null',
    )
    .bind(apartmentId, userId)
    .first<'admin' | 'member'>('role');
}

/** The caller leaves. The last admin cannot leave others without one. */
export function leaveApartment(apartmentId: string, me: string): Promise<void> {
  return writeApartment(apartmentId, async () => {
    const role = await currentRole(apartmentId, me);
    if (!role) throw new AppError('member_not_found', 404);
    const counts = await db()
      .prepare(
        `select sum(user_id <> ?2) as others, sum(role = 'admin') as admins
         from apartment_members where apartment_id = ?1 and left_at is null`,
      )
      .bind(apartmentId, me)
      .first<{ others: number; admins: number }>();
    if (role === 'admin' && (counts?.others ?? 0) > 0 && counts?.admins === 1)
      throw new AppError('last_admin', 409);
    return {
      statements: await exitStatements(apartmentId, me, 'left', me, nowIso()),
      events: [{ apartmentId, actorId: me, entityType: 'member', entityId: me, action: 'left' }],
      result: undefined,
    };
  });
}

/** An admin removes someone else. */
export function removeMember(apartmentId: string, adminId: string, userId: string): Promise<void> {
  if (userId === adminId) throw new AppError('use_leave', 409);
  return writeApartment(apartmentId, async () => {
    if (!(await currentRole(apartmentId, userId))) throw new AppError('member_not_found', 404);
    return {
      statements: await exitStatements(apartmentId, userId, 'removed', adminId, nowIso()),
      events: [
        {
          apartmentId,
          actorId: adminId,
          entityType: 'member',
          entityId: userId,
          action: 'removed',
        },
      ],
      result: undefined,
    };
  });
}

export type MyExit = {
  id: string;
  apartmentId: string;
  apartmentName: string;
  currency: string;
  reason: 'left' | 'removed';
  exitedAt: string;
  balances: { counterpartyId: string; payableMinor: number; heldMinor: number }[];
};

/** The apartments the caller left or was removed from, with what was owed then. */
export async function myExits(me: string): Promise<MyExit[]> {
  const { results } = await db()
    .prepare(
      `select e.id, e.apartment_id as apartmentId, a.name as apartmentName, a.currency, e.reason,
         e.exited_at as exitedAt,
         (select json_group_array(json_object('counterpartyId', b.counterparty_id,
             'payableMinor', b.final_minor + b.provisional_minor, 'heldMinor', b.disputed_minor))
          from member_exit_balances b where b.exit_id = e.id) as balances
       from member_exits e join apartments a on a.id = e.apartment_id
       where e.user_id = ? order by e.exited_at desc limit 20`,
    )
    .bind(me)
    .all<Omit<MyExit, 'balances'> & { balances: string }>();
  return results.map((row) => ({
    ...row,
    balances: JSON.parse(row.balances) as MyExit['balances'],
  }));
}
