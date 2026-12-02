import type { Membership } from '../authz/membership.ts';
import type { AuditEvent } from '../events/record.ts';
import { db, type Statement } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { nowIso, windowClosesAt } from '../lib/time.ts';
import { writeApartment } from '../lib/write.ts';
import {
  computeShares,
  matchDebts,
  validatePayers,
  type Contribution,
  type Participant,
  type Share,
  type SplitMethod,
} from '../money/split.ts';

export type ExpenseStatus = 'provisional' | 'disputed' | 'final' | 'void';

export type ExpenseRow = {
  id: string;
  apartment_id: string;
  title: string;
  description: string | null;
  category_id: string | null;
  category_detail: string | null;
  amount_minor: number;
  currency: string;
  expense_date: string;
  due_date: string | null;
  paid_status: 'paid' | 'unpaid';
  status: ExpenseStatus;
  revision: number;
  finalize_after: string;
  finalized_at: string | null;
  collector_id: string | null;
  created_by: string;
  created_at: string;
};

const EXPENSE_COLUMNS = `x.id, x.apartment_id, x.title, x.description, x.category_id, x.category_detail,
  x.amount_minor, x.currency, x.expense_date, x.due_date, x.paid_status, x.status, x.revision,
  x.finalize_after, x.finalized_at, x.collector_id, x.created_by, x.created_at`;

const invalid = (code: string) => new AppError(code, 422);
const trimOrNull = (value: string | null | undefined) => value?.trim() || null;

export function findExpense(expenseId: string): Promise<ExpenseRow | null> {
  return db()
    .prepare(`select ${EXPENSE_COLUMNS} from expenses x where x.id = ?`)
    .bind(expenseId)
    .first<ExpenseRow>();
}

/**
 * The expense and the caller's current membership of its apartment. Anyone
 * else is told it does not exist, so ids reveal nothing.
 */
export async function expenseForMember(
  expenseId: string,
  userId: string,
): Promise<{ expense: ExpenseRow; membership: Membership }> {
  const row = await db()
    .prepare(
      `select ${EXPENSE_COLUMNS}, m.id as m_id, m.role as m_role, m.can_add_expense as m_can_add
       from expenses x
       join apartment_members m on m.apartment_id = x.apartment_id and m.user_id = ? and m.left_at is null
       where x.id = ?`,
    )
    .bind(userId, expenseId)
    .first<ExpenseRow & { m_id: string; m_role: 'admin' | 'member'; m_can_add: number }>();
  if (!row) throw new AppError('expense_not_found', 404);
  const { m_id, m_role, m_can_add, ...expense } = row;
  return {
    expense,
    membership: {
      id: m_id,
      apartmentId: expense.apartment_id,
      userId,
      role: m_role,
      canAddExpense: m_can_add === 1,
      leftAt: null,
    },
  };
}

/** People who are not current members of the apartment, among `userIds`. */
async function notMembers(apartmentId: string, userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const { results } = await db()
    .prepare(
      `select value as id from json_each(?)
       where value not in (select user_id from apartment_members where apartment_id = ? and left_at is null)`,
    )
    .bind(JSON.stringify(userIds), apartmentId)
    .all<{ id: string }>();
  return results.map((row) => row.id);
}

async function requireMembers(apartmentId: string, userIds: string[], error: string) {
  if ((await notMembers(apartmentId, userIds)).length > 0) throw invalid(error);
}

export async function inClosedPeriod(apartmentId: string, date: string): Promise<boolean> {
  const row = await db()
    .prepare(
      `select 1 from settlement_periods
       where apartment_id = ? and state = 'closed' and ? between starts_on and ends_on limit 1`,
    )
    .bind(apartmentId, date)
    .first();
  return row !== null;
}

export async function hasOpenDispute(expenseId: string): Promise<boolean> {
  const row = await db()
    .prepare(`select 1 from disputes where expense_id = ? and state <> 'resolved' limit 1`)
    .bind(expenseId)
    .first();
  return row !== null;
}

async function requireActiveCategory(apartmentId: string, categoryId: string) {
  const row = await db()
    .prepare(
      'select 1 from expense_categories where id = ? and apartment_id = ? and archived_at is null',
    )
    .bind(categoryId, apartmentId)
    .first();
  if (!row) throw invalid('invalid_category');
}

function checkCategoryDetail(detail: string | null, categoryId: string | null) {
  if (detail !== null && categoryId === null) throw invalid('category_detail_without_category');
  if (detail !== null && detail.length > 60) throw invalid('category_detail_too_long');
}

async function apartmentTerms(apartmentId: string) {
  const row = await db()
    .prepare('select currency, timezone, approval_days from apartments where id = ?')
    .bind(apartmentId)
    .first<{ currency: string; timezone: string; approval_days: number }>();
  if (!row) throw new AppError('apartment_not_found', 404);
  return row;
}

/** The ledger charges a paid revision creates (SRS section 5). */
export function chargeStatements(
  apartmentId: string,
  expenseId: string,
  revision: number,
  payers: Contribution[],
  shares: Share[],
  at: string,
): Statement[] {
  return matchDebts(payers, shares).map((debt) =>
    db()
      .prepare(
        `insert into ledger_entries
           (apartment_id, kind, debtor_id, creditor_id, amount_minor, expense_id, expense_revision, created_at)
         values (?, 'charge', ?, ?, ?, ?, ?, ?)`,
      )
      .bind(apartmentId, debt.debtorId, debt.creditorId, debt.amountMinor, expenseId, revision, at),
  );
}

/** Reverses every charge of the expense not reversed yet. */
export function reverseChargesStatement(expenseId: string, at: string): Statement {
  return db()
    .prepare(
      `insert into ledger_entries
         (apartment_id, kind, debtor_id, creditor_id, amount_minor, expense_id, expense_revision,
          reverses_entry_id, created_at)
       select c.apartment_id, 'charge_reversal', c.debtor_id, c.creditor_id, c.amount_minor,
              c.expense_id, c.expense_revision, c.id, ?
       from ledger_entries c
       where c.expense_id = ? and c.kind = 'charge'
         and not exists (select 1 from ledger_entries r where r.reverses_entry_id = c.id)
       order by c.id`,
    )
    .bind(at, expenseId);
}

export function revisionStatements(
  expenseId: string,
  revision: number,
  input: {
    amountMinor: number;
    splitMethod: SplitMethod;
    shares: (Share & { basisPoints: number | null })[];
    payers: Contribution[];
    createdBy: string;
    reason: string | null;
    at: string;
  },
): Statement[] {
  const database = db();
  return [
    database
      .prepare(
        `insert into expense_revisions (expense_id, revision, amount_minor, split_method, reason, created_by, created_at)
         values (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        expenseId,
        revision,
        input.amountMinor,
        input.splitMethod,
        input.reason,
        input.createdBy,
        input.at,
      ),
    ...input.shares.map((share) =>
      database
        .prepare(
          `insert into expense_splits (expense_id, revision, user_id, amount_minor, basis_points)
           values (?, ?, ?, ?, ?)`,
        )
        .bind(expenseId, revision, share.userId, share.amountMinor, share.basisPoints),
    ),
    ...input.payers.map((payer) =>
      database
        .prepare(
          'insert into expense_payers (expense_id, revision, user_id, amount_minor) values (?, ?, ?, ?)',
        )
        .bind(expenseId, revision, payer.userId, payer.amountMinor),
    ),
  ];
}

/** Shares with the basis points kept for a percentage split. */
function sharesWithBasis(total: number, method: SplitMethod, participants: Participant[]) {
  const points = new Map(participants.map((p) => [p.userId, p.basisPoints ?? null]));
  return computeShares(total, method, participants).map((share) => ({
    ...share,
    basisPoints: method === 'percentage' ? (points.get(share.userId) ?? null) : null,
  }));
}

export type NewExpense = {
  title: string;
  amountMinor: number;
  expenseDate: string;
  splitMethod: SplitMethod;
  participants: Participant[];
  /** Empty for a bill nobody has paid yet. */
  payers: Contribution[];
  categoryId: string | null;
  categoryDetail: string | null;
  description: string | null;
  dueDate: string | null;
  collectorId: string | null;
  /** Makes a retried submission return the first expense instead of adding another. */
  clientRequestId: string | null;
};

function existingRequest(apartmentId: string, clientRequestId: string | null) {
  if (!clientRequestId) return Promise.resolve(null);
  return db()
    .prepare('select id from expenses where apartment_id = ? and client_request_id = ?')
    .bind(apartmentId, clientRequestId)
    .first<string>('id');
}

/** Adds an expense (FR-04). Paid expenses post their debts at once; unpaid bills wait. */
export async function postExpense(membership: Membership, input: NewExpense): Promise<string> {
  const { apartmentId, userId: author } = membership;
  if (!membership.canAddExpense) throw new AppError('not_allowed_to_add_expense', 403);
  const isPaid = input.payers.length > 0;
  const detail = trimOrNull(input.categoryDetail);
  try {
    return await writeApartment(apartmentId, async () => {
      const existing = await existingRequest(apartmentId, input.clientRequestId);
      if (existing) return { statements: [], result: existing };
      if (await inClosedPeriod(apartmentId, input.expenseDate))
        throw new AppError('period_closed', 409);
      if (input.categoryId) await requireActiveCategory(apartmentId, input.categoryId);
      checkCategoryDetail(detail, input.categoryId);
      if (input.dueDate && input.dueDate < input.expenseDate)
        throw invalid('due_date_before_expense_date');

      const shares = sharesWithBasis(input.amountMinor, input.splitMethod, input.participants);
      await requireMembers(
        apartmentId,
        input.participants.map((p) => p.userId),
        'participant_not_member',
      );
      if (isPaid) {
        validatePayers(input.payers, input.amountMinor);
        await requireMembers(
          apartmentId,
          input.payers.map((p) => p.userId),
          'payer_not_member',
        );
      }
      if (input.collectorId) {
        if (isPaid) throw invalid('collector_for_paid_expense');
        await requireMembers(apartmentId, [input.collectorId], 'collector_not_member');
      }

      const terms = await apartmentTerms(apartmentId);
      const id = newId();
      const now = new Date();
      const at = nowIso(now);
      const events: AuditEvent[] = [
        {
          apartmentId,
          actorId: author,
          entityType: 'expense',
          entityId: id,
          action: 'created',
          details: { amount_minor: input.amountMinor, paid: isPaid, revision: 1 },
        },
      ];
      if (input.collectorId)
        events.push({
          apartmentId,
          actorId: author,
          entityType: 'expense',
          entityId: id,
          action: 'collector_set',
          details: { collector_id: input.collectorId },
        });
      return {
        statements: [
          db()
            .prepare(
              `insert into expenses (id, apartment_id, title, description, category_id, category_detail,
                 amount_minor, currency, expense_date, due_date, paid_status, finalize_after,
                 collector_id, client_request_id, created_by, created_at, updated_at)
               values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              id,
              apartmentId,
              input.title.trim(),
              trimOrNull(input.description),
              input.categoryId,
              detail,
              input.amountMinor,
              terms.currency,
              input.expenseDate,
              input.dueDate,
              isPaid ? 'paid' : 'unpaid',
              windowClosesAt(now, terms.approval_days, terms.timezone),
              input.collectorId,
              input.clientRequestId,
              author,
              at,
              at,
            ),
          ...revisionStatements(id, 1, {
            amountMinor: input.amountMinor,
            splitMethod: input.splitMethod,
            shares,
            payers: input.payers,
            createdBy: author,
            reason: null,
            at,
          }),
          ...(isPaid ? chargeStatements(apartmentId, id, 1, input.payers, shares, at) : []),
        ],
        events,
        result: id,
      };
    });
  } catch (error) {
    // The same submission arrived twice at once: the first one stands.
    if (error instanceof AppError && error.code === 'already_exists') {
      const existing = await existingRequest(apartmentId, input.clientRequestId);
      if (existing) return existing;
    }
    throw error;
  }
}

type RevisionRow = { user_id: string; amount_minor: number; basis_points?: number | null };

async function currentRevision(expense: ExpenseRow) {
  const database = db();
  const [method, splits, payers] = await database.batch([
    database
      .prepare('select split_method from expense_revisions where expense_id = ? and revision = ?')
      .bind(expense.id, expense.revision),
    database
      .prepare(
        `select user_id, amount_minor, basis_points from expense_splits
         where expense_id = ? and revision = ? order by user_id`,
      )
      .bind(expense.id, expense.revision),
    database
      .prepare(
        `select user_id, amount_minor from expense_payers
         where expense_id = ? and revision = ? order by user_id`,
      )
      .bind(expense.id, expense.revision),
  ]);
  return {
    splitMethod: (method?.results[0] as { split_method: SplitMethod } | undefined)?.split_method,
    splits: (splits?.results ?? []) as RevisionRow[],
    payers: (payers?.results ?? []) as RevisionRow[],
  };
}

/** Whether the expense's period has closed with it final: then it can only be corrected. */
async function isLocked(expense: ExpenseRow) {
  return expense.status === 'final' && inClosedPeriod(expense.apartment_id, expense.expense_date);
}

function requireCanEdit(expense: ExpenseRow, membership: Membership) {
  if (membership.role !== 'admin' && membership.userId !== expense.created_by)
    throw new AppError('not_allowed_to_edit_expense', 403);
}

async function requireOpenForChange(expense: ExpenseRow) {
  if (expense.status === 'void') throw new AppError('expense_void', 409);
  if (expense.status === 'disputed' || (await hasOpenDispute(expense.id)))
    throw new AppError('expense_disputed', 409);
}

/**
 * People an edit may name: current members, plus anyone already on the
 * expense, so an expense with a former member can still be corrected.
 */
async function requireEditParties(
  expense: ExpenseRow,
  current: { splits: RevisionRow[]; payers: RevisionRow[] },
  userIds: string[],
  error: string,
) {
  const already = new Set([...current.splits, ...current.payers].map((row) => row.user_id));
  const outside = await notMembers(expense.apartment_id, userIds);
  if (outside.some((id) => !already.has(id))) throw invalid(error);
}

export type ExpenseEdit = Omit<NewExpense, 'collectorId' | 'clientRequestId' | 'categoryDetail'> & {
  expectedRevision: number;
  reason: string | null;
};

const sameRows = (a: unknown[], b: unknown[]) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Edits an expense (FR-04.6). Descriptive changes stay on the expense; a
 * change to the money makes a new revision whose charges replace the old
 * ones, and the objection window starts again. A money change based on an
 * older revision is refused, so nobody undoes an edit they did not see.
 */
export async function editExpense(
  userId: string,
  expenseId: string,
  input: ExpenseEdit,
): Promise<number> {
  const { expense: first } = await expenseForMember(expenseId, userId);
  const title = input.title.trim();
  const description = trimOrNull(input.description);
  const reason = trimOrNull(input.reason);
  return writeApartment(first.apartment_id, async () => {
    const { expense, membership } = await expenseForMember(expenseId, userId);
    requireCanEdit(expense, membership);
    await requireOpenForChange(expense);
    if (
      (await isLocked(expense)) ||
      (input.expenseDate !== expense.expense_date &&
        (await inClosedPeriod(expense.apartment_id, input.expenseDate)))
    )
      throw new AppError('period_closed', 409);
    if (input.categoryId && input.categoryId !== expense.category_id)
      await requireActiveCategory(expense.apartment_id, input.categoryId);
    if (input.dueDate && input.dueDate < input.expenseDate)
      throw invalid('due_date_before_expense_date');
    if (reason && reason.length > 500) throw invalid('reason_too_long');

    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const note = (key: string, from: unknown, to: unknown) => {
      if (from !== to) changes[key] = { from, to };
    };
    note('title', expense.title, title);
    note('category_id', expense.category_id, input.categoryId);
    note('description', expense.description, description);
    note('expense_date', expense.expense_date, input.expenseDate);
    note('due_date', expense.due_date, input.dueDate);

    const shares = sharesWithBasis(input.amountMinor, input.splitMethod, input.participants);
    const current = await currentRevision(expense);
    if (expense.paid_status === 'paid') validatePayers(input.payers, input.amountMinor);
    else if (input.payers.length > 0) throw invalid('unpaid_bill_has_no_payers');
    await requireEditParties(
      expense,
      current,
      input.participants.map((p) => p.userId),
      'participant_not_member',
    );
    await requireEditParties(
      expense,
      current,
      input.payers.map((p) => p.userId),
      'payer_not_member',
    );

    const payers = [...input.payers].sort((a, b) => (a.userId < b.userId ? -1 : 1));
    const moneyChanged =
      input.amountMinor !== expense.amount_minor ||
      input.splitMethod !== current.splitMethod ||
      !sameRows(
        shares.map((s) => [s.userId, s.amountMinor, s.basisPoints]),
        current.splits.map((s) => [s.user_id, s.amount_minor, s.basis_points ?? null]),
      ) ||
      !sameRows(
        payers.map((p) => [p.userId, p.amountMinor]),
        current.payers.map((p) => [p.user_id, p.amount_minor]),
      );

    if (!moneyChanged && Object.keys(changes).length === 0)
      return { statements: [], result: expense.revision };
    if (moneyChanged && input.expectedRevision !== expense.revision)
      throw new AppError('expense_changed', 409);

    const now = new Date();
    const at = nowIso(now);
    const database = db();
    const statements: Statement[] = [
      database
        .prepare(
          `update expenses set title = ?, category_id = ?, description = ?, expense_date = ?,
             due_date = ?, updated_at = ? where id = ?`,
        )
        .bind(
          title,
          input.categoryId,
          description,
          input.expenseDate,
          input.dueDate,
          at,
          expense.id,
        ),
    ];
    let revision = expense.revision;
    if (moneyChanged) {
      revision += 1;
      const terms = await apartmentTerms(expense.apartment_id);
      statements.push(
        ...revisionStatements(expense.id, revision, {
          amountMinor: input.amountMinor,
          splitMethod: input.splitMethod,
          shares,
          payers,
          createdBy: userId,
          reason,
          at,
        }),
        reverseChargesStatement(expense.id, at),
        ...(expense.paid_status === 'paid'
          ? chargeStatements(expense.apartment_id, expense.id, revision, payers, shares, at)
          : []),
        database
          .prepare(
            `update expenses set amount_minor = ?, revision = ?, status = 'provisional',
               finalize_after = ?, finalized_at = null where id = ?`,
          )
          .bind(
            input.amountMinor,
            revision,
            windowClosesAt(now, terms.approval_days, terms.timezone),
            expense.id,
          ),
      );
      changes.revision = { from: expense.revision, to: revision };
      note('amount_minor', expense.amount_minor, input.amountMinor);
    }
    return {
      statements,
      events: [
        {
          apartmentId: expense.apartment_id,
          actorId: userId,
          entityType: 'expense',
          entityId: expense.id,
          action: 'edited',
          details: { changes, reason },
        },
      ],
      result: revision,
    };
  });
}

/** Cancels an expense: its charges are reversed and it stays in the history (FR-04.7). */
export async function voidExpense(
  userId: string,
  expenseId: string,
  rawReason: string | null,
): Promise<void> {
  const { expense: first } = await expenseForMember(expenseId, userId);
  const reason = trimOrNull(rawReason);
  await writeApartment(first.apartment_id, async () => {
    const { expense, membership } = await expenseForMember(expenseId, userId);
    requireCanEdit(expense, membership);
    if (expense.status === 'void') return { statements: [], result: undefined };
    await requireOpenForChange(expense);
    if (await isLocked(expense)) throw new AppError('period_closed', 409);
    if (reason && reason.length > 500) throw invalid('reason_too_long');
    const at = nowIso();
    return {
      statements: [
        reverseChargesStatement(expense.id, at),
        db()
          .prepare(`update expenses set status = 'void', updated_at = ? where id = ?`)
          .bind(at, expense.id),
      ],
      events: [
        {
          apartmentId: expense.apartment_id,
          actorId: userId,
          entityType: 'expense',
          entityId: expense.id,
          action: 'voided',
          details: { reason },
        },
      ],
      result: undefined,
    };
  });
}

function requireAuthorOrAdmin(expense: ExpenseRow, membership: Membership) {
  if (expense.created_by !== membership.userId && membership.role !== 'admin')
    throw new AppError('not_allowed', 403);
}

/** Says what a catch-all category such as Other was, or clears it. */
export async function setCategoryDetail(
  userId: string,
  expenseId: string,
  rawDetail: string | null,
): Promise<void> {
  const { expense: first } = await expenseForMember(expenseId, userId);
  const detail = trimOrNull(rawDetail);
  await writeApartment(first.apartment_id, async () => {
    const { expense, membership } = await expenseForMember(expenseId, userId);
    requireAuthorOrAdmin(expense, membership);
    if (expense.status === 'void') throw invalid('expense_void');
    checkCategoryDetail(detail, expense.category_id);
    if (expense.category_detail === detail) return { statements: [], result: undefined };
    return {
      statements: [
        db()
          .prepare('update expenses set category_detail = ?, updated_at = ? where id = ?')
          .bind(detail, nowIso(), expense.id),
      ],
      events: [
        {
          apartmentId: expense.apartment_id,
          actorId: userId,
          entityType: 'expense',
          entityId: expense.id,
          action: 'edited',
          details: { changes: { category_detail: { from: expense.category_detail, to: detail } } },
        },
      ],
      result: undefined,
    };
  });
}

/** Names who will pay a bill that is not paid yet, or clears it. */
export async function setBillCollector(
  userId: string,
  expenseId: string,
  collectorId: string | null,
): Promise<void> {
  const { expense: first } = await expenseForMember(expenseId, userId);
  await writeApartment(first.apartment_id, async () => {
    const { expense, membership } = await expenseForMember(expenseId, userId);
    requireAuthorOrAdmin(expense, membership);
    if (expense.paid_status !== 'unpaid' || expense.status === 'void')
      throw invalid('collector_for_paid_expense');
    if (collectorId)
      await requireMembers(expense.apartment_id, [collectorId], 'collector_not_member');
    if (expense.collector_id === collectorId) return { statements: [], result: undefined };
    return {
      statements: [
        db()
          .prepare('update expenses set collector_id = ?, updated_at = ? where id = ?')
          .bind(collectorId, nowIso(), expense.id),
      ],
      events: [
        {
          apartmentId: expense.apartment_id,
          actorId: userId,
          entityType: 'expense',
          entityId: expense.id,
          action: 'collector_set',
          details: { collector_id: collectorId },
        },
      ],
      result: undefined,
    };
  });
}

/**
 * Records who paid a bill that was added as unpaid (FR-04.8). The split stays
 * as it was; a new revision adds the payers, and the debts start now.
 */
export async function recordBillPayment(
  userId: string,
  expenseId: string,
  payers: Contribution[],
): Promise<void> {
  const { expense: first } = await expenseForMember(expenseId, userId);
  await writeApartment(first.apartment_id, async () => {
    const { expense } = await expenseForMember(expenseId, userId);
    if (expense.paid_status !== 'unpaid' || expense.status === 'void')
      throw new AppError('expense_not_unpaid', 409);
    if (expense.status === 'disputed' || (await hasOpenDispute(expense.id)))
      throw new AppError('expense_disputed', 409);
    validatePayers(payers, expense.amount_minor);
    await requireMembers(
      expense.apartment_id,
      payers.map((p) => p.userId),
      'payer_not_member',
    );
    const current = await currentRevision(expense);
    if (!current.splitMethod) throw new Error(`expense ${expense.id} has no current revision`);
    const revision = expense.revision + 1;
    const now = new Date();
    const at = nowIso(now);
    const terms = await apartmentTerms(expense.apartment_id);
    const shares = current.splits.map((s) => ({
      userId: s.user_id,
      amountMinor: s.amount_minor,
      basisPoints: s.basis_points ?? null,
    }));
    return {
      statements: [
        ...revisionStatements(expense.id, revision, {
          amountMinor: expense.amount_minor,
          splitMethod: current.splitMethod,
          shares,
          payers,
          createdBy: userId,
          reason: 'bill paid',
          at,
        }),
        db()
          .prepare(
            `update expenses set paid_status = 'paid', revision = ?, status = 'provisional',
               finalize_after = ?, updated_at = ? where id = ?`,
          )
          .bind(revision, windowClosesAt(now, terms.approval_days, terms.timezone), at, expense.id),
        ...chargeStatements(expense.apartment_id, expense.id, revision, payers, shares, at),
      ],
      events: [
        {
          apartmentId: expense.apartment_id,
          actorId: userId,
          entityType: 'expense',
          entityId: expense.id,
          action: 'bill_paid',
          details: {
            payers: payers.map((p) => ({ user_id: p.userId, amount_minor: p.amountMinor })),
            revision,
          },
        },
      ],
      result: undefined,
    };
  });
}
