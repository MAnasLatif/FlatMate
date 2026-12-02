import { api } from '@/lib/api';

/**
 * Debt simplification (FR-06.5): one step among three people. The debtor
 * owes the middle person, who owes the creditor; once all three accept, the
 * debtor pays the creditor that much directly instead, and nobody's total
 * changes. Steps are private to their three people and admins.
 */
export type DebtTransferState = 'proposed' | 'applied' | 'declined' | 'lapsed';

export type DebtTransferStep = {
  debtorId: string;
  middleId: string;
  creditorId: string;
  amountMinor: number;
};

export type DebtTransfer = DebtTransferStep & {
  id: string;
  state: DebtTransferState;
  proposedBy: string;
  expiresAt: string;
  createdAt: string;
  /** Who has answered, and how. The proposer has accepted by proposing. */
  answers: { userId: string; accepted: boolean }[];
};

/** Chains the user is part of where one payment could replace two, largest first. */
export async function fetchSuggestions(apartmentId: string): Promise<DebtTransferStep[]> {
  const { suggestions } = await api<{ suggestions: DebtTransferStep[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/debt-transfers/suggestions`,
  );
  return suggestions;
}

/** The latest simplifications the user is part of (all of them for an admin), newest first. */
export async function fetchDebtTransfers(apartmentId: string): Promise<DebtTransfer[]> {
  const { transfers } = await api<{ transfers: DebtTransfer[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/debt-transfers`,
  );
  return transfers;
}

/** Proposes a simplification; the proposer's acceptance is counted. */
export async function proposeDebtTransfer(
  apartmentId: string,
  step: DebtTransferStep,
  requestId: string,
): Promise<string> {
  const { id } = await api<{ id: string }>('POST', `/v1/apartments/${apartmentId}/debt-transfers`, {
    body: { ...step, clientRequestId: requestId },
  });
  return id;
}

/** Answers a proposal. Returns its state now: applied once all three accept. */
export async function answerDebtTransfer(
  transferId: string,
  accept: boolean,
): Promise<DebtTransferState> {
  const { state } = await api<{ state: DebtTransferState }>(
    'POST',
    `/v1/debt-transfers/${transferId}/answer`,
    { body: { accept } },
  );
  return state;
}
