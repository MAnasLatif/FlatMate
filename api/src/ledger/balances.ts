import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { todayIn } from '../lib/time.ts';

/**
 * Balances are derived from ledger entries, never stored (SRS section 5).
 * Charges and adjustments add to what a debtor owes; reversals, payments,
 * offsets and transfers take from it. Each entry is provisional, disputed or
 * final with the expense or payment behind it.
 */

/** +1 for entries that add debt, -1 for entries that settle it. */
export const SIGN = `(case when e.kind in ('charge', 'adjustment') then 1 else -1 end)`;

/** The state an entry counts in; null for a payment that no longer counts (disputed or void). */
export const ENTRY_STATE = `(case
  when e.kind in ('charge', 'charge_reversal') then
    case x.status when 'provisional' then 'provisional' when 'disputed' then 'disputed' else 'final' end
  when e.kind = 'payment' then
    case p.status when 'provisional' then 'provisional' when 'final' then 'final' end
  else 'final' end)`;

const ENTRY_JOINS = `left join expenses x on x.id = e.expense_id
  left join payments p on p.id = e.payment_id`;

export type Balance = {
  counterpartyId: string;
  /** Positive: the caller owes this person. Negative: they owe the caller. */
  finalMinor: number;
  provisionalMinor: number;
  disputedMinor: number;
};

/** The caller's net balance with each person they share entries with. */
export async function myBalances(apartmentId: string, me: string): Promise<Balance[]> {
  const { results } = await db()
    .prepare(
      `with entries as (
         select case when e.debtor_id = ?1 then e.creditor_id else e.debtor_id end as counterparty,
           (case when e.debtor_id = ?1 then 1 else -1 end) * ${SIGN} * e.amount_minor as amount,
           ${ENTRY_STATE} as state
         from ledger_entries e ${ENTRY_JOINS}
         where e.apartment_id = ?2 and (e.debtor_id = ?1 or e.creditor_id = ?1)
       )
       select counterparty as counterpartyId,
         coalesce(sum(amount) filter (where state = 'final'), 0) as finalMinor,
         coalesce(sum(amount) filter (where state = 'provisional'), 0) as provisionalMinor,
         coalesce(sum(amount) filter (where state = 'disputed'), 0) as disputedMinor
       from entries where state is not null
       group by counterparty
       having max(amount <> 0) = 1
       order by counterparty`,
    )
    .bind(me, apartmentId)
    .all<Balance>();
  return results;
}

export type StateAmounts = { finalMinor: number; provisionalMinor: number; disputedMinor: number };
export type PairBalance = { counterpartyId: string; owe: StateAmounts; owed: StateAmounts };

/** What the caller owes each person and what each owes the caller, gross, by state. */
export async function myPairBalances(apartmentId: string, me: string): Promise<PairBalance[]> {
  const { results } = await db()
    .prepare(
      `with entries as (
         select case when e.debtor_id = ?1 then e.creditor_id else e.debtor_id end as counterparty,
           e.debtor_id = ?1 as owes, ${SIGN} * e.amount_minor as amount, ${ENTRY_STATE} as state
         from ledger_entries e ${ENTRY_JOINS}
         where e.apartment_id = ?2 and (e.debtor_id = ?1 or e.creditor_id = ?1)
       )
       select counterparty,
         coalesce(sum(amount) filter (where owes and state = 'final'), 0) as of,
         coalesce(sum(amount) filter (where owes and state = 'provisional'), 0) as op,
         coalesce(sum(amount) filter (where owes and state = 'disputed'), 0) as od,
         coalesce(sum(amount) filter (where not owes and state = 'final'), 0) as df,
         coalesce(sum(amount) filter (where not owes and state = 'provisional'), 0) as dp,
         coalesce(sum(amount) filter (where not owes and state = 'disputed'), 0) as dd
       from entries where state is not null
       group by counterparty order by counterparty`,
    )
    .bind(me, apartmentId)
    .all<{
      counterparty: string;
      of: number;
      op: number;
      od: number;
      df: number;
      dp: number;
      dd: number;
    }>();
  return results.map((r) => ({
    counterpartyId: r.counterparty,
    owe: { finalMinor: r.of, provisionalMinor: r.op, disputedMinor: r.od },
    owed: { finalMinor: r.df, provisionalMinor: r.dp, disputedMinor: r.dd },
  }));
}

/** What `debtor` owes `creditor` that can be paid now: final and provisional, not disputed. */
export async function pairPayable(
  apartmentId: string,
  debtorId: string,
  creditorId: string,
): Promise<number> {
  const total = await db()
    .prepare(
      `select coalesce(sum(${SIGN} * e.amount_minor), 0) as total
       from ledger_entries e ${ENTRY_JOINS}
       where e.apartment_id = ? and e.debtor_id = ? and e.creditor_id = ?
         and ${ENTRY_STATE} in ('provisional', 'final')`,
    )
    .bind(apartmentId, debtorId, creditorId)
    .first<number>('total');
  return total ?? 0;
}

export type PairTotals = {
  memberA: string;
  memberB: string;
  /** Positive: A owes B. */
  finalMinor: number;
  provisionalMinor: number;
  disputedMinor: number;
};

/** Every pair's net balance in the apartment, A being the lower user id. */
export async function pairBalancesNow(apartmentId: string): Promise<PairTotals[]> {
  const { results } = await db()
    .prepare(
      `with pair as (
         select min(e.debtor_id, e.creditor_id) as a, max(e.debtor_id, e.creditor_id) as b,
           (case when e.debtor_id < e.creditor_id then 1 else -1 end) * ${SIGN} * e.amount_minor as amount,
           ${ENTRY_STATE} as state
         from ledger_entries e ${ENTRY_JOINS}
         where e.apartment_id = ?
       )
       select a as memberA, b as memberB,
         coalesce(sum(amount) filter (where state = 'final'), 0) as finalMinor,
         coalesce(sum(amount) filter (where state = 'provisional'), 0) as provisionalMinor,
         coalesce(sum(amount) filter (where state = 'disputed'), 0) as disputedMinor
       from pair where state is not null group by a, b`,
    )
    .bind(apartmentId)
    .all<PairTotals>();
  return results;
}

export type PairExpense = {
  expenseId: string;
  title: string;
  expenseDate: string;
  currency: string;
  status: string;
  paidStatus: 'paid' | 'unpaid';
  /** What it makes the caller owe them, after reversals. */
  oweMinor: number;
  /** What it makes them owe the caller. */
  owedMinor: number;
  oweOpenMinor: number;
  owedOpenMinor: number;
};

/** The expenses between the caller and one person, newest first, with what is still open. */
export async function myPairExpenses(
  apartmentId: string,
  me: string,
  counterpartyId: string,
  limit: number,
  offset: number,
): Promise<PairExpense[]> {
  const { results } = await db()
    .prepare(
      `select x.id as expenseId, x.title, x.expense_date as expenseDate, x.currency, x.status,
         x.paid_status as paidStatus,
         coalesce(sum(${SIGN} * e.amount_minor) filter (where e.debtor_id = ?1), 0) as oweMinor,
         coalesce(sum(${SIGN} * e.amount_minor) filter (where e.debtor_id = ?2), 0) as owedMinor
       from ledger_entries e join expenses x on x.id = e.expense_id
       where e.apartment_id = ?3
         and ((e.debtor_id = ?1 and e.creditor_id = ?2) or (e.debtor_id = ?2 and e.creditor_id = ?1))
       group by x.id
       order by x.expense_date desc, x.created_at desc, x.id
       limit ?4 offset ?5`,
    )
    .bind(me, counterpartyId, apartmentId, limit, offset)
    .all<Omit<PairExpense, 'oweOpenMinor' | 'owedOpenMinor'>>();
  const open = await openExpenseAmounts(
    apartmentId,
    me,
    results.map((r) => r.expenseId),
  );
  return results.map((row) => {
    const amounts = open.find(
      (o) => o.expenseId === row.expenseId && o.counterpartyId === counterpartyId,
    );
    return {
      ...row,
      oweOpenMinor: amounts?.oweOpenMinor ?? 0,
      owedOpenMinor: amounts?.owedOpenMinor ?? 0,
    };
  });
}

export type Obligation = {
  counterpartyId: string;
  source: 'expense' | 'adjustment' | 'simplification' | 'deposit';
  sourceId: string;
  expenseId: string | null;
  title: string;
  /** The date it counts from: the expense date, or when an adjustment was made, locally. */
  expenseDate: string;
  direction: 'owe' | 'owed';
  amountMinor: number;
  /** How much of it payments, offsets and transfers have covered, oldest first. */
  coveredMinor: number;
  /** Disputed: held, so nothing covers it until the dispute ends. */
  isHeld: boolean;
};

type EntryRow = {
  kind: string;
  debtor_id: string;
  creditor_id: string;
  amount_minor: number;
  created_at: string;
  expense_id: string | null;
  x_title: string | null;
  x_date: string | null;
  x_created: string | null;
  x_status: string | null;
  p_status: string | null;
  adjustment_id: string | null;
  reason: string | null;
  debt_transfer_id: string | null;
  middle_name: string | null;
  deposit_id: string | null;
  deposit_title: string | null;
};

/**
 * What the caller owes and is owed, item by item, and how much of each is
 * covered. Payments and offsets go to each person's oldest debts first; a
 * disputed item is held and skipped (SRS FR-06.1).
 */
export async function myObligations(apartmentId: string, me: string): Promise<Obligation[]> {
  const database = db();
  const timezone = await database
    .prepare('select timezone from apartments where id = ?')
    .bind(apartmentId)
    .first<string>('timezone');
  if (!timezone) throw new AppError('apartment_not_found', 404);
  const { results } = await database
    .prepare(
      `select e.kind, e.debtor_id, e.creditor_id, e.amount_minor, e.created_at, e.expense_id,
         x.title as x_title, x.expense_date as x_date, x.created_at as x_created, x.status as x_status,
         p.status as p_status, a.id as adjustment_id, a.reason, a.debt_transfer_id,
         mu.name as middle_name, da.deposit_id, d.title as deposit_title
       from ledger_entries e
       left join expenses x on x.id = e.expense_id
       left join payments p on p.id = e.payment_id
       left join adjustments a on a.id = e.adjustment_id
       left join deposit_actions da on da.id = a.deposit_action_id
       left join deposits d on d.id = da.deposit_id
       left join debt_transfers t on t.id = a.debt_transfer_id
       left join "user" mu on mu.id = t.middle_id
       where e.apartment_id = ?1 and (e.debtor_id = ?2 or e.creditor_id = ?2)`,
    )
    .bind(apartmentId, me)
    .all<EntryRow>();

  type Item = Obligation & { createdAt: string };
  const items = new Map<string, Item>();
  const settled = new Map<string, number>();
  for (const row of results) {
    const counterpartyId = row.debtor_id === me ? row.creditor_id : row.debtor_id;
    const direction = row.debtor_id === me ? 'owe' : 'owed';
    const lane = `${counterpartyId}|${direction}`;
    if (
      row.kind === 'offset' ||
      row.kind === 'transfer' ||
      (row.kind === 'payment' && (row.p_status === 'provisional' || row.p_status === 'final'))
    ) {
      settled.set(lane, (settled.get(lane) ?? 0) + row.amount_minor);
      continue;
    }
    const signed = (row.kind === 'charge' || row.kind === 'adjustment' ? 1 : -1) * row.amount_minor;
    if (row.expense_id) {
      const key = `${lane}|expense|${row.expense_id}`;
      const item = items.get(key) ?? {
        counterpartyId,
        source: 'expense' as const,
        sourceId: row.expense_id,
        expenseId: row.expense_id,
        title: row.x_title ?? '',
        expenseDate: row.x_date ?? '',
        createdAt: row.x_created ?? '',
        direction,
        amountMinor: 0,
        coveredMinor: 0,
        isHeld: row.x_status === 'disputed',
      };
      item.amountMinor += signed;
      items.set(key, item);
    } else if (row.kind === 'adjustment' && row.adjustment_id) {
      const source = row.debt_transfer_id
        ? ('simplification' as const)
        : row.deposit_id
          ? ('deposit' as const)
          : ('adjustment' as const);
      const sourceId = row.debt_transfer_id ?? row.deposit_id ?? row.adjustment_id;
      const key = `${lane}|${source}|${sourceId}`;
      const title =
        source === 'simplification'
          ? `Debts simplified through ${row.middle_name ?? 'a flatmate'}`
          : source === 'deposit'
            ? (row.deposit_title ?? '')
            : (row.reason ?? '');
      const existing = items.get(key);
      if (existing) {
        existing.amountMinor += row.amount_minor;
        if (row.created_at < existing.createdAt) {
          existing.createdAt = row.created_at;
          existing.expenseDate = todayIn(timezone, new Date(row.created_at));
        }
        if (source !== 'simplification' && title < existing.title) existing.title = title;
      } else {
        items.set(key, {
          counterpartyId,
          source,
          sourceId,
          expenseId: null,
          title,
          expenseDate: todayIn(timezone, new Date(row.created_at)),
          createdAt: row.created_at,
          direction,
          amountMinor: row.amount_minor,
          coveredMinor: 0,
          isHeld: false,
        });
      }
    }
  }

  const ordered = [...items.values()]
    .filter((item) => item.source !== 'expense' || item.amountMinor > 0)
    .sort(
      (a, b) =>
        compare(a.counterpartyId, b.counterpartyId) ||
        compare(a.direction, b.direction) ||
        compare(a.expenseDate, b.expenseDate) ||
        compare(a.createdAt, b.createdAt) ||
        compare(a.sourceId, b.sourceId),
    );
  const before = new Map<string, number>();
  return ordered.map((entry) => {
    const { createdAt, ...item } = entry;
    void createdAt;
    const lane = `${item.counterpartyId}|${item.direction}`;
    const used = before.get(lane) ?? 0;
    if (item.isHeld) return { ...item, coveredMinor: 0 };
    before.set(lane, used + item.amountMinor);
    const available = Math.max((settled.get(lane) ?? 0) - used, 0);
    return { ...item, coveredMinor: Math.min(item.amountMinor, available) };
  });
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export type OpenAmount = {
  expenseId: string;
  counterpartyId: string;
  oweOpenMinor: number;
  owedOpenMinor: number;
};

/** What is still open on each of these expenses, per person, for the caller. */
export async function openExpenseAmounts(
  apartmentId: string,
  me: string,
  expenseIds: string[],
): Promise<OpenAmount[]> {
  if (expenseIds.length === 0) return [];
  const wanted = new Set(expenseIds);
  const open = new Map<string, OpenAmount>();
  for (const item of await myObligations(apartmentId, me)) {
    if (item.source !== 'expense' || !item.expenseId || !wanted.has(item.expenseId)) continue;
    const key = `${item.expenseId}|${item.counterpartyId}`;
    const row = open.get(key) ?? {
      expenseId: item.expenseId,
      counterpartyId: item.counterpartyId,
      oweOpenMinor: 0,
      owedOpenMinor: 0,
    };
    const remaining = item.amountMinor - item.coveredMinor;
    if (item.direction === 'owe') row.oweOpenMinor += remaining;
    else row.owedOpenMinor += remaining;
    open.set(key, row);
  }
  return [...open.values()];
}

/** What each debtor owes each creditor that can be paid now, for every pair with something owed. */
export async function payableByPair(
  apartmentId: string,
): Promise<{ debtorId: string; creditorId: string; amountMinor: number }[]> {
  const { results } = await db()
    .prepare(
      `select e.debtor_id as debtorId, e.creditor_id as creditorId,
         sum(${SIGN} * e.amount_minor) as amountMinor
       from ledger_entries e ${ENTRY_JOINS}
       where e.apartment_id = ? and ${ENTRY_STATE} in ('provisional', 'final')
       group by e.debtor_id, e.creditor_id
       having sum(${SIGN} * e.amount_minor) > 0`,
    )
    .bind(apartmentId)
    .all<{ debtorId: string; creditorId: string; amountMinor: number }>();
  return results;
}
