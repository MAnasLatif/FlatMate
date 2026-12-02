import type { Contribution, SplitMethod, SplitParticipant } from '@/features/expenses/split';
import { api } from '@/lib/api';

/**
 * A security deposit paid to the landlord, with each member's share (FR-10.4,
 * SRS FR-10.4). Shares are never stored as numbers: each is the sum of its
 * holder's entries, which actions only ever add to.
 */
export type DepositActionKind = 'recorded' | 'taken_over' | 'refunded' | 'returned' | 'undone';

export type DepositEntryKind = 'share' | 'transfer_in' | 'transfer_out' | 'refund' | 'deduction';

export type Deduction = { amountMinor: number; reason: string };

export type DepositAction = {
  id: string;
  kind: DepositActionKind;
  /** The order actions happened in. */
  position: number;
  reversesActionId: string | null;
  deductions: Deduction[];
  /** For a return, who the landlord paid it back to. */
  receivedBy: string | null;
  createdBy: string;
  createdAt: string;
};

export type DepositEntry = {
  actionId: string;
  userId: string;
  kind: DepositEntryKind;
  /** Signed: what it adds to the holder's share. */
  amountMinor: number;
  counterpartyId: string | null;
  reason: string | null;
};

export type Deposit = {
  id: string;
  title: string;
  amountMinor: number;
  paidOn: string;
  heldBy: string | null;
  /** Oldest first. */
  actions: DepositAction[];
  entries: DepositEntry[];
};

/** The apartment's deposits, newest first, with their actions and entries. */
export async function fetchDeposits(apartmentId: string): Promise<Deposit[]> {
  const { deposits } = await api<{ deposits: Deposit[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/deposits`,
  );
  return deposits;
}

export type NewDeposit = {
  title: string;
  amountMinor: number;
  paidOn: string;
  heldBy: string | null;
  payers: Contribution[];
  splitMethod: SplitMethod;
  participants: SplitParticipant[];
};

/** Records a deposit: who paid it and whose share each part is. Admins only. */
export async function recordDeposit(
  apartmentId: string,
  deposit: NewDeposit,
  requestId: string,
): Promise<string> {
  const { id } = await api<{ id: string }>('POST', `/v1/apartments/${apartmentId}/deposits`, {
    body: { ...deposit, clientRequestId: requestId },
  });
  return id;
}

/** Someone takes over part of another's share, and owes them for it. Admins only. */
export async function takeOverDepositShare(input: {
  depositId: string;
  fromId: string;
  toId: string;
  amountMinor: number;
  requestId: string;
}): Promise<void> {
  const { depositId, requestId, ...body } = input;
  await api('POST', `/v1/deposits/${depositId}/takeover`, {
    body: { ...body, clientRequestId: requestId },
  });
}

/** One person's share is paid back, less any deductions. Admins only. */
export async function refundDepositShare(input: {
  depositId: string;
  userId: string;
  refundedMinor: number;
  deductions: Deduction[];
  requestId: string;
}): Promise<void> {
  const { depositId, requestId, ...body } = input;
  await api('POST', `/v1/deposits/${depositId}/refund`, {
    body: { ...body, clientRequestId: requestId },
  });
}

/** The deposit comes back to one member, who then owes each other holder their part. */
export async function returnDeposit(input: {
  depositId: string;
  receivedBy: string;
  refundedMinor: number;
  deductions: Deduction[];
  requestId: string;
}): Promise<void> {
  const { depositId, requestId, ...body } = input;
  await api('POST', `/v1/deposits/${depositId}/return`, {
    body: { ...body, clientRequestId: requestId },
  });
}

/** Undoes the latest action on a deposit. */
export async function undoDepositAction(actionId: string, requestId: string): Promise<void> {
  await api('POST', `/v1/deposit-actions/${actionId}/undo`, {
    body: { clientRequestId: requestId },
  });
}
