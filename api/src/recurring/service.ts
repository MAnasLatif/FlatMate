import type { Membership } from '../authz/membership.ts';
import type { AuditEvent } from '../events/record.ts';
import { inClosedPeriod, revisionStatements } from '../expenses/service.ts';
import { db, type Statement } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import {
  addDays,
  addMonths,
  monthStart,
  nowIso,
  settlementDate,
  todayIn,
  windowClosesAt,
} from '../lib/time.ts';
import { writeApartment } from '../lib/write.ts';
import { computeShares, MAX_AMOUNT, type Participant, type SplitMethod } from '../money/split.ts';
import { roomSplit, roomSplitNote } from '../rooms/split.ts';

/**
 * Repeatable expenses (FR-10.5): rent, internet, utilities. A fixed amount is
 * charged on its date; a variable bill waits for an admin to enter the real
 * figure, and is never given an invented amount (SRS section 5). Every charge
 * is unique per template and billing period, so running the job twice
 * charges once.
 */

export type RepeatUnit = 'day' | 'week' | 'month';
export type RecurringSplit = SplitMethod | 'room';
export type RoomPeriod = 'advance' | 'arrears';

const invalid = (code: string) => new AppError(code, 422);
const INTERVALS = new Set(['day:1', 'week:1', 'week:2', 'month:1', 'month:3', 'month:12']);

/** The bill date in the month of `period`; days 29 to 31 fall on the last day of shorter months. */
export const periodBillDate = (period: string, billDay: number) => settlementDate(period, billDay);

export function followingBillDate(
  date: string,
  unit: RepeatUnit,
  every: number,
  billDay: number | null,
): string {
  if (unit === 'month') return periodBillDate(addMonths(date, every), billDay ?? 1);
  return addDays(date, unit === 'week' ? 7 * every : every);
}

const billingPeriodOf = (date: string, unit: RepeatUnit) =>
  unit === 'month' ? monthStart(date) : date;

/** The days a room split covers: the coming period (advance) or the one just ended (arrears). */
export function roomPeriodOf(
  billDate: string,
  unit: RepeatUnit,
  every: number,
  billDay: number | null,
  period: RoomPeriod,
): { from: string; to: string } {
  if (period === 'advance')
    return { from: billDate, to: addDays(followingBillDate(billDate, unit, every, billDay), -1) };
  const from =
    unit === 'month'
      ? periodBillDate(addMonths(billDate, -every), billDay ?? 1)
      : addDays(billDate, -(unit === 'week' ? 7 * every : every));
  return { from, to: addDays(billDate, -1) };
}

type TemplateRow = {
  id: string;
  apartment_id: string;
  title: string;
  kind: 'fixed' | 'variable';
  amount_minor: number | null;
  repeat_unit: RepeatUnit;
  repeat_every: number;
  bill_day: number | null;
  due_after_days: number | null;
  collector_id: string | null;
  split_method: RecurringSplit;
  room_period: RoomPeriod | null;
  participants: string;
  next_bill_date: string;
  paused_at: string | null;
  archived_at: string | null;
  created_by: string;
};

export type TemplateInput = {
  title: string;
  kind: 'fixed' | 'variable';
  amountMinor: number | null;
  repeatUnit: RepeatUnit;
  repeatEvery: number;
  billDay: number | null;
  dueAfterDays: number | null;
  splitMethod: RecurringSplit;
  participants: Participant[];
  collectorId: string | null;
  roomPeriod: RoomPeriod | null;
};

async function currentMembers(apartmentId: string) {
  const { results } = await db()
    .prepare('select user_id from apartment_members where apartment_id = ? and left_at is null')
    .bind(apartmentId)
    .all<{ user_id: string }>();
  return new Set(results.map((r) => r.user_id));
}

async function validateTemplate(apartmentId: string, input: TemplateInput) {
  const title = input.title.trim();
  if (title.length < 1 || title.length > 100) throw invalid('invalid_title');
  if (
    input.kind === 'fixed' &&
    (input.amountMinor === null || input.amountMinor <= 0 || input.amountMinor > MAX_AMOUNT)
  )
    throw invalid('invalid_total');
  if (input.kind === 'variable' && input.amountMinor !== null)
    throw invalid('variable_amount_not_allowed');
  if (!INTERVALS.has(`${input.repeatUnit}:${input.repeatEvery}`)) throw invalid('invalid_interval');
  if (
    input.repeatUnit === 'month' &&
    (input.billDay === null || input.billDay < 1 || input.billDay > 31)
  )
    throw invalid('invalid_bill_day');
  if (input.repeatUnit !== 'month' && input.billDay !== null)
    throw invalid('bill_day_for_monthly_only');
  if (input.dueAfterDays !== null && (input.dueAfterDays < 0 || input.dueAfterDays > 90))
    throw invalid('invalid_due_after_days');
  if (input.kind === 'variable' && input.splitMethod === 'fixed')
    throw invalid('fixed_split_needs_fixed_amount');
  if (input.splitMethod === 'room') {
    const rooms = await db()
      .prepare('select 1 from rooms where apartment_id = ? and archived_at is null limit 1')
      .bind(apartmentId)
      .first();
    if (!rooms) throw invalid('no_rooms');
    if (input.roomPeriod === null) throw invalid('invalid_room_period');
  } else {
    if (input.roomPeriod !== null) throw invalid('room_period_without_room_split');
    computeShares(input.amountMinor ?? 10_000, input.splitMethod, input.participants);
    const members = await currentMembers(apartmentId);
    if (input.participants.some((p) => !members.has(p.userId)))
      throw invalid('participant_not_member');
  }
  if (input.collectorId && !(await currentMembers(apartmentId)).has(input.collectorId))
    throw invalid('collector_not_member');
  return title;
}

const toRpcParticipants = (participants: Participant[]) =>
  JSON.stringify(
    participants.map((p) => ({
      user_id: p.userId,
      ...(p.basisPoints !== undefined ? { basis_points: p.basisPoints } : {}),
      ...(p.amountMinor !== undefined ? { amount_minor: p.amountMinor } : {}),
    })),
  );

const fromStored = (value: string): Participant[] =>
  (JSON.parse(value) as { user_id: string; basis_points?: number; amount_minor?: number }[]).map(
    (p) => ({
      userId: p.user_id,
      ...(p.basis_points !== undefined ? { basisPoints: p.basis_points } : {}),
      ...(p.amount_minor !== undefined ? { amountMinor: p.amount_minor } : {}),
    }),
  );

async function apartmentToday(apartmentId: string) {
  const zone = await db()
    .prepare('select timezone from apartments where id = ?')
    .bind(apartmentId)
    .first<string>('timezone');
  return todayIn(zone ?? 'UTC');
}

export async function createTemplate(
  membership: Membership,
  input: TemplateInput & { firstDate: string | null; clientRequestId: string | null },
): Promise<string> {
  if (membership.role !== 'admin') throw new AppError('not_admin', 403);
  const { apartmentId, userId } = membership;
  return writeApartment(apartmentId, async () => {
    if (input.clientRequestId) {
      const existing = await db()
        .prepare(
          'select id from recurring_templates where apartment_id = ? and client_request_id = ?',
        )
        .bind(apartmentId, input.clientRequestId)
        .first<string>('id');
      if (existing) return { statements: [], result: existing };
    }
    const participants = input.splitMethod === 'room' ? [] : input.participants;
    const title = await validateTemplate(apartmentId, { ...input, participants });
    const today = await apartmentToday(apartmentId);
    const thisMonth = monthStart(today);
    let first = input.firstDate;
    if (input.repeatUnit === 'month') {
      const day = input.billDay ?? 1;
      if (first === null) {
        first = periodBillDate(thisMonth, day);
        if (first < today) first = followingBillDate(first, 'month', 1, day);
      } else if (
        first !== periodBillDate(first, day) ||
        first < thisMonth ||
        first >= addMonths(thisMonth, 13)
      )
        throw invalid('invalid_first_date');
    } else {
      first = first ?? today;
      if (first < today || first > addMonths(today, 12)) throw invalid('invalid_first_date');
    }
    const id = newId();
    const now = nowIso();
    return {
      statements: [
        db()
          .prepare(
            `insert into recurring_templates (id, apartment_id, title, kind, amount_minor, repeat_unit, repeat_every,
               bill_day, due_after_days, collector_id, split_method, participants, room_period, next_bill_date,
               created_by, client_request_id, created_at, updated_at)
             values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            apartmentId,
            title,
            input.kind,
            input.amountMinor,
            input.repeatUnit,
            input.repeatEvery,
            input.billDay,
            input.dueAfterDays,
            input.collectorId,
            input.splitMethod,
            toRpcParticipants(participants),
            input.roomPeriod,
            first,
            userId,
            input.clientRequestId,
            now,
            now,
          ),
      ],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'recurring_template',
          entityId: id,
          action: 'created',
          details: { kind: input.kind, first_date: first },
        },
      ],
      result: id,
    };
  });
}

async function adminTemplate(membership: Membership, templateId: string): Promise<TemplateRow> {
  if (membership.role !== 'admin') throw new AppError('not_admin', 403);
  const template = await db()
    .prepare('select * from recurring_templates where id = ? and apartment_id = ?')
    .bind(templateId, membership.apartmentId)
    .first<TemplateRow>();
  if (!template) throw new AppError('recurring_template_not_found', 404);
  return template;
}

/** Changes a template from its next bill on; bills already charged stay as they were. */
export function updateTemplate(
  membership: Membership,
  templateId: string,
  input: Omit<TemplateInput, 'kind'>,
) {
  return writeApartment(membership.apartmentId, async () => {
    const template = await adminTemplate(membership, templateId);
    if (template.archived_at) throw new AppError('recurring_template_archived', 409);
    const participants = input.splitMethod === 'room' ? [] : input.participants;
    const title = await validateTemplate(membership.apartmentId, {
      ...input,
      kind: template.kind,
      participants,
    });
    let next = template.next_bill_date;
    if (input.repeatUnit === 'month') {
      next = periodBillDate(next, input.billDay ?? 1);
      if (!template.paused_at) {
        const today = await apartmentToday(membership.apartmentId);
        while (next < today) next = followingBillDate(next, 'month', 1, input.billDay);
      }
    }
    return {
      statements: [
        db()
          .prepare(
            `update recurring_templates set title = ?, amount_minor = ?, repeat_unit = ?, repeat_every = ?, bill_day = ?,
               next_bill_date = ?, due_after_days = ?, split_method = ?, participants = ?, room_period = ?,
               collector_id = ?, updated_at = ? where id = ?`,
          )
          .bind(
            title,
            input.amountMinor,
            input.repeatUnit,
            input.repeatEvery,
            input.billDay,
            next,
            input.dueAfterDays,
            input.splitMethod,
            toRpcParticipants(participants),
            input.roomPeriod,
            input.collectorId,
            nowIso(),
            templateId,
          ),
      ],
      events: [
        {
          apartmentId: membership.apartmentId,
          actorId: membership.userId,
          entityType: 'recurring_template',
          entityId: templateId,
          action: 'edited',
          details: { from_date: next },
        },
      ],
      result: undefined,
    };
  });
}

/** Pausing skips nothing; resuming moves on to the next date not already past. */
export function setPaused(membership: Membership, templateId: string, paused: boolean) {
  return writeApartment(membership.apartmentId, async () => {
    const template = await adminTemplate(membership, templateId);
    if (template.archived_at) throw new AppError('recurring_template_archived', 409);
    if ((template.paused_at !== null) === paused) return { statements: [], result: undefined };
    let resume = template.next_bill_date;
    if (!paused) {
      const today = await apartmentToday(membership.apartmentId);
      while (resume < today)
        resume = followingBillDate(
          resume,
          template.repeat_unit,
          template.repeat_every,
          template.bill_day,
        );
    }
    return {
      statements: [
        db()
          .prepare(
            'update recurring_templates set paused_at = ?, next_bill_date = ?, updated_at = ? where id = ?',
          )
          .bind(paused ? nowIso() : null, resume, nowIso(), templateId),
      ],
      events: [
        {
          apartmentId: membership.apartmentId,
          actorId: membership.userId,
          entityType: 'recurring_template',
          entityId: templateId,
          action: paused ? 'paused' : 'resumed',
        },
      ],
      result: undefined,
    };
  });
}

export function archiveTemplate(membership: Membership, templateId: string) {
  return writeApartment(membership.apartmentId, async () => {
    const template = await adminTemplate(membership, templateId);
    if (template.archived_at) return { statements: [], result: undefined };
    return {
      statements: [
        db()
          .prepare('update recurring_templates set archived_at = ? where id = ?')
          .bind(nowIso(), templateId),
      ],
      events: [
        {
          apartmentId: membership.apartmentId,
          actorId: membership.userId,
          entityType: 'recurring_template',
          entityId: templateId,
          action: 'archived',
        },
      ],
      result: undefined,
    };
  });
}

type InstanceRow = {
  id: string;
  template_id: string;
  apartment_id: string;
  bill_date: string;
  state: 'waiting' | 'posted' | 'skipped';
  expense_id: string | null;
};

/** The room shares for a bill of this template on `billDate`, or null when they cannot be worked out. */
async function roomShares(template: TemplateRow, billDate: string, amountMinor: number) {
  const { from, to } = roomPeriodOf(
    billDate,
    template.repeat_unit,
    template.repeat_every,
    template.bill_day,
    template.room_period ?? (template.kind === 'fixed' ? 'advance' : 'arrears'),
  );
  const shares = await roomSplit(template.apartment_id, amountMinor, from, to);
  return {
    participants: shares
      .filter((s) => s.included && s.amountMinor > 0)
      .map((s) => ({ userId: s.userId, amountMinor: s.amountMinor })),
    leftOut: shares.some((s) => !s.included),
    note: roomSplitNote(from, to),
  };
}

/** The unpaid expense a bill becomes, and the activity that announces it. */
async function chargeWrite(
  template: TemplateRow,
  instance: Pick<InstanceRow, 'id' | 'bill_date'>,
  charge: {
    amountMinor: number;
    splitMethod: SplitMethod;
    participants: Participant[];
    dueDate: string | null;
    collectorId: string | null;
    note: string | null;
  },
  actorId: string | null,
): Promise<{ expenseId: string; statements: Statement[]; events: AuditEvent[] }> {
  const apartment = await db()
    .prepare('select currency, timezone, approval_days from apartments where id = ?')
    .bind(template.apartment_id)
    .first<{ currency: string; timezone: string; approval_days: number }>();
  if (!apartment) throw new AppError('apartment_not_found', 404);
  // A bill dated in a closed period is charged today instead.
  const chargeDate = (await inClosedPeriod(template.apartment_id, instance.bill_date))
    ? todayIn(apartment.timezone)
    : instance.bill_date;
  const points = new Map(charge.participants.map((p) => [p.userId, p.basisPoints ?? null]));
  const shares = computeShares(charge.amountMinor, charge.splitMethod, charge.participants).map(
    (s) => ({
      ...s,
      basisPoints: charge.splitMethod === 'percentage' ? (points.get(s.userId) ?? null) : null,
    }),
  );
  const expenseId = newId();
  const now = new Date();
  const at = nowIso(now);
  const database = db();
  const events: AuditEvent[] = [
    {
      apartmentId: template.apartment_id,
      actorId,
      entityType: 'expense',
      entityId: expenseId,
      action: 'created',
      details: {
        amount_minor: charge.amountMinor,
        paid: false,
        revision: 1,
        recurring_instance_id: instance.id,
      },
    },
  ];
  if (charge.collectorId)
    events.push({
      apartmentId: template.apartment_id,
      actorId,
      entityType: 'expense',
      entityId: expenseId,
      action: 'collector_set',
      details: { collector_id: charge.collectorId },
    });
  events.push({
    apartmentId: template.apartment_id,
    actorId,
    entityType: 'recurring_bill',
    entityId: instance.id,
    action: 'posted',
    details: { expense_id: expenseId },
  });
  return {
    expenseId,
    statements: [
      database
        .prepare(
          `insert into expenses (id, apartment_id, title, description, amount_minor, currency, expense_date, due_date,
             paid_status, finalize_after, created_by, collector_id, created_at, updated_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, 'unpaid', ?, ?, ?, ?, ?)`,
        )
        .bind(
          expenseId,
          template.apartment_id,
          template.title,
          charge.note,
          charge.amountMinor,
          apartment.currency,
          chargeDate,
          charge.dueDate && charge.dueDate < chargeDate ? chargeDate : charge.dueDate,
          windowClosesAt(now, apartment.approval_days, apartment.timezone),
          template.created_by,
          charge.collectorId,
          at,
          at,
        ),
      ...revisionStatements(expenseId, 1, {
        amountMinor: charge.amountMinor,
        splitMethod: charge.splitMethod,
        shares,
        payers: [],
        createdBy: actorId ?? template.created_by,
        reason: null,
        at,
      }),
      database
        .prepare(
          `update recurring_instances set state = 'posted', reason = null, expense_id = ?, decided_by = ?, decided_at = ?
           where id = ?`,
        )
        .bind(expenseId, actorId, at, instance.id),
    ],
    events,
  };
}

/**
 * Charges a template's next bill if it is due: a fixed bill whose split still
 * holds becomes an expense; anything else waits for an admin.
 */
export async function chargeNextPeriod(templateId: string): Promise<boolean> {
  const first = await db()
    .prepare('select apartment_id from recurring_templates where id = ?')
    .bind(templateId)
    .first<string>('apartment_id');
  if (!first) return false;
  return writeApartment(first, async () => {
    const template = await db()
      .prepare('select * from recurring_templates where id = ?')
      .bind(templateId)
      .first<TemplateRow>();
    if (!template || template.paused_at || template.archived_at)
      return { statements: [], result: false };
    const today = await apartmentToday(template.apartment_id);
    const billDate = template.next_bill_date;
    if (billDate > today) return { statements: [], result: false };
    const database = db();
    const advance = database
      .prepare('update recurring_templates set next_bill_date = ? where id = ?')
      .bind(
        followingBillDate(billDate, template.repeat_unit, template.repeat_every, template.bill_day),
        template.id,
      );
    const period = billingPeriodOf(billDate, template.repeat_unit);
    const exists = await database
      .prepare('select 1 from recurring_instances where template_id = ? and billing_period = ?')
      .bind(template.id, period)
      .first();
    if (exists) return { statements: [advance], result: false };

    const instanceId = newId();
    const insert = database
      .prepare(
        `insert into recurring_instances (id, template_id, apartment_id, billing_period, bill_date, state, reason, created_at)
         values (?, ?, ?, ?, ?, 'waiting', ?, ?)`,
      )
      .bind(
        instanceId,
        template.id,
        template.apartment_id,
        period,
        billDate,
        template.kind === 'fixed' ? 'split_needs_review' : 'amount_needed',
        nowIso(),
      );

    const members = await currentMembers(template.apartment_id);
    let method: SplitMethod = template.split_method === 'room' ? 'fixed' : template.split_method;
    let participants = fromStored(template.participants);
    let note: string | null = null;
    let holds = participants.every((p) => members.has(p.userId));
    if (template.kind === 'fixed' && template.split_method === 'room') {
      try {
        const room = await roomShares(template, billDate, template.amount_minor ?? 0);
        participants = room.participants;
        note = room.note;
        method = 'fixed';
        holds = participants.length > 0 && !room.leftOut;
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        holds = false;
      }
    }
    if (template.kind === 'fixed' && holds && template.amount_minor !== null) {
      const charge = await chargeWrite(
        template,
        { id: instanceId, bill_date: billDate },
        {
          amountMinor: template.amount_minor,
          splitMethod: method,
          participants,
          dueDate:
            template.due_after_days === null ? null : addDays(billDate, template.due_after_days),
          collectorId:
            template.collector_id && members.has(template.collector_id)
              ? template.collector_id
              : null,
          note,
        },
        null,
      );
      return {
        statements: [insert, advance, ...charge.statements],
        events: charge.events,
        result: true,
      };
    }
    return {
      statements: [insert, advance],
      events: [
        {
          apartmentId: template.apartment_id,
          actorId: null,
          entityType: 'recurring_bill',
          entityId: instanceId,
          action: template.kind === 'fixed' ? 'needs_review' : 'amount_needed',
          details: { template_id: template.id },
        },
      ],
      result: true,
    };
  });
}

/** Templates whose next bill is due today or earlier in their apartment's time zone. */
export async function dueTemplates(limit = 200): Promise<string[]> {
  const { results } = await db()
    .prepare(
      `select t.id, t.next_bill_date, a.timezone from recurring_templates t join apartments a on a.id = t.apartment_id
       where t.paused_at is null and t.archived_at is null and t.next_bill_date <= ?
       order by t.next_bill_date limit ?`,
    )
    .bind(addDays(todayIn('UTC'), 1), limit)
    .all<{ id: string; next_bill_date: string; timezone: string }>();
  return results.filter((t) => t.next_bill_date <= todayIn(t.timezone)).map((t) => t.id);
}

async function waitingInstance(membership: Membership, instanceId: string) {
  if (membership.role !== 'admin') throw new AppError('not_admin', 403);
  const instance = await db()
    .prepare('select * from recurring_instances where id = ? and apartment_id = ?')
    .bind(instanceId, membership.apartmentId)
    .first<InstanceRow>();
  if (!instance) throw new AppError('recurring_bill_not_found', 404);
  return instance;
}

/** An admin enters a waiting bill's real amount and split. */
export function postBill(
  membership: Membership,
  instanceId: string,
  input: {
    amountMinor: number;
    splitMethod: RecurringSplit;
    participants: Participant[];
    dueDate: string | null;
    collectorId: string | null;
  },
): Promise<string> {
  return writeApartment(membership.apartmentId, async () => {
    const instance = await waitingInstance(membership, instanceId);
    if (instance.state === 'posted' && instance.expense_id)
      return { statements: [], result: instance.expense_id };
    if (instance.state !== 'waiting') throw new AppError('recurring_bill_not_waiting', 409);
    const template = await db()
      .prepare('select * from recurring_templates where id = ?')
      .bind(instance.template_id)
      .first<TemplateRow>();
    if (!template) throw new AppError('recurring_template_not_found', 404);
    let method: SplitMethod = input.splitMethod === 'room' ? 'fixed' : input.splitMethod;
    let participants = input.participants;
    let note: string | null = null;
    if (input.splitMethod === 'room') {
      const room = await roomShares(template, instance.bill_date, input.amountMinor);
      participants = room.participants;
      note = room.note;
      method = 'fixed';
    }
    computeShares(input.amountMinor, method, participants);
    const members = await currentMembers(membership.apartmentId);
    if (participants.some((p) => !members.has(p.userId))) throw invalid('participant_not_member');
    if (input.collectorId && !members.has(input.collectorId)) throw invalid('collector_not_member');
    if (input.dueDate && input.dueDate < instance.bill_date)
      throw invalid('due_date_before_expense_date');
    const charge = await chargeWrite(
      template,
      instance,
      {
        amountMinor: input.amountMinor,
        splitMethod: method,
        participants,
        dueDate: input.dueDate,
        collectorId: input.collectorId,
        note,
      },
      membership.userId,
    );
    return { statements: charge.statements, events: charge.events, result: charge.expenseId };
  });
}

export function skipBill(membership: Membership, instanceId: string): Promise<void> {
  return writeApartment(membership.apartmentId, async () => {
    const instance = await waitingInstance(membership, instanceId);
    if (instance.state === 'skipped') return { statements: [], result: undefined };
    if (instance.state !== 'waiting') throw new AppError('recurring_bill_not_waiting', 409);
    return {
      statements: [
        db()
          .prepare(
            `update recurring_instances set state = 'skipped', reason = null, decided_by = ?, decided_at = ? where id = ?`,
          )
          .bind(membership.userId, nowIso(), instanceId),
      ],
      events: [
        {
          apartmentId: membership.apartmentId,
          actorId: membership.userId,
          entityType: 'recurring_bill',
          entityId: instanceId,
          action: 'skipped',
        },
      ],
      result: undefined,
    };
  });
}

export type RecurringTemplate = {
  id: string;
  title: string;
  kind: 'fixed' | 'variable';
  amountMinor: number | null;
  repeatUnit: RepeatUnit;
  repeatEvery: number;
  billDay: number | null;
  dueAfterDays: number | null;
  collectorId: string | null;
  splitMethod: RecurringSplit;
  participants: Participant[];
  roomPeriod: RoomPeriod | null;
  nextBillDate: string;
  isPaused: boolean;
};

const toTemplate = (row: TemplateRow): RecurringTemplate => ({
  id: row.id,
  title: row.title,
  kind: row.kind,
  amountMinor: row.amount_minor,
  repeatUnit: row.repeat_unit,
  repeatEvery: row.repeat_every,
  billDay: row.bill_day,
  dueAfterDays: row.due_after_days,
  collectorId: row.collector_id,
  splitMethod: row.split_method,
  participants: fromStored(row.participants),
  roomPeriod: row.room_period,
  nextBillDate: row.next_bill_date,
  isPaused: row.paused_at !== null,
});

/** Templates in use and bills waiting for an admin. */
export async function listRecurring(apartmentId: string) {
  const database = db();
  const [templates, waiting] = await database.batch([
    database
      .prepare(
        'select * from recurring_templates where apartment_id = ? and archived_at is null order by created_at',
      )
      .bind(apartmentId),
    database
      .prepare(
        `select i.id as instance_id, i.bill_date, i.reason, t.* from recurring_instances i
         join recurring_templates t on t.id = i.template_id
         where i.apartment_id = ? and i.state = 'waiting' order by i.bill_date`,
      )
      .bind(apartmentId),
  ]);
  return {
    templates: ((templates?.results ?? []) as TemplateRow[]).map(toTemplate),
    waiting: (
      (waiting?.results ?? []) as (TemplateRow & {
        instance_id: string;
        bill_date: string;
        reason: string;
      })[]
    ).map((row) => ({
      id: row.instance_id,
      billDate: row.bill_date,
      reason:
        row.reason === 'split_needs_review'
          ? ('split_needs_review' as const)
          : ('amount_needed' as const),
      template: toTemplate(row),
    })),
  };
}
