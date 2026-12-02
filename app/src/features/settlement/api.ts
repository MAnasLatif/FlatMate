import { api } from '@/lib/api';

export type Period = { id: string; startsOn: string; endsOn: string };

/** What the user and one person owe each other in the open period (SRS FR-08.3). */
export type PreviewRow = {
  counterpartyId: string;
  /** What the user owes them that is payable: final and provisional. */
  oweMinor: number;
  /** What they owe the user that is payable. */
  owedMinor: number;
  /** Held by open disputes, not payable yet. */
  heldOweMinor: number;
  heldOwedMinor: number;
};

export type SettlementPreview = { period: Period | null; rows: PreviewRow[] };

/** An expense behind what two people owe each other, and how much payments and offsets cover. */
/** What made a debt: an expense, or a record that moved or added one. */
export type ObligationSource = 'expense' | 'simplification' | 'deposit' | 'adjustment';

const OBLIGATION_SOURCES: readonly ObligationSource[] = [
  'expense',
  'simplification',
  'deposit',
  'adjustment',
];

export type Obligation = {
  source: ObligationSource;
  /** The expense, simplification, deposit or adjustment the debt comes from. */
  sourceId: string;
  title: string;
  /** The expense's date, or the day the other record was made. */
  date: string;
  /** 'owe': the user owes the other person; 'owed': the other way round. */
  direction: 'owe' | 'owed';
  amountMinor: number;
  coveredMinor: number;
  isHeld: boolean;
};

/** A pair's balance when a period closed. Positive: memberA owed memberB. */
export type ClosingBalance = {
  memberA: string;
  memberB: string;
  finalMinor: number;
  provisionalMinor: number;
  disputedMinor: number;
};

export type ClosedPeriod = Period & {
  closedAt: string;
  openDisputeCount: number;
  /** The pairs the user may see: their own, or every pair for an admin. */
  balances: ClosingBalance[];
};

export const CLOSED_PERIODS_PAGE_SIZE = 6;

/** The open period and what the user would settle with each person now. */
export async function fetchSettlementPreview(apartmentId: string): Promise<SettlementPreview> {
  return api<SettlementPreview>('GET', `/v1/apartments/${apartmentId}/settlement`);
}

/** What the user owes one person and is owed, item by item, and how much is covered. */
export async function fetchPairObligations(
  apartmentId: string,
  counterpartyId: string,
): Promise<Obligation[]> {
  const { obligations } = await api<{
    obligations: (Omit<Obligation, 'source' | 'date'> & { source: string; expenseDate: string })[];
  }>('GET', `/v1/apartments/${apartmentId}/pairs/${counterpartyId}/obligations`);
  return obligations.map((row) => ({
    // A source this version does not know still shows, with its title, but opens nothing.
    source: OBLIGATION_SOURCES.find((source) => source === row.source) ?? 'adjustment',
    sourceId: row.sourceId,
    title: row.title,
    date: row.expenseDate,
    direction: row.direction,
    amountMinor: row.amountMinor,
    coveredMinor: row.coveredMinor,
    isHeld: row.isHeld,
  }));
}

/** Closed periods, newest first, with each pair's balance when they closed. */
export async function fetchClosedPeriodsPage(
  apartmentId: string,
  page: number,
): Promise<ClosedPeriod[]> {
  const { periods } = await api<{ periods: ClosedPeriod[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/periods/closed`,
    { query: { page } },
  );
  return periods;
}

export type MyExit = {
  id: string;
  apartmentId: string;
  apartmentName: string;
  currency: string;
  reason: 'left' | 'removed';
  exitedAt: string;
  /** Positive: the user owed the counterparty when they left. */
  balances: { counterpartyId: string; payableMinor: number; heldMinor: number }[];
};

export const MY_EXITS_LIMIT = 20;

/** The apartments the user left or was removed from, with what was owed then. */
export async function fetchMyExits(): Promise<MyExit[]> {
  const { exits } = await api<{ exits: MyExit[] }>('GET', '/v1/me/exits');
  return exits;
}
