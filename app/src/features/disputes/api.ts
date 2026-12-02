import { api } from '@/lib/api';
import type { Json } from '@/lib/json';
import { type PickedImage, uploadPrivateImage } from '@/lib/private-images';

export type DisputeKind = 'decline' | 'adjustment';
export type DisputeState = 'open' | 'escalated' | 'resolved';
export type DisputeResolution = 'adjusted' | 'upheld' | 'withdrawn';

/** A member's objection to an expense (SRS FR-05). */
export type Dispute = {
  id: string;
  apartmentId: string;
  expenseId: string;
  /** The revision that was objected to. */
  expenseRevision: number;
  kind: DisputeKind;
  raisedBy: string;
  reason: string;
  /** The share the raiser proposes for themselves. Zero for a decline. */
  proposedShareMinor: number;
  /** Raised after the objection window closed: an adjustment case that holds nothing. */
  isLate: boolean;
  state: DisputeState;
  resolution: DisputeResolution | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
};

export type DisputeEvent = {
  id: number;
  actorId: string;
  action: 'raised' | 'accepted' | 'rejected' | 'withdrawn' | 'upheld' | 'adjusted';
  message: string | null;
  details: Json;
  createdAt: string;
};

export type DisputeEvidence = {
  id: string;
  uploadedBy: string;
  createdAt: string;
  /** A link to the photo, valid for an hour. */
  url: string | null;
};

export type DisputeDetail = {
  dispute: Dispute;
  events: DisputeEvent[];
  evidence: DisputeEvidence[];
};

/** An expense's disputes, newest first. There are few per expense, so they are not paged. */
export async function fetchExpenseDisputes(expenseId: string): Promise<Dispute[]> {
  const { disputes } = await api<{ disputes: Dispute[] }>(
    'GET',
    `/v1/expenses/${expenseId}/disputes`,
  );
  return disputes;
}

/** A dispute with its history and evidence, or null when the user cannot see it. */
export async function fetchDisputeDetail(disputeId: string): Promise<DisputeDetail | null> {
  try {
    return await api<DisputeDetail>('GET', `/v1/disputes/${disputeId}`);
  } catch (error) {
    if (error instanceof Error && error.message === 'dispute_not_found') return null;
    throw error;
  }
}

export type RaiseDisputeInput = {
  expenseId: string;
  kind: DisputeKind;
  reason: string;
  /** The raiser's proposed share; ignored for a decline. */
  proposedShareMinor: number | null;
  /** One id per dispute being raised, so a retried save cannot raise two. */
  requestId: string;
};

export async function raiseDispute(input: RaiseDisputeInput): Promise<string> {
  const { id } = await api<{ id: string }>('POST', `/v1/expenses/${input.expenseId}/disputes`, {
    body: {
      kind: input.kind,
      reason: input.reason,
      proposedShareMinor: input.proposedShareMinor,
      clientRequestId: input.requestId,
    },
  });
  return id;
}

/** The expense's creator accepts the proposal or rejects it with a message. */
export async function respondToDispute(
  disputeId: string,
  accept: boolean,
  message: string | null,
): Promise<void> {
  await api('POST', `/v1/disputes/${disputeId}/response`, { body: { accept, message } });
}

export async function withdrawDispute(disputeId: string): Promise<void> {
  await api('POST', `/v1/disputes/${disputeId}/withdraw`);
}

/** An admin applies the proposal or upholds the expense, with a message. */
export async function decideDispute(
  disputeId: string,
  apply: boolean,
  message: string,
): Promise<void> {
  await api('POST', `/v1/disputes/${disputeId}/decision`, { body: { apply, message } });
}

/**
 * Uploads a photo and registers it as evidence. Safe to retry, like receipts.
 */
export async function addEvidence(disputeId: string, image: PickedImage): Promise<void> {
  await uploadPrivateImage(`/v1/disputes/${disputeId}/evidence/${image.id}`, image);
}
