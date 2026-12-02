import type { AuditEvent } from '../events/record.ts';
import { pairPayable, payableByPair } from '../ledger/balances.ts';
import { db, type Statement } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { nowIso } from '../lib/time.ts';
import { writeApartment } from '../lib/write.ts';
import { MAX_AMOUNT } from '../money/split.ts';

/**
 * Debt simplification (SRS 5.3, FR-07.7): when A owes B and B owes C, all
 * three can agree that A pays C directly. Applying it writes two transfers
 * and one adjustment, so everyone's net with the group stays the same.
 * Nobody's creditor changes without their agreement.
 */

const LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const invalid = (code: string) => new AppError(code, 422);

export type DebtTransferStep = {
  debtorId: string;
  middleId: string;
  creditorId: string;
  amountMinor: number;
};

type TransferRow = {
  id: string;
  apartment_id: string;
  debtor_id: string;
  middle_id: string;
  creditor_id: string;
  amount_minor: number;
  state: 'proposed' | 'applied' | 'declined' | 'lapsed';
  proposed_by: string;
  expires_at: string;
  created_at: string;
};

const people = (t: Pick<TransferRow, 'debtor_id' | 'middle_id' | 'creditor_id'>) => [
  t.debtor_id,
  t.middle_id,
  t.creditor_id,
];

const announce = (t: TransferRow, action: string, actorId: string | null): AuditEvent => ({
  apartmentId: t.apartment_id,
  actorId,
  entityType: 'debt_transfer',
  entityId: t.id,
  action,
  details: {
    amount_minor: t.amount_minor,
    debtor_id: t.debtor_id,
    middle_id: t.middle_id,
    creditor_id: t.creditor_id,
  },
});

const close = (transferId: string, state: string, at: string) =>
  db()
    .prepare('update debt_transfers set state = ?, closed_at = ? where id = ?')
    .bind(state, at, transferId);

async function allCurrentMembers(apartmentId: string, userIds: string[]) {
  const count = await db()
    .prepare(
      `select count(distinct user_id) as n from apartment_members
       where apartment_id = ? and left_at is null and user_id in (select value from json_each(?))`,
    )
    .bind(apartmentId, JSON.stringify(userIds))
    .first<number>('n');
  return count === userIds.length;
}

/** Chains the caller is part of where one payment could replace two (largest first). */
export async function suggestions(apartmentId: string, me: string): Promise<DebtTransferStep[]> {
  const { results: members } = await db()
    .prepare('select user_id from apartment_members where apartment_id = ? and left_at is null')
    .bind(apartmentId)
    .all<{ user_id: string }>();
  const current = new Set(members.map((m) => m.user_id));
  const owing = new Map(
    (await payableByPair(apartmentId))
      .filter((p) => current.has(p.debtorId) && current.has(p.creditorId))
      .map((p) => [`${p.debtorId}|${p.creditorId}`, p.amountMinor]),
  );
  const { results: open } = await db()
    .prepare(
      `select debtor_id, middle_id, creditor_id from debt_transfers
       where apartment_id = ? and state = 'proposed' and expires_at > ?`,
    )
    .bind(apartmentId, nowIso())
    .all<{ debtor_id: string; middle_id: string; creditor_id: string }>();
  const proposed = new Set(open.map((t) => `${t.debtor_id}|${t.middle_id}|${t.creditor_id}`));

  const found: DebtTransferStep[] = [];
  for (const [ab, first] of owing) {
    const [a, b] = ab.split('|') as [string, string];
    for (const [bc, second] of owing) {
      const [b2, c] = bc.split('|') as [string, string];
      if (b2 !== b || c === a || ![a, b, c].includes(me)) continue;
      // Worth suggesting when it clears a whole debt, or A already owes C.
      if (first !== second && !owing.has(`${a}|${c}`)) continue;
      if (proposed.has(`${a}|${b}|${c}`)) continue;
      found.push({ debtorId: a, middleId: b, creditorId: c, amountMinor: Math.min(first, second) });
    }
  }
  const key = (s: DebtTransferStep) => `${s.debtorId}|${s.middleId}|${s.creditorId}`;
  return found
    .sort((x, y) => y.amountMinor - x.amountMinor || (key(x) < key(y) ? -1 : 1))
    .slice(0, 20);
}

export async function proposeTransfer(
  apartmentId: string,
  me: string,
  step: DebtTransferStep,
  clientRequestId: string | null,
): Promise<string> {
  const existing = () =>
    clientRequestId
      ? db()
          .prepare('select id from debt_transfers where apartment_id = ? and client_request_id = ?')
          .bind(apartmentId, clientRequestId)
          .first<string>('id')
      : Promise.resolve(null);
  try {
    return await writeApartment(apartmentId, async () => {
      const already = await existing();
      if (already) return { statements: [], result: already };
      const trio = [step.debtorId, step.middleId, step.creditorId];
      if (new Set(trio).size !== 3) throw invalid('transfer_needs_three_people');
      if (!trio.includes(me)) throw new AppError('not_in_transfer', 403);
      if (!(await allCurrentMembers(apartmentId, trio))) throw invalid('transfer_member_left');
      if (step.amountMinor <= 0 || step.amountMinor > MAX_AMOUNT) throw invalid('invalid_amount');
      if (
        step.amountMinor > (await pairPayable(apartmentId, step.debtorId, step.middleId)) ||
        step.amountMinor > (await pairPayable(apartmentId, step.middleId, step.creditorId))
      )
        throw invalid('transfer_exceeds_debt');
      const now = new Date();
      const at = nowIso(now);
      const database = db();
      const stale = await database
        .prepare(
          `select * from debt_transfers where apartment_id = ? and state = 'proposed'
             and debtor_id = ? and middle_id = ? and creditor_id = ?`,
        )
        .bind(apartmentId, step.debtorId, step.middleId, step.creditorId)
        .first<TransferRow>();
      if (stale && stale.expires_at > at) throw invalid('transfer_already_proposed');
      const transfer: TransferRow = {
        id: newId(),
        apartment_id: apartmentId,
        debtor_id: step.debtorId,
        middle_id: step.middleId,
        creditor_id: step.creditorId,
        amount_minor: step.amountMinor,
        state: 'proposed',
        proposed_by: me,
        expires_at: new Date(now.getTime() + LIFETIME_MS).toISOString(),
        created_at: at,
      };
      return {
        statements: [
          ...(stale ? [close(stale.id, 'lapsed', at)] : []),
          database
            .prepare(
              `insert into debt_transfers (id, apartment_id, debtor_id, middle_id, creditor_id, amount_minor,
                 proposed_by, expires_at, client_request_id, created_at)
               values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              transfer.id,
              apartmentId,
              step.debtorId,
              step.middleId,
              step.creditorId,
              step.amountMinor,
              me,
              transfer.expires_at,
              clientRequestId,
              at,
            ),
          database
            .prepare(
              `insert into debt_transfer_answers (transfer_id, user_id, accepted, answered_at)
               values (?, ?, 1, ?)`,
            )
            .bind(transfer.id, me, at),
        ],
        events: [announce(transfer, 'proposed', me)],
        result: transfer.id,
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

/**
 * One of the three answers. The last acceptance applies it, unless the debts
 * have changed so it no longer fits; then it lapses.
 */
export async function answerTransfer(
  me: string,
  transferId: string,
  accept: boolean,
): Promise<TransferRow['state']> {
  const find = () =>
    db().prepare('select * from debt_transfers where id = ?').bind(transferId).first<TransferRow>();
  const first = await find();
  if (!first || !people(first).includes(me)) throw new AppError('transfer_not_found', 404);
  return writeApartment(first.apartment_id, async () => {
    const t = await find();
    if (!t) throw new AppError('transfer_not_found', 404);
    if (t.state !== 'proposed') return { statements: [], result: t.state };
    const at = nowIso();
    if (t.expires_at <= at)
      return {
        statements: [close(t.id, 'lapsed', at)],
        events: [announce(t, 'lapsed', null)],
        result: 'lapsed' as const,
      };
    const database = db();
    const answer = database
      .prepare(
        `insert into debt_transfer_answers (transfer_id, user_id, accepted, answered_at) values (?, ?, ?, ?)
         on conflict (transfer_id, user_id) do update set accepted = excluded.accepted, answered_at = excluded.answered_at`,
      )
      .bind(t.id, me, accept ? 1 : 0, at);
    if (!accept)
      return {
        statements: [answer, close(t.id, 'declined', at)],
        events: [announce(t, 'declined', me)],
        result: 'declined' as const,
      };
    const accepted = await database
      .prepare(
        `select count(*) as n from debt_transfer_answers
         where transfer_id = ? and accepted = 1 and user_id <> ?`,
      )
      .bind(t.id, me)
      .first<number>('n');
    if ((accepted ?? 0) + 1 < 3)
      return {
        statements: [answer],
        events: [{ ...announce(t, 'accepted', me) }],
        result: 'proposed' as const,
      };

    const fits =
      (await allCurrentMembers(t.apartment_id, people(t))) &&
      t.amount_minor <= (await pairPayable(t.apartment_id, t.debtor_id, t.middle_id)) &&
      t.amount_minor <= (await pairPayable(t.apartment_id, t.middle_id, t.creditor_id));
    if (!fits)
      return {
        statements: [answer, close(t.id, 'lapsed', at)],
        events: [announce(t, 'lapsed', me)],
        result: 'lapsed' as const,
      };

    const adjustmentId = newId();
    const entry = (kind: 'transfer' | 'adjustment', debtor: string, creditor: string): Statement =>
      database
        .prepare(
          `insert into ledger_entries (apartment_id, kind, debtor_id, creditor_id, amount_minor,
             debt_transfer_id, adjustment_id, created_at)
           values (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          t.apartment_id,
          kind,
          debtor,
          creditor,
          t.amount_minor,
          kind === 'transfer' ? t.id : null,
          kind === 'adjustment' ? adjustmentId : null,
          at,
        );
    return {
      statements: [
        answer,
        database
          .prepare(
            `insert into adjustments (id, apartment_id, debtor_id, creditor_id, amount_minor, reason,
               created_by, debt_transfer_id, created_at)
             values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            adjustmentId,
            t.apartment_id,
            t.debtor_id,
            t.creditor_id,
            t.amount_minor,
            'Debts simplified: paid directly instead of through a flatmate.',
            t.proposed_by,
            t.id,
            at,
          ),
        entry('transfer', t.debtor_id, t.middle_id),
        entry('transfer', t.middle_id, t.creditor_id),
        entry('adjustment', t.debtor_id, t.creditor_id),
        close(t.id, 'applied', at),
      ],
      events: [announce(t, 'applied', me)],
      result: 'applied' as const,
    };
  });
}

export type DebtTransfer = DebtTransferStep & {
  id: string;
  state: TransferRow['state'];
  proposedBy: string;
  expiresAt: string;
  createdAt: string;
  answers: { userId: string; accepted: boolean }[];
};

/** The latest simplifications the caller is part of, or all of them for an admin. */
export async function listTransfers(
  apartmentId: string,
  me: string,
  isAdmin: boolean,
): Promise<DebtTransfer[]> {
  const database = db();
  const { results } = await database
    .prepare(
      `select t.*, (select json_group_array(json_object('userId', a.user_id, 'accepted', a.accepted = 1))
                    from debt_transfer_answers a where a.transfer_id = t.id) as answers
       from debt_transfers t
       where t.apartment_id = ?1 and (?2 or ?3 in (t.debtor_id, t.middle_id, t.creditor_id))
       order by t.created_at desc limit 30`,
    )
    .bind(apartmentId, isAdmin ? 1 : 0, me)
    .all<TransferRow & { answers: string }>();
  return results.map((t) => ({
    id: t.id,
    debtorId: t.debtor_id,
    middleId: t.middle_id,
    creditorId: t.creditor_id,
    amountMinor: t.amount_minor,
    state: t.state,
    proposedBy: t.proposed_by,
    expiresAt: t.expires_at,
    createdAt: t.created_at,
    answers: (JSON.parse(t.answers) as { userId: string; accepted: number | boolean }[]).map(
      (a) => ({ userId: a.userId, accepted: Boolean(a.accepted) }),
    ),
  }));
}
