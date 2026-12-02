import type { Membership } from '../authz/membership.ts';
import type { AuditEvent } from '../events/record.ts';
import {
  chargeStatements,
  expenseForMember,
  hasOpenDispute,
  inClosedPeriod,
  reverseChargesStatement,
  revisionStatements,
  type ExpenseRow,
} from '../expenses/service.ts';
import { withUrls } from '../files/storage.ts';
import { adjustmentWrite } from '../ledger/adjustments.ts';
import { db, type Statement } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { nextLocalMidnight, nowIso, windowClosesAt } from '../lib/time.ts';
import { writeApartment } from '../lib/write.ts';
import { apportion, matchDebts, type Contribution, type Share } from '../money/split.ts';

export type DisputeKind = 'decline' | 'adjustment';

type DisputeRow = {
  id: string;
  apartment_id: string;
  expense_id: string;
  expense_revision: number;
  kind: DisputeKind;
  raised_by: string;
  reason: string;
  proposed_share_minor: number;
  is_late: number;
  window_remaining_seconds: number | null;
  state: 'open' | 'escalated' | 'resolved';
  resolution: 'adjusted' | 'upheld' | 'withdrawn' | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
};

const invalid = (code: string) => new AppError(code, 422);

async function revisionAmounts(expense: ExpenseRow) {
  const database = db();
  const [splits, payers] = await database.batch<{ userId: string; amountMinor: number }>([
    database
      .prepare(
        `select user_id as userId, amount_minor as amountMinor from expense_splits
         where expense_id = ? and revision = ? order by user_id`,
      )
      .bind(expense.id, expense.revision),
    database
      .prepare(
        `select user_id as userId, amount_minor as amountMinor from expense_payers
         where expense_id = ? and revision = ? order by user_id`,
      )
      .bind(expense.id, expense.revision),
  ]);
  return { splits: splits?.results ?? [], payers: payers?.results ?? [] };
}

/**
 * The split if the raiser's proposal is applied: they take `share`, and the
 * rest of the total goes to the others in proportion to what they had.
 * Others who had nothing keep nothing.
 */
export function adjustedSplit(splits: Share[], raiserId: string, share: number, total: number) {
  const others = splits.filter((s) => s.userId !== raiserId);
  if (others.reduce((sum, s) => sum + s.amountMinor, 0) === 0)
    throw invalid('adjustment_not_possible');
  const weighted = others.filter((s) => s.amountMinor > 0);
  return [
    { userId: raiserId, amountMinor: share },
    ...apportion(
      total - share,
      weighted.map((s) => ({ userId: s.userId, weight: s.amountMinor })),
    ),
    ...others.filter((s) => s.amountMinor === 0),
  ].sort((a, b) => (a.userId < b.userId ? -1 : 1));
}

/** Net debt per pair, A being the lower id; positive means A owes B. */
function pairNet(payers: Contribution[], shares: Share[], sign: 1 | -1, into: Map<string, number>) {
  for (const debt of matchDebts(payers, shares)) {
    const [a, b] = [debt.debtorId, debt.creditorId].sort();
    const amount = (debt.debtorId === a ? 1 : -1) * debt.amountMinor * sign;
    into.set(`${a}|${b}`, (into.get(`${a}|${b}`) ?? 0) + amount);
  }
}

/**
 * Applies a dispute's proposal. Normally a new revision with the adjusted
 * split; if the expense is final in a closed period, its charges stay and
 * the difference is posted as adjustments instead (SRS FR-05.4).
 */
async function applyProposal(
  dispute: DisputeRow,
  expense: ExpenseRow,
  actorId: string,
  at: Date,
): Promise<{ revision: number; statements: Statement[]; events: AuditEvent[] }> {
  if (expense.revision !== dispute.expense_revision) throw new AppError('expense_changed', 409);
  const { splits, payers } = await revisionAmounts(expense);
  const split = adjustedSplit(
    splits,
    dispute.raised_by,
    dispute.proposed_share_minor,
    expense.amount_minor,
  );
  const iso = nowIso(at);
  const locked =
    expense.status === 'final' &&
    (await inClosedPeriod(expense.apartment_id, expense.expense_date));
  if (locked) {
    if (expense.paid_status !== 'paid')
      return { revision: expense.revision, statements: [], events: [] };
    const net = new Map<string, number>();
    pairNet(payers, split, 1, net);
    pairNet(payers, splits, -1, net);
    const statements: Statement[] = [];
    const events: AuditEvent[] = [];
    for (const [pair, amount] of net) {
      if (amount === 0) continue;
      const [a, b] = pair.split('|') as [string, string];
      const adjustment = adjustmentWrite({
        apartmentId: expense.apartment_id,
        debtorId: amount > 0 ? a : b,
        creditorId: amount > 0 ? b : a,
        amountMinor: Math.abs(amount),
        reason: 'Dispute adjusted after the period closed',
        expenseId: expense.id,
        disputeId: dispute.id,
        actorId,
        at: iso,
      });
      statements.push(...adjustment.statements);
      events.push(adjustment.event);
    }
    return { revision: expense.revision, statements, events };
  }

  const revision = expense.revision + 1;
  const terms = await db()
    .prepare('select timezone, approval_days from apartments where id = ?')
    .bind(expense.apartment_id)
    .first<{ timezone: string; approval_days: number }>();
  if (!terms) throw new AppError('apartment_not_found', 404);
  return {
    revision,
    statements: [
      ...revisionStatements(expense.id, revision, {
        amountMinor: expense.amount_minor,
        splitMethod: 'fixed',
        shares: split.map((s) => ({ ...s, basisPoints: null })),
        payers,
        createdBy: actorId,
        reason: 'dispute adjusted',
        at: iso,
      }),
      reverseChargesStatement(expense.id, iso),
      ...(expense.paid_status === 'paid'
        ? chargeStatements(expense.apartment_id, expense.id, revision, payers, split, iso)
        : []),
      db()
        .prepare(
          `update expenses set revision = ?, status = 'provisional', finalize_after = ?,
             finalized_at = null, updated_at = ? where id = ?`,
        )
        .bind(revision, windowClosesAt(at, terms.approval_days, terms.timezone), iso, expense.id),
    ],
    events: [],
  };
}

/** Ends a dispute's hold: the window picks up with the time it had left. */
async function releaseHold(dispute: DisputeRow, at: Date): Promise<Statement[]> {
  if (dispute.is_late) return [];
  const timezone = await db()
    .prepare('select timezone from apartments where id = ?')
    .bind(dispute.apartment_id)
    .first<string>('timezone');
  const closes = nextLocalMidnight(
    at.getTime() + (dispute.window_remaining_seconds ?? 0) * 1000,
    timezone ?? 'UTC',
  );
  return [
    db()
      .prepare(
        `update expenses set status = 'provisional', finalize_after = ?, updated_at = ?
         where id = ? and status = 'disputed'`,
      )
      .bind(closes, nowIso(at), dispute.expense_id),
  ];
}

function disputeEvent(
  disputeId: string,
  actorId: string,
  action: string,
  message: string | null,
  details: Record<string, unknown>,
  at: string,
): Statement {
  return db()
    .prepare(
      `insert into dispute_events (dispute_id, actor_id, action, message, details, created_at)
       values (?, ?, ?, ?, ?, ?)`,
    )
    .bind(disputeId, actorId, action, message, JSON.stringify(details), at);
}

function resolveStatement(disputeId: string, resolution: string, by: string, at: string) {
  return db()
    .prepare(
      `update disputes set state = 'resolved', resolution = ?, resolved_by = ?, resolved_at = ?
       where id = ?`,
    )
    .bind(resolution, by, at, disputeId);
}

const expenseEvent = (
  dispute: Pick<DisputeRow, 'apartment_id' | 'expense_id' | 'id'>,
  actorId: string,
  action: string,
  details: Record<string, unknown> = {},
): AuditEvent => ({
  apartmentId: dispute.apartment_id,
  actorId,
  entityType: 'expense',
  entityId: dispute.expense_id,
  action,
  details: { dispute_id: dispute.id, ...details },
});

export type NewDispute = {
  kind: DisputeKind;
  reason: string;
  proposedShareMinor: number | null;
  clientRequestId: string | null;
};

/**
 * A member on an expense objects to it (FR-05). Inside the window it holds
 * the expense; after it, it is a late case that holds nothing.
 */
export async function raiseDispute(
  userId: string,
  expenseId: string,
  input: NewDispute,
): Promise<string> {
  const { expense: first } = await expenseForMember(expenseId, userId);
  const reason = input.reason.trim();
  const existing = () =>
    input.clientRequestId
      ? db()
          .prepare('select id from disputes where apartment_id = ? and client_request_id = ?')
          .bind(first.apartment_id, input.clientRequestId)
          .first<string>('id')
      : Promise.resolve(null);
  try {
    return await writeApartment(first.apartment_id, async () => {
      const { expense } = await expenseForMember(expenseId, userId);
      const already = await existing();
      if (already) return { statements: [], result: already };
      if (expense.status === 'void') throw new AppError('expense_void', 409);
      if (expense.created_by === userId) throw new AppError('cannot_dispute_own_expense', 409);
      const { splits } = await revisionAmounts(expense);
      const currentShare = splits.find((s) => s.userId === userId)?.amountMinor;
      if (currentShare === undefined) throw new AppError('not_in_expense', 403);
      if (expense.status === 'disputed' || (await hasOpenDispute(expense.id)))
        throw new AppError('dispute_already_open', 409);
      if (!reason) throw invalid('reason_required');
      if (reason.length > 1000) throw invalid('reason_too_long');
      const proposal = input.kind === 'decline' ? 0 : input.proposedShareMinor;
      if (proposal === null || proposal < 0 || proposal > expense.amount_minor)
        throw invalid('invalid_proposed_share');
      if (proposal === currentShare) throw invalid('proposal_matches_share');
      adjustedSplit(splits, userId, proposal, expense.amount_minor);

      const now = new Date();
      const at = nowIso(now);
      const closes = Date.parse(expense.finalize_after);
      const late = expense.status === 'final' || now.getTime() >= closes;
      const id = newId();
      const database = db();
      return {
        statements: [
          database
            .prepare(
              `insert into disputes (id, apartment_id, expense_id, expense_revision, kind, raised_by,
                 reason, proposed_share_minor, is_late, window_remaining_seconds, client_request_id, created_at)
               values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              id,
              expense.apartment_id,
              expense.id,
              expense.revision,
              input.kind,
              userId,
              reason,
              proposal,
              late ? 1 : 0,
              late ? null : Math.ceil((closes - now.getTime()) / 1000),
              input.clientRequestId,
              at,
            ),
          ...(late
            ? []
            : [
                database
                  .prepare(`update expenses set status = 'disputed', updated_at = ? where id = ?`)
                  .bind(at, expense.id),
              ]),
          disputeEvent(
            id,
            userId,
            'raised',
            reason,
            {
              kind: input.kind,
              current_share_minor: currentShare,
              proposed_share_minor: proposal,
              late,
            },
            at,
          ),
        ],
        events: [
          expenseEvent({ ...expense, expense_id: expense.id, id }, userId, 'dispute_raised', {
            kind: input.kind,
            late,
          }),
        ],
        result: id,
      };
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'already_exists') {
      const already = await existing();
      if (already) return already;
    }
    throw error;
  }
}

async function disputeForMember(disputeId: string, userId: string) {
  const dispute = await db()
    .prepare(
      `select d.* from disputes d
       join apartment_members m on m.apartment_id = d.apartment_id and m.user_id = ? and m.left_at is null
       where d.id = ?`,
    )
    .bind(userId, disputeId)
    .first<DisputeRow>();
  if (!dispute) throw new AppError('dispute_not_found', 404);
  const { expense, membership } = await expenseForMember(dispute.expense_id, userId);
  return { dispute, expense, membership };
}

/** Runs a dispute change behind the apartment's guard, on fresh rows. */
async function onDispute<T>(
  disputeId: string,
  userId: string,
  build: (rows: { dispute: DisputeRow; expense: ExpenseRow; membership: Membership }) => Promise<{
    statements: Statement[];
    events?: AuditEvent[];
    result: T;
  }>,
): Promise<T> {
  const { dispute } = await disputeForMember(disputeId, userId);
  return writeApartment(dispute.apartment_id, async () =>
    build(await disputeForMember(disputeId, userId)),
  );
}

/** The expense's author accepts the proposal, or rejects it with a message for the admins. */
export function respondToDispute(
  userId: string,
  disputeId: string,
  accept: boolean,
  rawMessage: string | null,
): Promise<void> {
  const message = rawMessage?.trim() || null;
  return onDispute(disputeId, userId, async ({ dispute, expense }) => {
    if (expense.created_by !== userId) throw new AppError('not_expense_creator', 403);
    // A repeated answer is a no-op.
    if (
      accept &&
      dispute.state === 'resolved' &&
      dispute.resolution === 'adjusted' &&
      dispute.resolved_by === userId
    )
      return { statements: [], result: undefined };
    if (!accept && dispute.state === 'escalated') {
      const rejected = await db()
        .prepare(
          `select 1 from dispute_events where dispute_id = ? and action = 'rejected' and actor_id = ?`,
        )
        .bind(dispute.id, userId)
        .first();
      if (rejected) return { statements: [], result: undefined };
    }
    if (dispute.state !== 'open') throw new AppError('dispute_not_open', 409);
    if (message && message.length > 1000) throw invalid('message_too_long');
    const now = new Date();
    const at = nowIso(now);
    if (accept) {
      const applied = await applyProposal(dispute, expense, userId, now);
      return {
        statements: [
          ...applied.statements,
          resolveStatement(dispute.id, 'adjusted', userId, at),
          disputeEvent(dispute.id, userId, 'accepted', message, { revision: applied.revision }, at),
        ],
        events: [...applied.events, expenseEvent(dispute, userId, 'dispute_accepted')],
        result: undefined,
      };
    }
    if (!message) throw invalid('message_required');
    return {
      statements: [
        db().prepare(`update disputes set state = 'escalated' where id = ?`).bind(dispute.id),
        disputeEvent(dispute.id, userId, 'rejected', message, {}, at),
      ],
      events: [expenseEvent(dispute, userId, 'dispute_rejected')],
      result: undefined,
    };
  });
}

/**
 * An admin who is neither side applies the proposal or upholds the expense.
 * They decide an escalated dispute, or an open one whose author has left.
 */
export function decideDispute(
  userId: string,
  disputeId: string,
  apply: boolean,
  rawMessage: string,
): Promise<void> {
  const message = rawMessage.trim() || null;
  const outcome = apply ? 'adjusted' : 'upheld';
  return onDispute(disputeId, userId, async ({ dispute, expense, membership }) => {
    if (membership.role !== 'admin' || [dispute.raised_by, expense.created_by].includes(userId))
      throw new AppError('not_allowed_to_decide', 403);
    if (
      dispute.state === 'resolved' &&
      dispute.resolution === outcome &&
      dispute.resolved_by === userId
    )
      return { statements: [], result: undefined };
    const authorLeft = !(await db()
      .prepare(
        'select 1 from apartment_members where apartment_id = ? and user_id = ? and left_at is null',
      )
      .bind(dispute.apartment_id, expense.created_by)
      .first());
    if (!(dispute.state === 'escalated' || (dispute.state === 'open' && authorLeft)))
      throw new AppError('dispute_not_escalated', 409);
    if (!message) throw invalid('message_required');
    if (message.length > 1000) throw invalid('message_too_long');
    const now = new Date();
    const at = nowIso(now);
    const applied = apply
      ? await applyProposal(dispute, expense, userId, now)
      : { revision: null, statements: await releaseHold(dispute, now), events: [] };
    return {
      statements: [
        ...applied.statements,
        resolveStatement(dispute.id, outcome, userId, at),
        disputeEvent(
          dispute.id,
          userId,
          outcome,
          message,
          apply ? { revision: applied.revision } : {},
          at,
        ),
      ],
      events: [...applied.events, expenseEvent(dispute, userId, 'dispute_decided', { outcome })],
      result: undefined,
    };
  });
}

/** The raiser takes their dispute back; the expense's window picks up again. */
export function withdrawDispute(userId: string, disputeId: string): Promise<void> {
  return onDispute(disputeId, userId, async ({ dispute }) => {
    if (dispute.raised_by !== userId) throw new AppError('not_dispute_raiser', 403);
    if (dispute.state === 'resolved' && dispute.resolution === 'withdrawn')
      return { statements: [], result: undefined };
    if (dispute.state === 'resolved') throw new AppError('dispute_not_open', 409);
    const now = new Date();
    const at = nowIso(now);
    return {
      statements: [
        ...(await releaseHold(dispute, now)),
        resolveStatement(dispute.id, 'withdrawn', userId, at),
        disputeEvent(dispute.id, userId, 'withdrawn', null, {}, at),
      ],
      events: [expenseEvent(dispute, userId, 'dispute_withdrawn')],
      result: undefined,
    };
  });
}

export type Dispute = {
  id: string;
  apartmentId: string;
  expenseId: string;
  expenseRevision: number;
  kind: DisputeKind;
  raisedBy: string;
  reason: string;
  proposedShareMinor: number;
  isLate: boolean;
  state: DisputeRow['state'];
  resolution: DisputeRow['resolution'];
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
};

const toDispute = (row: DisputeRow): Dispute => ({
  id: row.id,
  apartmentId: row.apartment_id,
  expenseId: row.expense_id,
  expenseRevision: row.expense_revision,
  kind: row.kind,
  raisedBy: row.raised_by,
  reason: row.reason,
  proposedShareMinor: row.proposed_share_minor,
  isLate: row.is_late === 1,
  state: row.state,
  resolution: row.resolution,
  resolvedBy: row.resolved_by,
  resolvedAt: row.resolved_at,
  createdAt: row.created_at,
});

/** Who can see an expense: current members, and former members who were on it. */
const CAN_VIEW_EXPENSE = `exists (select 1 from expenses x where x.id = d.expense_id and (
  exists (select 1 from apartment_members m
          where m.apartment_id = x.apartment_id and m.user_id = ?1 and m.left_at is null)
  or exists (select 1 from expense_splits s where s.expense_id = x.id and s.user_id = ?1)
  or exists (select 1 from expense_payers p where p.expense_id = x.id and p.user_id = ?1)))`;

/** An expense's disputes, newest first. */
export async function expenseDisputes(userId: string, expenseId: string): Promise<Dispute[]> {
  const { results } = await db()
    .prepare(
      `select d.* from disputes d where d.expense_id = ?2 and ${CAN_VIEW_EXPENSE}
       order by d.created_at desc`,
    )
    .bind(userId, expenseId)
    .all<DisputeRow>();
  return results.map(toDispute);
}

export type DisputeDetail = {
  dispute: Dispute;
  events: {
    id: number;
    actorId: string;
    action: string;
    message: string | null;
    details: unknown;
    createdAt: string;
  }[];
  evidence: { id: string; uploadedBy: string; createdAt: string; url: string | null }[];
};

export async function disputeDetail(userId: string, disputeId: string): Promise<DisputeDetail> {
  const database = db();
  const row = await database
    .prepare(`select d.* from disputes d where d.id = ?2 and ${CAN_VIEW_EXPENSE}`)
    .bind(userId, disputeId)
    .first<DisputeRow>();
  if (!row) throw new AppError('dispute_not_found', 404);
  const [events, evidence] = await database.batch([
    database
      .prepare(
        `select id, actor_id as actorId, action, message, details, created_at as createdAt
         from dispute_events where dispute_id = ? order by id`,
      )
      .bind(disputeId),
    database
      .prepare(
        `select id, uploaded_by as uploadedBy, created_at as createdAt, storage_path as storageKey
         from dispute_attachments where dispute_id = ? order by created_at`,
      )
      .bind(disputeId),
  ]);
  return {
    dispute: toDispute(row),
    events: (
      (events?.results ?? []) as (DisputeDetail['events'][number] & { details: string })[]
    ).map((event) => ({ ...event, details: JSON.parse(event.details) as unknown })),
    evidence: await withUrls(
      (evidence?.results ?? []) as {
        id: string;
        uploadedBy: string;
        createdAt: string;
        storageKey: string;
      }[],
    ),
  };
}
