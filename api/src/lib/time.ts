/**
 * Dates in an apartment's own time zone (SRS: "time is the apartment's time").
 * Dates are 'YYYY-MM-DD' strings; arithmetic is done on UTC midnights, so no
 * daylight-saving shift can move a calendar day.
 */

export type IsoDate = string;

export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/** The calendar date it is now in `timezone`. */
export function todayIn(timezone: string, now: Date = new Date()): IsoDate {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

const toUtc = (date: IsoDate) => new Date(`${date}T00:00:00Z`);
const fromUtc = (date: Date): IsoDate => date.toISOString().slice(0, 10);

export function addDays(date: IsoDate, days: number): IsoDate {
  const value = toUtc(date);
  value.setUTCDate(value.getUTCDate() + days);
  return fromUtc(value);
}

/** The first day of the month `months` after the month of `date`. */
export function addMonths(date: IsoDate, months: number): IsoDate {
  const value = toUtc(date);
  return fromUtc(new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + months, 1)));
}

export function monthStart(date: IsoDate): IsoDate {
  return `${date.slice(0, 7)}-01`;
}

function daysInMonth(date: IsoDate): number {
  const value = toUtc(date);
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)).getUTCDate();
}

/** The settlement date in the month of `month`: days 29 to 31 fall on the last day of shorter months. */
export function settlementDate(month: IsoDate, day: number): IsoDate {
  const start = monthStart(month);
  return addDays(start, Math.min(day, daysInMonth(start)) - 1);
}

/** The first settlement date strictly after `after`. */
export function nextSettlementDate(after: IsoDate, day: number): IsoDate {
  const inMonth = settlementDate(after, day);
  return inMonth > after ? inMonth : settlementDate(addMonths(after, 1), day);
}

/** The latest settlement date on or before `on`. */
export function previousSettlementDate(on: IsoDate, day: number): IsoDate {
  const inMonth = settlementDate(on, day);
  return inMonth <= on ? inMonth : settlementDate(addMonths(on, -1), day);
}

/** The period containing `today`: from the last settlement date to the day before the next. */
export function periodContaining(
  today: IsoDate,
  day: number,
): { startsOn: IsoDate; endsOn: IsoDate } {
  const startsOn = previousSettlementDate(today, day);
  return { startsOn, endsOn: addDays(nextSettlementDate(startsOn, day), -1) };
}

/** A UTC ISO timestamp, as stored in D1. */
export const nowIso = (now: Date = new Date()): string => now.toISOString();

/** How far `timezone` is ahead of UTC at `instant`, in milliseconds. */
function offsetMs(instant: number, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(instant));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return local - Math.floor(instant / 1000) * 1000;
}

/** The instant `date` begins in `timezone`. */
export function midnightIn(date: IsoDate, timezone: string): Date {
  const wall = toUtc(date).getTime();
  // Twice, so a daylight-saving change between the guess and the answer is caught.
  const first = wall - offsetMs(wall, timezone);
  return new Date(wall - offsetMs(first, timezone));
}

/** The first local midnight at or after `instant` in `timezone`. */
export function nextLocalMidnight(instant: number, timezone: string): string {
  return midnightIn(addDays(todayIn(timezone, new Date(instant - 1)), 1), timezone).toISOString();
}

/**
 * When an objection window opened at `from` closes: `days` later, moved on to
 * the next local midnight, so a window always ends at the end of a day in the
 * apartment (SRS FR-05.1).
 */
export function windowClosesAt(from: Date, days: number, timezone: string): string {
  return nextLocalMidnight(from.getTime() + days * 86_400_000, timezone);
}
