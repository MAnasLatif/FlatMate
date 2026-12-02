import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { addDays } from '../lib/time.ts';
import { apportion, MAX_AMOUNT } from '../money/split.ts';

/**
 * Splitting a bill by room (FR-10.6). Each day of the period, the rooms in
 * use share that day by weight, and the people in a room share its part.
 * A person's share is their total over the days, so moving in mid-month
 * pays for the days lived. Former members are shown but pay nothing.
 */

export type RoomShare = { userId: string; amountMinor: number; days: number; included: boolean };

const invalid = (code: string) => new AppError(code, 422);
const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
const lcm = (a: bigint, b: bigint) => (a / gcd(a, b)) * b;

function daysBetween(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
}

export async function roomSplit(
  apartmentId: string,
  amountMinor: number,
  from: string,
  to: string,
): Promise<RoomShare[]> {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || amountMinor > MAX_AMOUNT)
    throw invalid('invalid_total');
  if (to < from) throw invalid('invalid_period');
  if (daysBetween(from, to) >= 366) throw invalid('period_too_long');

  const { results } = await db()
    .prepare(
      `select o.room_id, o.user_id, o.starts_on, o.ends_on, r.weight,
         exists (select 1 from apartment_members m
                 where m.apartment_id = o.apartment_id and m.user_id = o.user_id and m.left_at is null) as current
       from room_occupancies o join rooms r on r.id = o.room_id
       where o.apartment_id = ? and o.starts_on <= ? and (o.ends_on is null or o.ends_on >= ?)`,
    )
    .bind(apartmentId, to, from)
    .all<{
      room_id: string;
      user_id: string;
      starts_on: string;
      ends_on: string | null;
      weight: number;
      current: number;
    }>();
  const living = results.filter((o) => o.current === 1);
  if (living.length === 0) throw invalid('no_occupants');

  // Who lives where on each day of the period.
  type Day = { rooms: Map<string, { weight: number; people: string[] }> };
  const days: Day[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const rooms = new Map<string, { weight: number; people: string[] }>();
    for (const o of living) {
      if (o.starts_on > day || (o.ends_on !== null && o.ends_on < day)) continue;
      const room = rooms.get(o.room_id) ?? { weight: o.weight, people: [] };
      room.people.push(o.user_id);
      rooms.set(o.room_id, room);
    }
    days.push({ rooms });
  }

  // Each person's part as a fraction over one common denominator, so the
  // split is exact: part = Σ weight / (day's total weight × people in room).
  let denominator = 1n;
  for (const { rooms } of days) {
    const dayWeight = [...rooms.values()].reduce((sum, r) => sum + BigInt(r.weight), 0n);
    for (const room of rooms.values())
      denominator = lcm(denominator, dayWeight * BigInt(room.people.length));
  }
  const parts = new Map<string, { weight: bigint; days: number }>();
  for (const { rooms } of days) {
    const dayWeight = [...rooms.values()].reduce((sum, r) => sum + BigInt(r.weight), 0n);
    for (const room of rooms.values()) {
      const each = (BigInt(room.weight) * denominator) / (dayWeight * BigInt(room.people.length));
      for (const person of room.people) {
        const part = parts.get(person) ?? { weight: 0n, days: 0 };
        part.weight += each;
        part.days += 1;
        parts.set(person, part);
      }
    }
  }

  const included = apportion(
    amountMinor,
    [...parts].map(([userId, part]) => ({ userId, weight: part.weight })),
  ).map((share) => ({ ...share, days: parts.get(share.userId)?.days ?? 0, included: true }));

  // Former members appear with the days they lived, paying nothing.
  const former = new Map<string, number>();
  for (const o of results.filter((r) => r.current !== 1)) {
    const start = o.starts_on > from ? o.starts_on : from;
    const end = o.ends_on !== null && o.ends_on < to ? o.ends_on : to;
    former.set(o.user_id, (former.get(o.user_id) ?? 0) + daysBetween(start, end) + 1);
  }
  const excluded = [...former].map(([userId, lived]) => ({
    userId,
    amountMinor: 0,
    days: lived,
    included: false,
  }));
  const byId = (a: RoomShare, b: RoomShare) => (a.userId < b.userId ? -1 : 1);
  return [...included.sort(byId), ...excluded.sort(byId)];
}

/** The note saved on an expense split by room, naming its period. */
export function roomSplitNote(from: string, to: string): string {
  const format = (date: string) =>
    new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${date}T00:00:00Z`));
  return `Split by room for ${format(from)} – ${format(to)}.`;
}
