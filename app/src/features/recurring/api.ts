import type { SplitMethod, SplitParticipant } from '@/features/expenses/split';
import { api } from '@/lib/api';

import type { ValidBill, ValidRecurring } from './draft';
import { type Repeat, repeatOf, REPEATS } from './schedule';

export type RecurringKind = 'fixed' | 'variable';
/**
 * How a repeatable expense is shared: as an expense is, or by room each time
 * it is charged (FR-10.6), which the server works out for the charge's days.
 */
export type RecurringSplitMethod = SplitMethod | 'room';
/**
 * Which days a charge split by room covers: from its bill date to the day
 * before the next (advance, like rent), or from the previous bill date to the
 * day before this one (arrears, like electricity).
 */
export type RoomPeriod = 'advance' | 'arrears';
export type { Repeat } from './schedule';

/** A repeatable expense as admins manage it (SRS FR-04). Only admins can read these. */
export type RecurringTemplate = {
  id: string;
  title: string;
  kind: RecurringKind;
  /** Fixed templates only. */
  amountMinor: number | null;
  repeat: Repeat;
  /**
   * Monthly repeats only: 1 to 31, where 29 to 31 fall on the last day of
   * shorter months. Daily and weekly ones repeat from their first date.
   */
  billDay: number | null;
  /** The charge is due this many days after the bill day; null for no due date. */
  dueAfterDays: number | null;
  collectorId: string | null;
  splitMethod: RecurringSplitMethod;
  /** Empty for a split by room. */
  participants: SplitParticipant[];
  /** Set for a split by room only. */
  roomPeriod: RoomPeriod | null;
  /** The next bill date to charge, as YYYY-MM-DD. */
  nextBillDate: string;
  isPaused: boolean;
};

/** One period of a template that waits for an admin. */
export type WaitingBill = {
  id: string;
  /** The day the bill arrived, as YYYY-MM-DD. */
  billDate: string;
  /** A variable bill needs its amount; a fixed one names someone who has left. */
  reason: 'amount_needed' | 'split_needs_review';
  template: RecurringTemplate;
};

/** A template as the API sends it. */
type ApiTemplate = Omit<RecurringTemplate, 'repeat'> & { repeatUnit: string; repeatEvery: number };

function toTemplate(row: ApiTemplate): RecurringTemplate {
  const { repeatUnit, repeatEvery, ...template } = row;
  return { ...template, repeat: repeatOf(repeatUnit, repeatEvery) };
}

type ApiRecurring = {
  templates: ApiTemplate[];
  waiting: { id: string; billDate: string; reason: WaitingBill['reason']; template: ApiTemplate }[];
};

const fetchRecurring = (apartmentId: string) =>
  api<ApiRecurring>('GET', `/v1/apartments/${apartmentId}/recurring`);

/** The apartment's templates in use, oldest first. Admins only. */
export async function fetchTemplates(apartmentId: string): Promise<RecurringTemplate[]> {
  return (await fetchRecurring(apartmentId)).templates.map(toTemplate);
}

/** Bills waiting for an admin: an amount to enter or a split to check, oldest first. */
export async function fetchWaitingBills(apartmentId: string): Promise<WaitingBill[]> {
  return (await fetchRecurring(apartmentId)).waiting.map((row) => ({
    id: row.id,
    billDate: row.billDate,
    reason: row.reason,
    template: toTemplate(row.template),
  }));
}

function templateBody(input: ValidRecurring) {
  return {
    title: input.title,
    amountMinor: input.amountMinor,
    repeatUnit: REPEATS[input.repeat].unit,
    repeatEvery: REPEATS[input.repeat].every,
    billDay: input.billDay,
    dueAfterDays: input.dueAfterDays,
    splitMethod: input.splitMethod,
    participants: input.participants,
    collectorId: input.collectorId,
    roomPeriod: input.roomPeriod,
  };
}

export async function createTemplate(
  apartmentId: string,
  input: ValidRecurring,
  firstDate: string,
  requestId: string,
): Promise<string> {
  const { id } = await api<{ id: string }>('POST', `/v1/apartments/${apartmentId}/recurring`, {
    body: { ...templateBody(input), kind: input.kind, firstDate, clientRequestId: requestId },
  });
  return id;
}

export async function updateTemplate(
  apartmentId: string,
  templateId: string,
  input: ValidRecurring,
): Promise<void> {
  await api('PATCH', `/v1/apartments/${apartmentId}/recurring/${templateId}`, {
    body: templateBody(input),
  });
}

export async function setTemplatePaused(
  apartmentId: string,
  templateId: string,
  paused: boolean,
): Promise<void> {
  await api('PUT', `/v1/apartments/${apartmentId}/recurring/${templateId}/paused`, {
    body: { paused },
  });
}

export async function archiveTemplate(apartmentId: string, templateId: string): Promise<void> {
  await api('DELETE', `/v1/apartments/${apartmentId}/recurring/${templateId}`);
}

/** Enters a waiting bill's amount and split; it becomes an unpaid expense. */
export async function postBill(
  apartmentId: string,
  instanceId: string,
  bill: ValidBill,
): Promise<string> {
  const { expenseId } = await api<{ expenseId: string }>(
    'POST',
    `/v1/apartments/${apartmentId}/recurring-bills/${instanceId}/post`,
    { body: bill },
  );
  return expenseId;
}

export async function skipBill(apartmentId: string, instanceId: string): Promise<void> {
  await api('POST', `/v1/apartments/${apartmentId}/recurring-bills/${instanceId}/skip`);
}
