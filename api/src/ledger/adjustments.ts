import type { AuditEvent } from '../events/record.ts';
import { db, type Statement } from '../lib/db.ts';
import { newId } from '../lib/ids.ts';

export type NewAdjustment = {
  apartmentId: string;
  debtorId: string;
  creditorId: string;
  amountMinor: number;
  reason: string;
  actorId: string;
  at: string;
  expenseId?: string | null;
  paymentId?: string | null;
  disputeId?: string | null;
  paymentDisputeId?: string | null;
  depositActionId?: string | null;
  debtTransferId?: string | null;
  clientRequestId?: string | null;
};

/**
 * An adjustment: a final debt from `debtor` to `creditor` with its reason,
 * its ledger entry and its activity row. Corrections to settled records are
 * always new adjustments, never edits (SRS section 5).
 */
export function adjustmentWrite(input: NewAdjustment): {
  id: string;
  statements: Statement[];
  event: AuditEvent;
} {
  const id = newId();
  const database = db();
  return {
    id,
    statements: [
      database
        .prepare(
          `insert into adjustments (id, apartment_id, debtor_id, creditor_id, amount_minor, reason,
             expense_id, payment_id, dispute_id, payment_dispute_id, deposit_action_id, debt_transfer_id,
             created_by, client_request_id, created_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          input.apartmentId,
          input.debtorId,
          input.creditorId,
          input.amountMinor,
          input.reason,
          input.expenseId ?? null,
          input.paymentId ?? null,
          input.disputeId ?? null,
          input.paymentDisputeId ?? null,
          input.depositActionId ?? null,
          input.debtTransferId ?? null,
          input.actorId,
          input.clientRequestId ?? null,
          input.at,
        ),
      database
        .prepare(
          `insert into ledger_entries (apartment_id, kind, debtor_id, creditor_id, amount_minor,
             expense_id, adjustment_id, created_at)
           values (?, 'adjustment', ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          input.apartmentId,
          input.debtorId,
          input.creditorId,
          input.amountMinor,
          input.expenseId ?? null,
          id,
          input.at,
        ),
    ],
    event: {
      apartmentId: input.apartmentId,
      actorId: input.actorId,
      entityType: 'adjustment',
      entityId: id,
      action: 'recorded',
    },
  };
}
