import type { AuditEvent } from '../events/record.ts';
import { withUrls } from '../files/storage.ts';
import { adjustmentWrite } from '../ledger/adjustments.ts';
import { pairPayable } from '../ledger/balances.ts';
import { db, type Statement } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { nextLocalMidnight, nowIso, windowClosesAt } from '../lib/time.ts';
import { writeApartment } from '../lib/write.ts';
import { MAX_AMOUNT } from '../money/split.ts';

/**
 * Payments are claims, not proof of a transfer: FlatMate never moves money
 * (SRS section 1). A recorded payment lowers what the payer owes; it becomes
 * final when the recipient does not object within the window, which is
 * `confirmed_by_app_policy`, never bank verification.
 */

const invalid = (code: string) => new AppError(code, 422);
const FIVE_MINUTES = 5 * 60 * 1000;

type PaymentRow = {
  id: string;
  apartment_id: string;
  payer_id: string;
  recipient_id: string;
  amount_minor: number;
  currency: string;
  paid_at: string;
  reference: string | null;
  status: 'provisional' | 'disputed' | 'final' | 'void';
  finalize_after: string;
  finalized_at: string | null;
  expense_id: string | null;
  receiving_account_id: string | null;
  paid_to_provider: string | null;
  paid_to_title: string | null;
  paid_to_identifier_masked: string | null;
  created_at: string;
};

const PAYMENT_COLUMNS = `p.id, p.apartment_id, p.payer_id, p.recipient_id, p.amount_minor, p.currency,
  p.paid_at, p.reference, p.status, p.finalize_after, p.finalized_at, p.expense_id,
  p.receiving_account_id, p.paid_to_provider, p.paid_to_title, p.paid_to_identifier_masked, p.created_at`;

export type Payment = {
  id: string;
  apartmentId: string;
  payerId: string;
  recipientId: string;
  amountMinor: number;
  currency: string;
  paidAt: string;
  reference: string | null;
  status: PaymentRow['status'];
  finalizeAfter: string;
  finalizedAt: string | null;
  expenseId: string | null;
  createdAt: string;
  /** The recipient's account it was sent to, as it was when recorded. */
  paidTo: {
    accountId: string | null;
    provider: string;
    accountTitle: string;
    identifierMasked: string;
  } | null;
};

const toPayment = (row: PaymentRow): Payment => ({
  id: row.id,
  apartmentId: row.apartment_id,
  payerId: row.payer_id,
  recipientId: row.recipient_id,
  amountMinor: row.amount_minor,
  currency: row.currency,
  paidAt: row.paid_at,
  reference: row.reference,
  status: row.status,
  finalizeAfter: row.finalize_after,
  finalizedAt: row.finalized_at,
  expenseId: row.expense_id,
  createdAt: row.created_at,
  paidTo:
    row.paid_to_provider && row.paid_to_title && row.paid_to_identifier_masked
      ? {
          accountId: row.receiving_account_id,
          provider: row.paid_to_provider,
          accountTitle: row.paid_to_title,
          identifierMasked: row.paid_to_identifier_masked,
        }
      : null,
});

/** Shows only the last four characters of an account number or wallet id. */
export function maskIdentifier(identifier: string): string {
  const compact = identifier.replace(/[\s-]/g, '');
  return compact.length <= 4 ? compact : `•••• ${compact.slice(-4)}`;
}

async function hasMembershipHistory(apartmentId: string, userId: string) {
  return (
    (await db()
      .prepare('select 1 from apartment_members where apartment_id = ? and user_id = ? limit 1')
      .bind(apartmentId, userId)
      .first()) !== null
  );
}

async function requireHistory(apartmentId: string, userId: string) {
  if (!(await hasMembershipHistory(apartmentId, userId))) throw new AppError('not_member', 403);
}

async function apartmentTerms(apartmentId: string) {
  const row = await db()
    .prepare('select currency, timezone, approval_days from apartments where id = ?')
    .bind(apartmentId)
    .first<{ currency: string; timezone: string; approval_days: number }>();
  if (!row) throw new AppError('apartment_not_found', 404);
  return row;
}

function byRequest(
  table: 'payments' | 'offsets' | 'adjustments',
  apartmentId: string,
  key: string | null,
) {
  if (!key) return Promise.resolve(null);
  return db()
    .prepare(`select id from ${table} where apartment_id = ? and client_request_id = ?`)
    .bind(apartmentId, key)
    .first<string>('id');
}

/** Retries a write once its idempotency key turns out to be taken by a parallel request. */
async function idempotent<T>(run: () => Promise<T>, existing: () => Promise<T | null>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AppError && error.code === 'already_exists') {
      const found = await existing();
      if (found) return found;
    }
    throw error;
  }
}

export type NewPayment = {
  recipientId: string;
  amountMinor: number;
  paidAt: string | null;
  reference: string | null;
  expenseId: string | null;
  receivingAccountId: string | null;
  clientRequestId: string | null;
};

/**
 * The caller records paying someone (FR-07.1). It cannot be more than they
 * owe that person now; a former member can still pay what they owe.
 */
export async function recordPayment(
  apartmentId: string,
  payerId: string,
  input: NewPayment,
): Promise<string> {
  await requireHistory(apartmentId, payerId);
  const reference = input.reference?.trim() || null;
  const existing = () => byRequest('payments', apartmentId, input.clientRequestId);
  return idempotent(
    () =>
      writeApartment(apartmentId, async () => {
        const already = await existing();
        if (already) return { statements: [], result: already };
        if (input.recipientId === payerId) throw invalid('cannot_pay_yourself');
        if (!(await hasMembershipHistory(apartmentId, input.recipientId)))
          throw invalid('recipient_not_member');
        if (input.amountMinor <= 0 || input.amountMinor > MAX_AMOUNT)
          throw invalid('invalid_amount');
        const now = new Date();
        const paidAt = input.paidAt ?? nowIso(now);
        if (Date.parse(paidAt) > now.getTime() + FIVE_MINUTES) throw invalid('paid_at_in_future');
        if (reference && reference.length > 100) throw invalid('reference_too_long');
        if (input.expenseId) {
          const expense = await db()
            .prepare('select 1 from expenses where id = ? and apartment_id = ?')
            .bind(input.expenseId, apartmentId)
            .first();
          if (!expense) throw new AppError('expense_not_found', 404);
        }
        const account = input.receivingAccountId
          ? await db()
              .prepare(
                `select a.id, a.provider, a.account_title, a.account_identifier
                 from receiving_accounts a
                 join receiving_account_shares s on s.account_id = a.id and s.apartment_id = ?
                 where a.id = ? and a.user_id = ?`,
              )
              .bind(apartmentId, input.receivingAccountId, input.recipientId)
              .first<{
                id: string;
                provider: string;
                account_title: string;
                account_identifier: string;
              }>()
          : null;
        if (input.receivingAccountId && !account) throw invalid('account_not_shared');
        if (input.amountMinor > (await pairPayable(apartmentId, payerId, input.recipientId)))
          throw invalid('payment_exceeds_debt');

        const terms = await apartmentTerms(apartmentId);
        const id = newId();
        const at = nowIso(now);
        const database = db();
        return {
          statements: [
            database
              .prepare(
                `insert into payments (id, apartment_id, payer_id, recipient_id, amount_minor, currency,
                   paid_at, reference, finalize_after, expense_id, client_request_id,
                   receiving_account_id, paid_to_provider, paid_to_title, paid_to_identifier_masked, created_at)
                 values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .bind(
                id,
                apartmentId,
                payerId,
                input.recipientId,
                input.amountMinor,
                terms.currency,
                paidAt,
                reference,
                windowClosesAt(now, terms.approval_days, terms.timezone),
                input.expenseId,
                input.clientRequestId,
                account?.id ?? null,
                account?.provider ?? null,
                account?.account_title ?? null,
                account ? maskIdentifier(account.account_identifier) : null,
                at,
              ),
            database
              .prepare(
                `insert into ledger_entries (apartment_id, kind, debtor_id, creditor_id, amount_minor, payment_id, created_at)
                 values (?, 'payment', ?, ?, ?, ?, ?)`,
              )
              .bind(apartmentId, payerId, input.recipientId, input.amountMinor, id, at),
          ],
          events: [
            {
              apartmentId,
              actorId: payerId,
              entityType: 'payment',
              entityId: id,
              action: 'recorded',
            },
          ],
          result: id,
        };
      }),
    existing,
  );
}

async function findPayment(paymentId: string) {
  return db()
    .prepare(`select ${PAYMENT_COLUMNS} from payments p where p.id = ?`)
    .bind(paymentId)
    .first<PaymentRow>();
}

type ObjectionRow = {
  id: string;
  apartment_id: string;
  payment_id: string;
  raised_by: string;
  is_late: number;
  window_remaining_seconds: number | null;
  state: 'open' | 'resolved';
  resolution: string | null;
};

function objectionEvent(
  disputeId: string,
  actorId: string,
  action: string,
  message: string | null,
  at: string,
) {
  return db()
    .prepare(
      `insert into payment_dispute_events (dispute_id, actor_id, action, message, created_at)
       values (?, ?, ?, ?, ?)`,
    )
    .bind(disputeId, actorId, action, message, at);
}

const paymentEvent = (payment: PaymentRow, actorId: string, action: string): AuditEvent => ({
  apartmentId: payment.apartment_id,
  actorId,
  entityType: 'payment',
  entityId: payment.id,
  action,
});

/**
 * The recipient says they did not receive it (FR-07.3). Inside the window the
 * payment stops counting; after it, the objection is a late case.
 */
export async function declinePayment(
  userId: string,
  paymentId: string,
  rawReason: string,
): Promise<string> {
  const first = await findPayment(paymentId);
  if (!first || first.recipient_id !== userId) throw new AppError('payment_not_found', 404);
  await requireHistory(first.apartment_id, userId);
  const reason = rawReason.trim();
  return writeApartment(first.apartment_id, async () => {
    const payment = await findPayment(paymentId);
    if (!payment) throw new AppError('payment_not_found', 404);
    const open = await db()
      .prepare(`select id from payment_disputes where payment_id = ? and state = 'open'`)
      .bind(paymentId)
      .first<string>('id');
    if (open) return { statements: [], result: open };
    if (payment.status === 'void') throw new AppError('payment_void', 409);
    if (!reason) throw invalid('reason_required');
    if (reason.length > 1000) throw invalid('reason_too_long');
    const now = new Date();
    const at = nowIso(now);
    const closes = Date.parse(payment.finalize_after);
    const late = payment.status === 'final' || now.getTime() >= closes;
    const id = newId();
    return {
      statements: [
        db()
          .prepare(
            `insert into payment_disputes (id, apartment_id, payment_id, raised_by, reason, is_late,
               window_remaining_seconds, created_at)
             values (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            payment.apartment_id,
            payment.id,
            userId,
            reason,
            late ? 1 : 0,
            late ? null : Math.ceil((closes - now.getTime()) / 1000),
            at,
          ),
        ...(late
          ? []
          : [
              db().prepare(`update payments set status = 'disputed' where id = ?`).bind(payment.id),
            ]),
        objectionEvent(id, userId, 'raised', reason, at),
      ],
      events: [paymentEvent(payment, userId, 'declined')],
      result: id,
    };
  });
}

async function findObjection(objectionId: string) {
  return db()
    .prepare(
      `select id, apartment_id, payment_id, raised_by, is_late, window_remaining_seconds, state, resolution
       from payment_disputes where id = ?`,
    )
    .bind(objectionId)
    .first<ObjectionRow>();
}

/** The recipient takes their objection back; the payment's window resumes. */
export async function withdrawDecline(userId: string, objectionId: string): Promise<void> {
  const first = await findObjection(objectionId);
  if (!first) throw new AppError('dispute_not_found', 404);
  await writeApartment(first.apartment_id, async () => {
    const objection = await findObjection(objectionId);
    const payment = objection && (await findPayment(objection.payment_id));
    if (!objection || !payment) throw new AppError('dispute_not_found', 404);
    if (objection.raised_by !== userId) throw new AppError('not_dispute_raiser', 403);
    if (objection.state === 'resolved' && objection.resolution === 'withdrawn')
      return { statements: [], result: undefined };
    if (objection.state === 'resolved') throw new AppError('dispute_not_open', 409);
    const now = new Date();
    const at = nowIso(now);
    const statements: Statement[] = [];
    if (!objection.is_late) {
      const { timezone } = await apartmentTerms(payment.apartment_id);
      statements.push(
        db()
          .prepare(
            `update payments set status = 'provisional', finalize_after = ?
             where id = ? and status = 'disputed'`,
          )
          .bind(
            nextLocalMidnight(
              now.getTime() + (objection.window_remaining_seconds ?? 0) * 1000,
              timezone,
            ),
            payment.id,
          ),
      );
    }
    statements.push(
      db()
        .prepare(
          `update payment_disputes set state = 'resolved', resolution = 'withdrawn', resolved_by = ?,
             resolved_at = ? where id = ?`,
        )
        .bind(userId, at, objection.id),
      objectionEvent(objection.id, userId, 'withdrawn', null, at),
    );
    return {
      statements,
      events: [paymentEvent(payment, userId, 'decline_withdrawn')],
      result: undefined,
    };
  });
}

/** The payer cancels a payment that is not final yet; an open objection ends with it. */
export async function voidPayment(userId: string, paymentId: string, rawMessage: string | null) {
  const first = await findPayment(paymentId);
  if (!first || first.payer_id !== userId) throw new AppError('payment_not_found', 404);
  await requireHistory(first.apartment_id, userId);
  const message = rawMessage?.trim() || null;
  await writeApartment(first.apartment_id, async () => {
    const payment = await findPayment(paymentId);
    if (!payment) throw new AppError('payment_not_found', 404);
    if (payment.status === 'void') return { statements: [], result: undefined };
    if (payment.status === 'final') throw new AppError('payment_final', 409);
    if (message && message.length > 1000) throw invalid('message_too_long');
    const at = nowIso();
    const open = await db()
      .prepare(`select id from payment_disputes where payment_id = ? and state = 'open'`)
      .bind(payment.id)
      .first<string>('id');
    return {
      statements: [
        db().prepare(`update payments set status = 'void' where id = ?`).bind(payment.id),
        ...(open
          ? [
              db()
                .prepare(
                  `update payment_disputes set state = 'resolved', resolution = 'voided',
                     resolved_by = ?, resolved_at = ? where id = ?`,
                )
                .bind(userId, at, open),
              objectionEvent(open, userId, 'voided', message, at),
            ]
          : []),
      ],
      events: [paymentEvent(payment, userId, 'voided')],
      result: undefined,
    };
  });
}

/**
 * Nets two members' debts to each other (FR-07.5): a pair of offset entries,
 * at most what each owes the other now. Who funded each expense stays as it was.
 */
export async function netOff(
  apartmentId: string,
  me: string,
  counterpartyId: string,
  amountMinor: number | null,
  clientRequestId: string | null,
): Promise<string> {
  await requireHistory(apartmentId, me);
  const existing = () => byRequest('offsets', apartmentId, clientRequestId);
  return idempotent(
    () =>
      writeApartment(apartmentId, async () => {
        const already = await existing();
        if (already) return { statements: [], result: already };
        if (counterpartyId === me) throw invalid('cannot_offset_with_yourself');
        if (!(await hasMembershipHistory(apartmentId, counterpartyId)))
          throw invalid('counterparty_not_member');
        if (amountMinor !== null && (amountMinor <= 0 || amountMinor > MAX_AMOUNT))
          throw invalid('invalid_amount');
        const available = Math.min(
          await pairPayable(apartmentId, me, counterpartyId),
          await pairPayable(apartmentId, counterpartyId, me),
        );
        if (available <= 0) throw invalid('nothing_to_offset');
        const amount = amountMinor ?? available;
        if (amount > available) throw invalid('offset_exceeds_debt');
        const id = newId();
        const at = nowIso();
        const database = db();
        const entry = (debtor: string, creditor: string) =>
          database
            .prepare(
              `insert into ledger_entries (apartment_id, kind, debtor_id, creditor_id, amount_minor, offset_id, created_at)
               values (?, 'offset', ?, ?, ?, ?, ?)`,
            )
            .bind(apartmentId, debtor, creditor, amount, id, at);
        return {
          statements: [
            database
              .prepare(
                `insert into offsets (id, apartment_id, initiator_id, counterparty_id, amount_minor, client_request_id, created_at)
                 values (?, ?, ?, ?, ?, ?, ?)`,
              )
              .bind(id, apartmentId, me, counterpartyId, amount, clientRequestId, at),
            entry(me, counterpartyId),
            entry(counterpartyId, me),
          ],
          events: [
            { apartmentId, actorId: me, entityType: 'offset', entityId: id, action: 'netted_off' },
          ],
          result: id,
        };
      }),
    existing,
  );
}

export type NewAdjustment = {
  debtorId: string;
  creditorId: string;
  amountMinor: number;
  reason: string;
  expenseId: string | null;
  /** A late objection to a payment that this adjustment settles. */
  paymentDisputeId: string | null;
  clientRequestId: string | null;
};

/**
 * A correction (FR-07.6): the debtor admits a debt, or an admin who is not
 * the creditor records one. Settling a late payment objection resolves it.
 */
export async function recordAdjustment(
  apartmentId: string,
  actorId: string,
  input: NewAdjustment,
): Promise<string> {
  await requireHistory(apartmentId, actorId);
  const reason = input.reason.trim();
  const existing = () => byRequest('adjustments', apartmentId, input.clientRequestId);
  return idempotent(
    () =>
      writeApartment(apartmentId, async () => {
        const already = await existing();
        if (already) return { statements: [], result: already };
        const admin = await db()
          .prepare(
            `select 1 from apartment_members
             where apartment_id = ? and user_id = ? and left_at is null and role = 'admin'`,
          )
          .bind(apartmentId, actorId)
          .first();
        if (!(actorId === input.debtorId || (actorId !== input.creditorId && admin)))
          throw new AppError('not_allowed_to_adjust', 403);
        if (input.debtorId === input.creditorId) throw invalid('cannot_adjust_with_yourself');
        const people = await db()
          .prepare(
            `select count(distinct user_id) as n from apartment_members
             where apartment_id = ? and user_id in (?, ?)`,
          )
          .bind(apartmentId, input.debtorId, input.creditorId)
          .first<number>('n');
        if (people !== 2) throw invalid('member_not_found');
        if (input.amountMinor <= 0 || input.amountMinor > MAX_AMOUNT)
          throw invalid('invalid_amount');
        if (!reason) throw invalid('reason_required');
        if (reason.length > 500) throw invalid('reason_too_long');
        if (input.expenseId) {
          const expense = await db()
            .prepare('select 1 from expenses where id = ? and apartment_id = ?')
            .bind(input.expenseId, apartmentId)
            .first();
          if (!expense) throw new AppError('expense_not_found', 404);
        }
        let paymentId: string | null = null;
        if (input.paymentDisputeId) {
          const objection = await findObjection(input.paymentDisputeId);
          if (
            !objection ||
            objection.apartment_id !== apartmentId ||
            objection.state !== 'open' ||
            !objection.is_late
          )
            throw new AppError('dispute_not_open', 409);
          const payment = await findPayment(objection.payment_id);
          if (payment?.payer_id !== input.debtorId || payment.recipient_id !== input.creditorId)
            throw invalid('adjustment_does_not_match_payment');
          paymentId = payment.id;
        }
        const at = nowIso();
        const adjustment = adjustmentWrite({
          apartmentId,
          debtorId: input.debtorId,
          creditorId: input.creditorId,
          amountMinor: input.amountMinor,
          reason,
          expenseId: input.expenseId,
          paymentId,
          paymentDisputeId: input.paymentDisputeId,
          actorId,
          clientRequestId: input.clientRequestId,
          at,
        });
        return {
          statements: [
            ...adjustment.statements,
            ...(input.paymentDisputeId
              ? [
                  db()
                    .prepare(
                      `update payment_disputes set state = 'resolved', resolution = 'adjusted',
                         resolved_by = ?, resolved_at = ? where id = ?`,
                    )
                    .bind(actorId, at, input.paymentDisputeId),
                  objectionEvent(input.paymentDisputeId, actorId, 'adjusted', reason, at),
                ]
              : []),
          ],
          events: [adjustment.event],
          result: adjustment.id,
        };
      }),
    existing,
  );
}

/** Who can see a payment: current members of its apartment, and the two people on it. */
const CAN_VIEW = `(p.payer_id = ?1 or p.recipient_id = ?1 or exists (
  select 1 from apartment_members m where m.apartment_id = p.apartment_id and m.user_id = ?1 and m.left_at is null))`;

export type PaymentDetail = {
  payment: Payment;
  objections: {
    id: string;
    raisedBy: string;
    reason: string;
    isLate: boolean;
    state: 'open' | 'resolved';
    resolution: string | null;
    createdAt: string;
    resolvedAt: string | null;
  }[];
  proofs: { id: string; createdAt: string; url: string | null }[];
};

export async function paymentDetail(userId: string, paymentId: string): Promise<PaymentDetail> {
  const database = db();
  const row = await database
    .prepare(`select ${PAYMENT_COLUMNS} from payments p where p.id = ?2 and ${CAN_VIEW}`)
    .bind(userId, paymentId)
    .first<PaymentRow>();
  if (!row) throw new AppError('payment_not_found', 404);
  const [objections, proofs] = await database.batch([
    database
      .prepare(
        `select id, raised_by as raisedBy, reason, is_late, state, resolution,
           created_at as createdAt, resolved_at as resolvedAt
         from payment_disputes where payment_id = ? order by created_at`,
      )
      .bind(paymentId),
    database
      .prepare(
        `select id, created_at as createdAt, storage_path as storageKey from payment_attachments
         where payment_id = ? order by created_at`,
      )
      .bind(paymentId),
  ]);
  return {
    payment: toPayment(row),
    objections: (
      (objections?.results ?? []) as (PaymentDetail['objections'][number] & { is_late: number })[]
    ).map(({ is_late, ...objection }) => ({ ...objection, isLate: is_late === 1 })),
    proofs: await withUrls(
      (proofs?.results ?? []) as { id: string; createdAt: string; storageKey: string }[],
    ),
  };
}

export const PAYMENTS_PAGE_SIZE = 20;

/** Payments between the caller and one person, newest first. */
export async function pairPayments(
  apartmentId: string,
  me: string,
  counterpartyId: string,
  page: number,
): Promise<Payment[]> {
  const { results } = await db()
    .prepare(
      `select ${PAYMENT_COLUMNS} from payments p
       where p.apartment_id = ?1
         and ((p.payer_id = ?2 and p.recipient_id = ?3) or (p.payer_id = ?3 and p.recipient_id = ?2))
       order by p.created_at desc limit ?4 offset ?5`,
    )
    .bind(apartmentId, me, counterpartyId, PAYMENTS_PAGE_SIZE, page * PAYMENTS_PAGE_SIZE)
    .all<PaymentRow>();
  return results.map(toPayment);
}

/** Payments sent to one of the caller's receiving accounts, newest first. */
export async function accountPayments(
  me: string,
  accountId: string,
  page: number,
): Promise<Payment[]> {
  const { results } = await db()
    .prepare(
      `select ${PAYMENT_COLUMNS} from payments p
       where p.receiving_account_id = ? and p.recipient_id = ?
       order by p.paid_at desc limit ? offset ?`,
    )
    .bind(accountId, me, PAYMENTS_PAGE_SIZE, page * PAYMENTS_PAGE_SIZE)
    .all<PaymentRow>();
  return results.map(toPayment);
}
