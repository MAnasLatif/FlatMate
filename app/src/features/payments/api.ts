import { api } from '@/lib/api';
import { type PickedImage, uploadPrivateImage } from '@/lib/private-images';

/** Kept distinct everywhere, as SRS FR-07.8 requires. 'final' means confirmed by app policy. */
export type PaymentStatus = 'provisional' | 'disputed' | 'final' | 'void';

/** A member's record that they paid another outside the app. A claim, never proof of a transfer. */
export type Payment = {
  id: string;
  apartmentId: string;
  payerId: string;
  recipientId: string;
  amountMinor: number;
  currency: string;
  paidAt: string;
  reference: string | null;
  status: PaymentStatus;
  /** When the recipient's window to object closes. */
  finalizeAfter: string;
  finalizedAt: string | null;
  expenseId: string | null;
  createdAt: string;
  /** The recipient's account the payer said they paid into, as it was then; null if not given. */
  paidTo: PaidToAccount | null;
};

/**
 * A snapshot of the account a payment went to. `accountId` is null once the
 * account has been deleted; the rest stays as it was when the payment was made.
 */
export type PaidToAccount = {
  accountId: string | null;
  provider: string;
  accountTitle: string;
  identifierMasked: string;
};

/** The recipient's objection to a payment (SRS FR-07). */
export type PaymentObjection = {
  id: string;
  raisedBy: string;
  reason: string;
  isLate: boolean;
  state: 'open' | 'resolved';
  resolution: 'withdrawn' | 'voided' | 'adjusted' | null;
  createdAt: string;
  resolvedAt: string | null;
};

/** A photo of the transfer; the link is valid for an hour. */
export type PaymentProof = { id: string; createdAt: string; url: string | null };

export type PaymentDetail = {
  payment: Payment;
  objections: PaymentObjection[];
  proofs: PaymentProof[];
};

export const PAIR_PAYMENTS_PAGE_SIZE = 20;

/** Payments between the signed-in user and one person, newest first. */
export async function fetchPairPaymentsPage(
  apartmentId: string,
  counterpartyId: string,
  page: number,
): Promise<Payment[]> {
  const { payments } = await api<{ payments: Payment[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/pairs/${counterpartyId}/payments`,
    { query: { page } },
  );
  return payments;
}

/** A payment with its objections and proofs, or null when the user cannot see it. */
export async function fetchPaymentDetail(paymentId: string): Promise<PaymentDetail | null> {
  try {
    return await api<PaymentDetail>('GET', `/v1/payments/${paymentId}`);
  } catch (error) {
    if (error instanceof Error && error.message === 'payment_not_found') return null;
    throw error;
  }
}

export type RecordPaymentInput = {
  apartmentId: string;
  recipientId: string;
  amountMinor: number;
  /** ISO time the payer says they paid, or null for now. */
  paidAt: string | null;
  reference: string | null;
  expenseId: string | null;
  /** One id per payment being recorded, so a retry cannot record two. */
  requestId: string;
  /** The recipient's shared account the payer paid into, if they chose one. */
  receivingAccountId: string | null;
};

export async function recordPayment(input: RecordPaymentInput): Promise<string> {
  const { id } = await api<{ id: string }>('POST', `/v1/apartments/${input.apartmentId}/payments`, {
    body: {
      recipientId: input.recipientId,
      amountMinor: input.amountMinor,
      paidAt: input.paidAt,
      reference: input.reference,
      expenseId: input.expenseId,
      receivingAccountId: input.receivingAccountId,
      clientRequestId: input.requestId,
    },
  });
  return id;
}

export const ACCOUNT_PAYMENTS_PAGE_SIZE = 20;

/** Payments into one of the signed-in user's accounts, newest first. */
export async function fetchAccountPaymentsPage(
  accountId: string,
  page: number,
): Promise<Payment[]> {
  const { payments } = await api<{ payments: Payment[] }>(
    'GET',
    `/v1/accounts/${accountId}/payments`,
    { query: { page } },
  );
  return payments;
}

/** Nets the user's and one person's debts to each other. */
export async function netOff(
  apartmentId: string,
  counterpartyId: string,
  amountMinor: number,
  requestId: string,
): Promise<string> {
  const { id } = await api<{ id: string }>('POST', `/v1/apartments/${apartmentId}/offsets`, {
    body: { counterpartyId, amountMinor, clientRequestId: requestId },
  });
  return id;
}

/** Uploads a photo of the transfer. Safe to retry, like receipts. */
export async function addPaymentProof(paymentId: string, image: PickedImage): Promise<void> {
  await uploadPrivateImage(`/v1/payments/${paymentId}/proofs/${image.id}`, image);
}

/** The recipient says the payment did not arrive. */
export async function declinePayment(paymentId: string, reason: string): Promise<void> {
  await api('POST', `/v1/payments/${paymentId}/decline`, { body: { reason } });
}

export async function withdrawPaymentDecline(objectionId: string): Promise<void> {
  await api('POST', `/v1/payment-objections/${objectionId}/withdraw`);
}

/** The payer cancels a payment that is not final. */
export async function voidPayment(paymentId: string): Promise<void> {
  await api('POST', `/v1/payments/${paymentId}/void`, { body: {} });
}

export type PaymentAdjustmentInput = {
  apartmentId: string;
  payerId: string;
  recipientId: string;
  amountMinor: number;
  reason: string;
  objectionId: string;
  requestId: string;
};

/** Settles a late objection with an adjustment from the payer to the recipient. */
export async function recordPaymentAdjustment(input: PaymentAdjustmentInput): Promise<string> {
  const { id } = await api<{ id: string }>(
    'POST',
    `/v1/apartments/${input.apartmentId}/adjustments`,
    {
      body: {
        debtorId: input.payerId,
        creditorId: input.recipientId,
        amountMinor: input.amountMinor,
        reason: input.reason,
        paymentDisputeId: input.objectionId,
        clientRequestId: input.requestId,
      },
    },
  );
  return id;
}
