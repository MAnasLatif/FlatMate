import type { Membership } from '../authz/membership.ts';
import { withUrls } from '../files/storage.ts';
import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { addMonths, monthStart, todayIn } from '../lib/time.ts';
import { openExpenseAmounts } from '../ledger/balances.ts';
import type { ExpenseStatus } from './service.ts';

/** The caller is on the expense: they share in it or paid for it, in any revision. */
const IS_PARTY = `(exists (select 1 from expense_splits s where s.expense_id = x.id and s.user_id = ?)
  or exists (select 1 from expense_payers py where py.expense_id = x.id and py.user_id = ?))`;

export type ExpenseDetail = {
  id: string;
  apartmentId: string;
  title: string;
  description: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categoryDetail: string | null;
  amountMinor: number;
  currency: string;
  expenseDate: string;
  dueDate: string | null;
  paidStatus: 'paid' | 'unpaid';
  collectorId: string | null;
  status: ExpenseStatus;
  revision: number;
  finalizeAfter: string;
  finalizedAt: string | null;
  createdBy: string;
  createdAt: string;
  splitMethod: string;
  splits: { userId: string; amountMinor: number; basisPoints: number | null }[];
  payers: { userId: string; amountMinor: number }[];
  history: {
    id: number;
    actorId: string | null;
    action: string;
    details: unknown;
    createdAt: string;
  }[];
  attachments: { id: string; createdAt: string; url: string | null }[];
};

/** The most history entries shown for one expense. */
export const EXPENSE_HISTORY_LIMIT = 50;

/**
 * One expense as of its current revision, with its history. Current members
 * see every expense of the apartment; former members only the ones they were on.
 */
export async function expenseDetail(expenseId: string, me: string): Promise<ExpenseDetail> {
  const database = db();
  const row = await database
    .prepare(
      `select x.*, c.name as category_name, r.split_method
       from expenses x
       left join expense_categories c on c.id = x.category_id
       join expense_revisions r on r.expense_id = x.id and r.revision = x.revision
       where x.id = ?1 and (
         exists (select 1 from apartment_members m
                 where m.apartment_id = x.apartment_id and m.user_id = ?2 and m.left_at is null)
         or ${IS_PARTY.replaceAll('?', '?2')})`,
    )
    .bind(expenseId, me)
    .first<Record<string, never>>();
  if (!row) throw new AppError('expense_not_found', 404);
  const revision = row.revision as number;
  const [splits, payers, history, attachments] = await database.batch([
    database
      .prepare(
        `select user_id as userId, amount_minor as amountMinor, basis_points as basisPoints
         from expense_splits where expense_id = ? and revision = ? order by user_id`,
      )
      .bind(expenseId, revision),
    database
      .prepare(
        `select user_id as userId, amount_minor as amountMinor
         from expense_payers where expense_id = ? and revision = ? order by user_id`,
      )
      .bind(expenseId, revision),
    database
      .prepare(
        `select id, actor_id as actorId, action, details, created_at as createdAt
         from audit_events where entity_type = 'expense' and entity_id = ?
         order by created_at, id limit ?`,
      )
      .bind(expenseId, EXPENSE_HISTORY_LIMIT),
    database
      .prepare(
        `select id, created_at as createdAt, storage_path as storageKey from expense_attachments
         where expense_id = ? order by created_at`,
      )
      .bind(expenseId),
  ]);
  return {
    id: row.id,
    apartmentId: row.apartment_id,
    title: row.title,
    description: row.description,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categoryDetail: row.category_detail,
    amountMinor: row.amount_minor,
    currency: row.currency,
    expenseDate: row.expense_date,
    dueDate: row.due_date,
    paidStatus: row.paid_status,
    collectorId: row.collector_id,
    status: row.status,
    revision,
    finalizeAfter: row.finalize_after,
    finalizedAt: row.finalized_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    splitMethod: row.split_method,
    splits: (splits?.results ?? []) as ExpenseDetail['splits'],
    payers: (payers?.results ?? []) as ExpenseDetail['payers'],
    history: ((history?.results ?? []) as { details: string }[]).map((event) => ({
      ...(event as unknown as ExpenseDetail['history'][number]),
      details: JSON.parse(event.details) as unknown,
    })),
    attachments: await withUrls(
      (attachments?.results ?? []) as { id: string; createdAt: string; storageKey: string }[],
    ),
  };
}

export type ExpenseSearch = {
  from: string;
  to: string;
  memberId: string | null;
  categoryId: string | null;
  status: ExpenseStatus | 'unpaid' | null;
  minMinor: number | null;
  maxMinor: number | null;
  query: string | null;
};

export type ExpenseListItem = {
  id: string;
  title: string;
  amountMinor: number;
  currency: string;
  expenseDate: string;
  dueDate: string | null;
  categoryName: string | null;
  categoryDetail: string | null;
  status: ExpenseStatus;
  paidStatus: 'paid' | 'unpaid';
  createdAt: string;
  /**
   * What it means for the caller, gross: positive, they receive it; negative,
   * they send it; null when it makes no debts (void, or a bill nobody paid).
   */
  myPositionMinor: number | null;
  /** What of that is still open after payments, offsets and simplifications; same sign. */
  myOpenMinor: number | null;
};

export const EXPENSES_PAGE_SIZE = 20;

/** One page of an apartment's expenses dated in [from, to), newest first, filtered (FR-10.1). */
export async function searchExpenses(
  membership: Membership,
  search: ExpenseSearch,
  page: number,
): Promise<ExpenseListItem[]> {
  const me = membership.userId;
  if (search.to <= search.from) throw new AppError('invalid_date_range', 422);
  if (search.minMinor !== null && search.maxMinor !== null && search.minMinor > search.maxMinor)
    throw new AppError('invalid_amount_range', 422);
  const where = ['x.apartment_id = ?', 'x.expense_date >= ?', 'x.expense_date < ?'];
  const params: unknown[] = [membership.apartmentId, search.from, search.to];
  if (membership.leftAt) {
    where.push(IS_PARTY);
    params.push(me, me);
  }
  if (search.categoryId) {
    where.push('x.category_id = ?');
    params.push(search.categoryId);
  }
  if (search.status === 'unpaid') where.push(`x.paid_status = 'unpaid' and x.status <> 'void'`);
  else if (search.status) {
    where.push('x.status = ?');
    params.push(search.status);
  }
  if (search.minMinor !== null) {
    where.push('x.amount_minor >= ?');
    params.push(search.minMinor);
  }
  if (search.maxMinor !== null) {
    where.push('x.amount_minor <= ?');
    params.push(search.maxMinor);
  }
  const words = search.query?.trim();
  if (words) {
    // The words typed are matched literally, wildcards included.
    const pattern = `%${words.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    where.push(
      `(x.title like ? escape '\\' or x.category_detail like ? escape '\\' or x.description like ? escape '\\')`,
    );
    params.push(pattern, pattern, pattern);
  }
  if (search.memberId) {
    where.push(`(exists (select 1 from expense_splits s
        where s.expense_id = x.id and s.revision = x.revision and s.user_id = ?)
      or exists (select 1 from expense_payers py
        where py.expense_id = x.id and py.revision = x.revision and py.user_id = ?))`);
    params.push(search.memberId, search.memberId);
  }
  const { results } = await db()
    .prepare(
      `select x.id, x.title, x.amount_minor as amountMinor, x.currency, x.expense_date as expenseDate,
         x.due_date as dueDate, c.name as categoryName, x.category_detail as categoryDetail,
         x.status, x.paid_status as paidStatus, x.created_at as createdAt,
         case when x.status = 'void' or x.paid_status = 'unpaid' then null else
           coalesce((select sum(amount_minor) from expense_payers
                     where expense_id = x.id and revision = x.revision and user_id = ?), 0)
           - coalesce((select sum(amount_minor) from expense_splits
                       where expense_id = x.id and revision = x.revision and user_id = ?), 0)
         end as myPositionMinor
       from expenses x left join expense_categories c on c.id = x.category_id
       where ${where.join(' and ')}
       order by x.expense_date desc, x.created_at desc
       limit ? offset ?`,
    )
    .bind(me, me, ...params, EXPENSES_PAGE_SIZE, page * EXPENSES_PAGE_SIZE)
    .all<Omit<ExpenseListItem, 'myOpenMinor'>>();
  const open = await openExpenseAmounts(
    membership.apartmentId,
    me,
    results.map((row) => row.id),
  );
  return results.map((row) => ({
    ...row,
    myOpenMinor:
      row.myPositionMinor === null
        ? null
        : open
            .filter((o) => o.expenseId === row.id)
            .reduce((sum, o) => sum + o.owedOpenMinor - o.oweOpenMinor, 0),
  }));
}

/** The caller's share of the month's expenses, void ones aside. */
export async function myMonthlyShare(
  apartmentId: string,
  me: string,
  month: string,
): Promise<number> {
  const start = monthStart(month);
  const total = await db()
    .prepare(
      `select coalesce(sum(s.amount_minor), 0) as total
       from expenses x join expense_splits s on s.expense_id = x.id and s.revision = x.revision
       where x.apartment_id = ? and x.status <> 'void' and s.user_id = ?
         and x.expense_date >= ? and x.expense_date < ?`,
    )
    .bind(apartmentId, me, start, addMonths(start, 1))
    .first<number>('total');
  return total ?? 0;
}

export type MonthSpending = { month: string; totalMinor: number; myShareMinor: number };

/** The last `months` months up to the current one in the apartment's time zone, oldest first. */
export async function monthlySpending(
  apartmentId: string,
  me: string,
  months: number,
): Promise<MonthSpending[]> {
  const database = db();
  const timezone = await database
    .prepare('select timezone from apartments where id = ?')
    .bind(apartmentId)
    .first<string>('timezone');
  if (!timezone) throw new AppError('apartment_not_found', 404);
  const thisMonth = monthStart(todayIn(timezone));
  const first = addMonths(thisMonth, -(months - 1));
  const { results } = await database
    .prepare(
      `select substr(x.expense_date, 1, 7) || '-01' as month,
         sum(x.amount_minor) as total,
         coalesce(sum((select s.amount_minor from expense_splits s
                       where s.expense_id = x.id and s.revision = x.revision and s.user_id = ?)), 0) as mine
       from expenses x
       where x.apartment_id = ? and x.status <> 'void' and x.expense_date >= ? and x.expense_date < ?
       group by month`,
    )
    .bind(me, apartmentId, first, addMonths(thisMonth, 1))
    .all<{ month: string; total: number; mine: number }>();
  const byMonth = new Map(results.map((row) => [row.month, row]));
  return Array.from({ length: months }, (_, index) => {
    const month = addMonths(first, index);
    const row = byMonth.get(month);
    return { month, totalMinor: row?.total ?? 0, myShareMinor: row?.mine ?? 0 };
  });
}

/** An expense's receipt photos, oldest first, for anyone who can see the expense. */
export async function expenseReceipts(expenseId: string, me: string) {
  return (await expenseDetail(expenseId, me)).attachments;
}
