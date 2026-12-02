import { api } from '@/lib/api';
import type { Json } from '@/lib/json';
import { type PickedImage, uploadPrivateImage } from '@/lib/private-images';

import type { ValidExpense } from './draft';
import { type ExpenseSearch, NO_SEARCH, searchArguments } from './search';
import type { Contribution, SplitMethod } from './split';

export type ExpenseStatus = 'provisional' | 'disputed' | 'final' | 'void';

export type ExpenseListItem = {
  id: string;
  title: string;
  amount_minor: number;
  currency: string;
  expense_date: string;
  due_date: string | null;
  category_detail: string | null;
  status: string;
  paid_status: string;
  created_at: string;
  category: { name: string } | null;
  /**
   * What this expense means for the signed-in user: positive, they receive
   * it; negative, they send it; null when it creates no debts (void, or a
   * bill nobody has paid yet). Gross, before any payments.
   */
  my_position_minor: number | null;
  /**
   * What is still open of that position after payments, offsets and
   * simplifications, with the same sign; 0 once settled, null without a
   * position.
   */
  my_open_minor: number | null;
};

export type Balance = {
  counterpartyId: string;
  /** Positive: the signed-in user owes this person. Negative: they owe the user. */
  finalMinor: number;
  provisionalMinor: number;
  disputedMinor: number;
};

export const EXPENSES_PAGE_SIZE = 20;

/** Amounts by state. Final and provisional are payable; disputed amounts are held. */
export type StateAmounts = { finalMinor: number; provisionalMinor: number; disputedMinor: number };

/** What the signed-in user owes one person and what that person owes them, gross. */
export type PairBalance = { counterpartyId: string; owe: StateAmounts; owed: StateAmounts };

/** An expense between the signed-in user and one person, with what it adds each way. */
export type PairExpense = {
  expenseId: string;
  title: string;
  expenseDate: string;
  currency: string;
  status: ExpenseStatus;
  paidStatus: 'paid' | 'unpaid';
  /** What it makes the user owe them, after any reversals. */
  oweMinor: number;
  /** What it makes them owe the user, after any reversals. */
  owedMinor: number;
  /** What of oweMinor is still open after payments, offsets and simplifications. */
  oweOpenMinor: number;
  /** What of owedMinor is still open. */
  owedOpenMinor: number;
};

export const PAIR_EXPENSES_PAGE_SIZE = 20;

/** One entry in an expense's history, from the apartment's audit trail. */
export type HistoryEvent = {
  id: number;
  actorId: string | null;
  action: string;
  details: Json;
  createdAt: string;
};

/** Everything the expense detail screen shows, as of the expense's current revision. */
export type ExpenseDetail = {
  id: string;
  apartmentId: string;
  title: string;
  description: string | null;
  categoryId: string | null;
  categoryName: string | null;
  /** What a catch-all category such as Other was. */
  categoryDetail: string | null;
  amountMinor: number;
  currency: string;
  expenseDate: string;
  dueDate: string | null;
  paidStatus: 'paid' | 'unpaid';
  /** Who will pay an unpaid bill, if named; kept on record after it is paid. */
  collectorId: string | null;
  status: ExpenseStatus;
  revision: number;
  /** When the objection window closes, if no dispute is opened. */
  finalizeAfter: string;
  finalizedAt: string | null;
  createdBy: string;
  createdAt: string;
  splitMethod: SplitMethod;
  splits: { userId: string; amountMinor: number; basisPoints: number | null }[];
  /** Empty while a bill is unpaid. */
  payers: Contribution[];
  history: HistoryEvent[];
};

/** The most history entries shown for one expense. */
export const EXPENSE_HISTORY_LIMIT = 50;

export async function postExpense(
  apartmentId: string,
  expense: ValidExpense,
  requestId: string,
): Promise<string> {
  const { id } = await api<{ id: string }>('POST', `/v1/apartments/${apartmentId}/expenses`, {
    body: { ...expense, clientRequestId: requestId },
  });
  return id;
}

/** Changes what a catch-all category such as Other was, or clears it with null. */
export async function setExpenseCategoryDetail(
  expenseId: string,
  detail: string | null,
): Promise<void> {
  await api('PUT', `/v1/expenses/${expenseId}/category-detail`, { body: { detail } });
}

/** Names who will pay a bill that is not paid yet, or clears it with null. */
export async function setBillCollector(
  expenseId: string,
  collectorId: string | null,
): Promise<void> {
  await api('PUT', `/v1/expenses/${expenseId}/collector`, { body: { collectorId } });
}

type ApiListItem = {
  id: string;
  title: string;
  amountMinor: number;
  currency: string;
  expenseDate: string;
  dueDate: string | null;
  categoryName: string | null;
  categoryDetail: string | null;
  status: string;
  paidStatus: string;
  createdAt: string;
  myPositionMinor: number | null;
  myOpenMinor: number | null;
};

/** One page of the expenses dated in the month starting on monthStartDate, newest first. */
export async function fetchExpensesPage(
  apartmentId: string,
  monthStartDate: string,
  nextMonthStartDate: string,
  page: number,
  search: ExpenseSearch = NO_SEARCH,
): Promise<ExpenseListItem[]> {
  // The server filters, so a filter finds expenses on pages not loaded yet.
  const { expenses } = await api<{ expenses: ApiListItem[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/expenses`,
    { query: { from: monthStartDate, to: nextMonthStartDate, page, ...searchArguments(search) } },
  );
  return expenses.map((row) => ({
    id: row.id,
    title: row.title,
    amount_minor: row.amountMinor,
    currency: row.currency,
    expense_date: row.expenseDate,
    due_date: row.dueDate,
    category_detail: row.categoryDetail,
    status: row.status,
    paid_status: row.paidStatus,
    created_at: row.createdAt,
    category: row.categoryName === null ? null : { name: row.categoryName },
    my_position_minor: row.myPositionMinor,
    my_open_minor: row.myOpenMinor,
  }));
}

/**
 * Loads an expense with its current split, payers and history, or null when
 * the user cannot see it.
 */
export async function fetchExpenseDetail(expenseId: string): Promise<ExpenseDetail | null> {
  try {
    const { expense } = await api<{ expense: ExpenseDetail }>('GET', `/v1/expenses/${expenseId}`);
    return expense;
  } catch (error) {
    if (error instanceof Error && error.message === 'expense_not_found') return null;
    throw error;
  }
}

/** Records who paid a bill that was added as unpaid. Its debts start from this payment. */
export async function recordBillPayment(expenseId: string, payers: Contribution[]): Promise<void> {
  await api('POST', `/v1/expenses/${expenseId}/bill-payment`, { body: { payers } });
}

/**
 * Saves an edited expense. The server keeps descriptive changes on the expense
 * and turns money changes into a new revision. `expectedRevision` is the
 * revision the edit was based on, so a stale edit is refused rather than
 * undoing someone else's.
 */
export async function editExpense(
  expenseId: string,
  expectedRevision: number,
  expense: ValidExpense,
  reason: string | null,
): Promise<void> {
  await api('PATCH', `/v1/expenses/${expenseId}`, {
    body: {
      title: expense.title,
      amountMinor: expense.amountMinor,
      expenseDate: expense.expenseDate,
      splitMethod: expense.splitMethod,
      participants: expense.participants,
      payers: expense.payers,
      categoryId: expense.categoryId,
      description: expense.description,
      dueDate: expense.dueDate,
      expectedRevision,
      reason,
    },
  });
}

/** Cancels an expense: it stops counting toward balances but stays in the history. */
export async function voidExpense(expenseId: string): Promise<void> {
  await api('POST', `/v1/expenses/${expenseId}/void`, { body: {} });
}

export async function fetchMyBalances(apartmentId: string): Promise<Balance[]> {
  const { balances } = await api<{ balances: Balance[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/balances`,
  );
  return balances;
}

export async function fetchPairBalances(apartmentId: string): Promise<PairBalance[]> {
  const { balances } = await api<{ balances: PairBalance[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/pair-balances`,
  );
  return balances;
}

export async function fetchPairExpensesPage(
  apartmentId: string,
  counterpartyId: string,
  page: number,
): Promise<PairExpense[]> {
  const { expenses } = await api<{ expenses: PairExpense[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/pairs/${counterpartyId}/expenses`,
    { query: { page } },
  );
  return expenses;
}

export async function fetchMyMonthlyShare(
  apartmentId: string,
  monthStartDate: string,
): Promise<number> {
  const { shareMinor } = await api<{ shareMinor: number }>(
    'GET',
    `/v1/apartments/${apartmentId}/monthly-share`,
    { query: { month: monthStartDate } },
  );
  return shareMinor;
}

/** A receipt photo: a link valid for an hour. */
export type Attachment = { id: string; createdAt: string; url: string | null };

/**
 * Uploads a receipt and registers it. Safe to retry: the photo's id makes a
 * second upload land on the same receipt.
 */
export async function uploadReceipt(expenseId: string, receipt: PickedImage): Promise<void> {
  await uploadPrivateImage(`/v1/expenses/${expenseId}/receipts/${receipt.id}`, receipt);
}

export async function fetchAttachments(expenseId: string): Promise<Attachment[]> {
  const { receipts } = await api<{ receipts: Attachment[] }>(
    'GET',
    `/v1/expenses/${expenseId}/receipts`,
  );
  return receipts;
}

/** One month of the comparison: the apartment's spending and the user's share. */
export type MonthSpending = { month: string; totalMinor: number; myShareMinor: number };

/** The last `months` months up to the current one, oldest first. */
export async function fetchMonthlySpending(
  apartmentId: string,
  months: number,
): Promise<MonthSpending[]> {
  const { months: rows } = await api<{ months: MonthSpending[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/monthly-spending`,
    { query: { months } },
  );
  return rows;
}
