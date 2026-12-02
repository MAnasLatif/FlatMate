import type { Membership } from '../authz/membership.ts';
import type { AuditEvent } from '../events/record.ts';
import { db, type Statement } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { nowIso, todayIn } from '../lib/time.ts';
import { writeApartment } from '../lib/write.ts';
import {
  apportion,
  computeShares,
  matchDebts,
  MAX_AMOUNT,
  validatePayers,
  type Contribution,
  type Participant,
  type SplitMethod,
} from '../money/split.ts';

/**
 * Security deposits (FR-11): who paid in, whose share it is, and what happens
 * to it. Each change is an immutable action with entries; the debts it
 * creates between members are adjustments. Only the latest action can be
 * undone, by a reversing action.
 */

const invalid = (code: string) => new AppError(code, 422);

export type Deduction = { amountMinor: number; reason: string };
type ActionKind = 'recorded' | 'taken_over' | 'refunded' | 'returned' | 'undone';

const AUDIT_ACTION: Record<ActionKind, string> = {
  recorded: 'recorded',
  taken_over: 'share_taken_over',
  refunded: 'share_refunded',
  returned: 'returned',
  undone: 'undone',
};

function deductionsTotal(deductions: Deduction[]): number {
  for (const d of deductions) {
    const reason = d.reason.trim();
    if (!Number.isSafeInteger(d.amountMinor) || d.amountMinor <= 0 || d.amountMinor > MAX_AMOUNT)
      throw invalid('invalid_deductions');
    if (reason.length < 1 || reason.length > 200) throw invalid('invalid_deductions');
  }
  return deductions.reduce((sum, d) => sum + d.amountMinor, 0);
}

async function currentMembers(apartmentId: string): Promise<Set<string>> {
  const { results } = await db()
    .prepare('select user_id from apartment_members where apartment_id = ? and left_at is null')
    .bind(apartmentId)
    .all<{ user_id: string }>();
  return new Set(results.map((r) => r.user_id));
}

async function sharesNow(depositId: string): Promise<{ userId: string; amountMinor: number }[]> {
  const { results } = await db()
    .prepare(
      `select user_id as userId, sum(amount_minor) as amountMinor from deposit_entries
       where deposit_id = ? group by user_id having sum(amount_minor) <> 0 order by user_id`,
    )
    .bind(depositId)
    .all<{ userId: string; amountMinor: number }>();
  return results;
}

/** One action's rows: the action, its entries and adjustments, and its activity entry. */
class ActionWrite {
  readonly id = newId();
  readonly at = nowIso();
  readonly statements: Statement[] = [];
  private readonly affected = new Set<string>();

  constructor(
    readonly apartmentId: string,
    readonly depositId: string,
    readonly kind: ActionKind,
    readonly adminId: string,
    extra: {
      clientRequestId: string | null;
      deductions?: Deduction[];
      reversesActionId?: string | null;
      receivedBy?: string | null;
    },
  ) {
    this.statements.push(
      db()
        .prepare(
          `insert into deposit_actions (id, position, deposit_id, apartment_id, kind, reverses_action_id,
             deductions, received_by, created_by, client_request_id, created_at)
           values (?, (select coalesce(max(position), 0) + 1 from deposit_actions where deposit_id = ?),
             ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          this.id,
          depositId,
          depositId,
          apartmentId,
          kind,
          extra.reversesActionId ?? null,
          JSON.stringify(
            (extra.deductions ?? []).map((d) => ({
              amount_minor: d.amountMinor,
              reason: d.reason.trim(),
            })),
          ),
          extra.receivedBy ?? null,
          adminId,
          extra.clientRequestId,
          this.at,
        ),
    );
  }

  entry(
    userId: string,
    kind: string,
    amountMinor: number,
    counterpartyId: string | null = null,
    reason: string | null = null,
  ) {
    this.affected.add(userId);
    this.statements.push(
      db()
        .prepare(
          `insert into deposit_entries (id, action_id, deposit_id, user_id, kind, amount_minor, counterparty_id, reason, created_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          newId(),
          this.id,
          this.depositId,
          userId,
          kind,
          amountMinor,
          counterpartyId,
          reason,
          this.at,
        ),
    );
  }

  adjustment(debtorId: string, creditorId: string, amountMinor: number, reason: string) {
    const id = newId();
    this.affected.add(debtorId).add(creditorId);
    this.statements.push(
      db()
        .prepare(
          `insert into adjustments (id, apartment_id, debtor_id, creditor_id, amount_minor, reason, created_by,
             deposit_action_id, created_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          this.apartmentId,
          debtorId,
          creditorId,
          amountMinor,
          reason.slice(0, 500),
          this.adminId,
          this.id,
          this.at,
        ),
      db()
        .prepare(
          `insert into ledger_entries (apartment_id, kind, debtor_id, creditor_id, amount_minor, adjustment_id, created_at)
           values (?, 'adjustment', ?, ?, ?, ?, ?)`,
        )
        .bind(this.apartmentId, debtorId, creditorId, amountMinor, id, this.at),
    );
  }

  done(details: Record<string, unknown>): {
    statements: Statement[];
    events: AuditEvent[];
    result: string;
  } {
    return {
      statements: this.statements,
      events: [
        {
          apartmentId: this.apartmentId,
          actorId: this.adminId,
          entityType: 'deposit',
          entityId: this.depositId,
          action: AUDIT_ACTION[this.kind],
          details: { ...details, action_id: this.id },
        },
      ],
      result: this.kind === 'recorded' ? this.depositId : this.id,
    };
  }
}

function byRequest(apartmentId: string, key: string | null) {
  if (!key) return Promise.resolve(null);
  return db()
    .prepare(
      'select id, deposit_id, kind from deposit_actions where apartment_id = ? and client_request_id = ?',
    )
    .bind(apartmentId, key)
    .first<{ id: string; deposit_id: string; kind: ActionKind }>();
}

/** Runs a deposit change as an admin, once per request key. */
async function onDeposit(
  depositId: string,
  adminId: string,
  clientRequestId: string | null,
  build: (deposit: {
    apartment_id: string;
    title: string;
  }) => Promise<ReturnType<ActionWrite['done']>>,
): Promise<string> {
  const deposit = await db()
    .prepare(
      `select d.apartment_id, d.title from deposits d
       join apartment_members m on m.apartment_id = d.apartment_id and m.user_id = ? and m.left_at is null
       where d.id = ?`,
    )
    .bind(adminId, depositId)
    .first<{ apartment_id: string; title: string }>();
  if (!deposit) throw new AppError('deposit_not_found', 404);
  const admin = await db()
    .prepare(
      `select 1 from apartment_members where apartment_id = ? and user_id = ? and left_at is null and role = 'admin'`,
    )
    .bind(deposit.apartment_id, adminId)
    .first();
  if (!admin) throw new AppError('not_admin', 403);
  const retry = async () => {
    const existing = await byRequest(deposit.apartment_id, clientRequestId);
    return existing ? existing.id : null;
  };
  try {
    return await writeApartment(deposit.apartment_id, async () => {
      const existing = await retry();
      if (existing) return { statements: [], result: existing };
      return build(deposit);
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'already_exists') {
      const existing = await retry();
      if (existing) return existing;
    }
    throw error;
  }
}

export type NewDeposit = {
  title: string;
  amountMinor: number;
  paidOn: string;
  heldBy: string | null;
  payers: Contribution[];
  splitMethod: SplitMethod;
  participants: Participant[];
  clientRequestId: string | null;
};

/** Records a deposit: who paid it and whose share each part is. Admins only. */
export async function recordDeposit(membership: Membership, input: NewDeposit): Promise<string> {
  const { apartmentId, userId: adminId } = membership;
  if (membership.role !== 'admin') throw new AppError('not_admin', 403);
  const title = input.title.trim();
  const heldBy = input.heldBy?.trim() || null;
  const existing = async () =>
    (await byRequest(apartmentId, input.clientRequestId))?.deposit_id ?? null;
  try {
    return await writeApartment(apartmentId, async () => {
      const already = await existing();
      if (already) return { statements: [], result: already };
      if (title.length < 1 || title.length > 100) throw invalid('invalid_title');
      if (heldBy && heldBy.length > 100) throw invalid('invalid_held_by');
      const timezone = await db()
        .prepare('select timezone from apartments where id = ?')
        .bind(apartmentId)
        .first<string>('timezone');
      if (input.paidOn > todayIn(timezone ?? 'UTC')) throw invalid('invalid_paid_on');
      validatePayers(input.payers, input.amountMinor);
      const members = await currentMembers(apartmentId);
      if (input.payers.some((p) => !members.has(p.userId))) throw invalid('payer_not_member');
      if (input.participants.some((p) => !members.has(p.userId)))
        throw invalid('participant_not_member');
      const shares = computeShares(input.amountMinor, input.splitMethod, input.participants).filter(
        (s) => s.amountMinor > 0,
      );
      if (shares.length === 0) throw invalid('no_participants');

      const depositId = newId();
      const action = new ActionWrite(apartmentId, depositId, 'recorded', adminId, {
        clientRequestId: input.clientRequestId,
      });
      action.statements.unshift(
        db()
          .prepare(
            `insert into deposits (id, apartment_id, title, amount_minor, paid_on, held_by, created_by, created_at)
             values (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            depositId,
            apartmentId,
            title,
            input.amountMinor,
            input.paidOn,
            heldBy,
            adminId,
            action.at,
          ),
      );
      for (const share of shares) action.entry(share.userId, 'share', share.amountMinor);
      for (const debt of matchDebts(input.payers, shares))
        action.adjustment(
          debt.debtorId,
          debt.creditorId,
          debt.amountMinor,
          `Deposit share: ${title}`,
        );
      return action.done({ amount_minor: input.amountMinor });
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'already_exists') {
      const already = await existing();
      if (already) return already;
    }
    throw error;
  }
}

/** Someone takes over part of another's share, and owes them for it. */
export function takeOverShare(
  adminId: string,
  depositId: string,
  input: { fromId: string; toId: string; amountMinor: number; clientRequestId: string | null },
) {
  return onDeposit(depositId, adminId, input.clientRequestId, async (deposit) => {
    if (input.fromId === input.toId) throw invalid('invalid_takeover');
    if (!(await currentMembers(deposit.apartment_id)).has(input.toId))
      throw invalid('participant_not_member');
    const held =
      (await sharesNow(depositId)).find((s) => s.userId === input.fromId)?.amountMinor ?? 0;
    if (input.amountMinor <= 0 || input.amountMinor > held) throw invalid('more_than_share');
    const action = new ActionWrite(deposit.apartment_id, depositId, 'taken_over', adminId, input);
    action.entry(input.fromId, 'transfer_out', -input.amountMinor, input.toId);
    action.entry(input.toId, 'transfer_in', input.amountMinor, input.fromId);
    action.adjustment(
      input.toId,
      input.fromId,
      input.amountMinor,
      `Deposit share taken over: ${deposit.title}`,
    );
    return action.done({
      user_id: input.fromId,
      counterparty_id: input.toId,
      amount_minor: input.amountMinor,
    });
  });
}

/** One person's share is paid back, less any deductions (for example when they leave). */
export function refundShare(
  adminId: string,
  depositId: string,
  input: {
    userId: string;
    refundedMinor: number;
    deductions: Deduction[];
    clientRequestId: string | null;
  },
) {
  const deducted = deductionsTotal(input.deductions);
  return onDeposit(depositId, adminId, input.clientRequestId, async (deposit) => {
    const held =
      (await sharesNow(depositId)).find((s) => s.userId === input.userId)?.amountMinor ?? 0;
    if (held <= 0) throw invalid('no_share');
    if (input.refundedMinor < 0 || input.refundedMinor + deducted !== held)
      throw invalid('refund_must_match_share');
    const action = new ActionWrite(deposit.apartment_id, depositId, 'refunded', adminId, input);
    if (input.refundedMinor > 0) action.entry(input.userId, 'refund', -input.refundedMinor);
    for (const d of input.deductions)
      action.entry(input.userId, 'deduction', -d.amountMinor, null, d.reason.trim());
    return action.done({
      user_id: input.userId,
      amount_minor: input.refundedMinor,
      deducted_minor: deducted,
    });
  });
}

/**
 * The landlord returns the deposit to one member, who then owes each other
 * holder their part. Deductions are shared in proportion to the shares.
 */
export function returnDeposit(
  adminId: string,
  depositId: string,
  input: {
    receivedBy: string;
    refundedMinor: number;
    deductions: Deduction[];
    clientRequestId: string | null;
  },
) {
  const deducted = deductionsTotal(input.deductions);
  return onDeposit(depositId, adminId, input.clientRequestId, async (deposit) => {
    const shares = await sharesNow(depositId);
    const held = shares.reduce((sum, s) => sum + s.amountMinor, 0);
    if (held <= 0) throw invalid('no_share');
    const members = await currentMembers(deposit.apartment_id);
    if (shares.some((s) => !members.has(s.userId))) throw invalid('former_member_holds_share');
    if (!members.has(input.receivedBy)) throw invalid('participant_not_member');
    if (input.refundedMinor < 0 || input.refundedMinor + deducted !== held)
      throw invalid('refund_must_match_share');

    const action = new ActionWrite(deposit.apartment_id, depositId, 'returned', adminId, input);
    const remaining = new Map(shares.map((s) => [s.userId, s.amountMinor]));
    for (const d of input.deductions) {
      for (const part of apportion(
        d.amountMinor,
        shares.map((s) => ({ userId: s.userId, weight: s.amountMinor })),
      )) {
        if (part.amountMinor <= 0) continue;
        action.entry(part.userId, 'deduction', -part.amountMinor, null, d.reason.trim());
        remaining.set(part.userId, (remaining.get(part.userId) ?? 0) - part.amountMinor);
      }
    }
    for (const [userId, refund] of remaining) {
      if (refund <= 0) continue;
      action.entry(userId, 'refund', -refund);
      if (userId !== input.receivedBy)
        action.adjustment(input.receivedBy, userId, refund, `Deposit refund: ${deposit.title}`);
    }
    return action.done({
      user_id: input.receivedBy,
      amount_minor: input.refundedMinor,
      deducted_minor: deducted,
    });
  });
}

/** Undoes the latest action on a deposit, reversing its entries and debts. */
export async function undoAction(
  adminId: string,
  actionId: string,
  clientRequestId: string | null,
) {
  const target = await db()
    .prepare('select id, deposit_id, kind from deposit_actions where id = ?')
    .bind(actionId)
    .first<{ id: string; deposit_id: string; kind: ActionKind }>();
  if (!target) throw new AppError('deposit_action_not_found', 404);
  return onDeposit(target.deposit_id, adminId, clientRequestId, async (deposit) => {
    const latest = await db()
      .prepare(
        `select a.id from deposit_actions a
         where a.deposit_id = ? and a.kind <> 'undone'
           and not exists (select 1 from deposit_actions u where u.reverses_action_id = a.id)
         order by a.position desc limit 1`,
      )
      .bind(target.deposit_id)
      .first<string>('id');
    if (target.kind === 'undone' || latest !== target.id) throw invalid('not_latest_action');
    const action = new ActionWrite(deposit.apartment_id, target.deposit_id, 'undone', adminId, {
      clientRequestId,
      reversesActionId: target.id,
    });
    const database = db();
    const [entries, adjustments] = await database.batch([
      database
        .prepare(
          'select user_id, kind, amount_minor, counterparty_id, reason from deposit_entries where action_id = ?',
        )
        .bind(target.id),
      database
        .prepare(
          'select debtor_id, creditor_id, amount_minor, reason from adjustments where deposit_action_id = ?',
        )
        .bind(target.id),
    ]);
    type EntryRow = {
      user_id: string;
      kind: string;
      amount_minor: number;
      counterparty_id: string | null;
      reason: string | null;
    };
    type AdjustmentRow = {
      debtor_id: string;
      creditor_id: string;
      amount_minor: number;
      reason: string;
    };
    for (const e of (entries?.results ?? []) as EntryRow[])
      action.entry(e.user_id, e.kind, -e.amount_minor, e.counterparty_id, e.reason);
    for (const a of (adjustments?.results ?? []) as AdjustmentRow[])
      action.adjustment(a.creditor_id, a.debtor_id, a.amount_minor, `Undone: ${a.reason}`);
    return action.done({ undone: target.kind });
  });
}

export type Deposit = {
  id: string;
  title: string;
  amountMinor: number;
  paidOn: string;
  heldBy: string | null;
  actions: {
    id: string;
    kind: ActionKind;
    position: number;
    reversesActionId: string | null;
    deductions: Deduction[];
    receivedBy: string | null;
    createdBy: string;
    createdAt: string;
  }[];
  entries: {
    actionId: string;
    userId: string;
    kind: string;
    amountMinor: number;
    counterpartyId: string | null;
    reason: string | null;
  }[];
};

/** The apartment's deposits; a former member sees only the ones they hold a share in. */
export async function listDeposits(membership: Membership): Promise<Deposit[]> {
  const database = db();
  const { results } = await database
    .prepare(
      `select d.id, d.title, d.amount_minor as amountMinor, d.paid_on as paidOn, d.held_by as heldBy,
         (select json_group_array(json_object('id', a.id, 'kind', a.kind, 'position', a.position,
             'reversesActionId', a.reverses_action_id, 'deductions', json(a.deductions),
             'receivedBy', a.received_by, 'createdBy', a.created_by, 'createdAt', a.created_at))
          from (select * from deposit_actions where deposit_id = d.id order by position) a) as actions,
         (select json_group_array(json_object('actionId', e.action_id, 'userId', e.user_id, 'kind', e.kind,
             'amountMinor', e.amount_minor, 'counterpartyId', e.counterparty_id, 'reason', e.reason))
          from deposit_entries e where e.deposit_id = d.id) as entries
       from deposits d
       where d.apartment_id = ?1
         and (?2 or exists (select 1 from deposit_entries x where x.deposit_id = d.id and x.user_id = ?3))
       order by d.paid_on desc, d.created_at desc`,
    )
    .bind(membership.apartmentId, membership.leftAt === null ? 1 : 0, membership.userId)
    .all<Omit<Deposit, 'actions' | 'entries'> & { actions: string; entries: string }>();
  return results.map((row) => ({
    ...row,
    actions: (
      JSON.parse(row.actions) as (Omit<Deposit['actions'][number], 'deductions'> & {
        deductions: { amount_minor: number; reason: string }[];
      })[]
    ).map((a) => ({
      ...a,
      deductions: a.deductions.map((d) => ({ amountMinor: d.amount_minor, reason: d.reason })),
    })),
    entries: JSON.parse(row.entries) as Deposit['entries'],
  }));
}
