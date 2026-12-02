import { z } from 'zod';

import { api } from '@/lib/api';

/**
 * Statements and apartment reports for one settlement period (FR-10.2,
 * AC-14). The server works out the figures; the app lays them out and makes
 * the PDF. Responses are checked here, since the shape is not typed by the
 * generated database types (it is JSON).
 */

const amount = z.number().int();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const periodSchema = z.object({
  id: z.string(),
  starts_on: isoDate,
  ends_on: isoDate,
  state: z.enum(['open', 'closed']),
});

const statementSchema = z.object({
  period: periodSchema,
  expenses: z.array(
    z.object({
      date: isoDate,
      title: z.string(),
      amount_minor: amount,
      status: z.string(),
      paid_status: z.string(),
      share_minor: amount,
      paid_minor: amount,
    }),
  ),
  payments: z.array(
    z.object({
      date: isoDate,
      direction: z.enum(['sent', 'received']),
      person_id: z.string(),
      amount_minor: amount,
      status: z.string(),
    }),
  ),
  people: z.array(
    z.object({
      person_id: z.string(),
      opening_minor: amount,
      opening_disputed_minor: amount,
      closing_minor: amount,
      closing_disputed_minor: amount,
    }),
  ),
});

const reportSchema = z.object({
  period: periodSchema,
  total_minor: amount,
  open_disputes: z.number().int(),
  members: z.array(
    z.object({
      person_id: z.string(),
      share_minor: amount,
      paid_minor: amount,
      sent_minor: amount,
      received_minor: amount,
      opening_minor: amount,
      closing_minor: amount,
      closing_disputed_minor: amount,
    }),
  ),
});

export type StatementPeriod = z.infer<typeof periodSchema>;
export type Statement = z.infer<typeof statementSchema>;
export type ApartmentReport = z.infer<typeof reportSchema>;

/** How many periods the statements screen lists, newest first. */
export const PERIODS_SHOWN = 24;

/** The API sends camelCase keys; these schemas keep the names statements are built on. */
function snakeKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(snakeKeys);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`),
      snakeKeys(inner),
    ]),
  );
}

/** The latest periods, newest first, for picking a statement. */
export async function fetchStatementPeriods(apartmentId: string): Promise<StatementPeriod[]> {
  const { periods } = await api<{ periods: unknown[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/periods`,
  );
  return z.array(periodSchema).parse(snakeKeys(periods)).slice(0, PERIODS_SHOWN);
}

/** The signed-in user's statement for one period. */
export async function fetchMyStatement(apartmentId: string, periodId: string): Promise<Statement> {
  const data = await api<unknown>(
    'GET',
    `/v1/apartments/${apartmentId}/periods/${periodId}/statement`,
  );
  return statementSchema.parse(snakeKeys(data));
}

/** The whole apartment's period, for admins. */
export async function fetchApartmentReport(
  apartmentId: string,
  periodId: string,
): Promise<ApartmentReport> {
  const data = await api<unknown>(
    'GET',
    `/v1/apartments/${apartmentId}/periods/${periodId}/report`,
  );
  return reportSchema.parse(snakeKeys(data));
}
