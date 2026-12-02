import { AppError } from '../lib/errors.ts';

/**
 * The money arithmetic of SRS section 5. Amounts are integer minor units.
 * Products such as total × basis points can pass 2^53, so division with a
 * remainder runs on BigInt.
 */

export const MAX_AMOUNT = 1_000_000_000_000;

export type SplitMethod = 'equal' | 'percentage' | 'fixed';

export type Participant = { userId: string; basisPoints?: number; amountMinor?: number };
export type Contribution = { userId: string; amountMinor: number };
export type Share = { userId: string; amountMinor: number };
export type Debt = { debtorId: string; creditorId: string; amountMinor: number };

const invalid = (code: string) => new AppError(code, 422);
const byUser = <T extends { userId: string }>(a: T, b: T) =>
  a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * Splits `total` in proportion to `weights`. Each person gets the floor of
 * their exact part; the minor units left over go one each to the largest
 * remainders, ties to the earliest user id. The result is in user id order
 * and always sums to `total`.
 */
export function apportion(
  total: number,
  weights: { userId: string; weight: number | bigint }[],
): Share[] {
  const ordered = [...weights].sort(byUser);
  const totalWeight = ordered.reduce((sum, w) => sum + BigInt(w.weight), 0n);
  if (totalWeight === 0n) throw invalid('invalid_share');
  const parts = ordered.map((w, position) => {
    const product = BigInt(total) * BigInt(w.weight);
    return {
      userId: w.userId,
      position,
      base: product / totalWeight,
      remainder: product % totalWeight,
    };
  });
  let leftover = BigInt(total) - parts.reduce((sum, part) => sum + part.base, 0n);
  const ranked = [...parts].sort((a, b) =>
    a.remainder === b.remainder ? a.position - b.position : a.remainder > b.remainder ? -1 : 1,
  );
  const extra = new Set<number>();
  for (const part of ranked) {
    if (leftover <= 0n) break;
    extra.add(part.position);
    leftover -= 1n;
  }
  return parts.map((part) => ({
    userId: part.userId,
    amountMinor: Number(part.base) + (extra.has(part.position) ? 1 : 0),
  }));
}

/** Each participant's share of an expense, validated (FR-04.2). */
export function computeShares(
  total: number,
  method: SplitMethod,
  participants: Participant[],
): Share[] {
  if (!Number.isSafeInteger(total) || total <= 0 || total > MAX_AMOUNT)
    throw invalid('invalid_total');
  if (participants.length === 0) throw invalid('no_participants');
  if (new Set(participants.map((p) => p.userId)).size !== participants.length)
    throw invalid('duplicate_participant');

  if (method === 'fixed' || method === 'percentage') {
    const values = participants.map((p) => (method === 'fixed' ? p.amountMinor : p.basisPoints));
    if (!values.every(isWhole)) throw invalid('invalid_share');
    const sum = (values as number[]).reduce((a, b) => a + b, 0);
    if (method === 'percentage' && sum !== 10_000) throw invalid('percentages_must_total_100');
    if (method === 'fixed' && sum !== total) throw invalid('fixed_amounts_must_match_total');
  }
  if (method === 'fixed')
    return participants
      .map((p) => ({ userId: p.userId, amountMinor: p.amountMinor as number }))
      .sort(byUser);
  return apportion(
    total,
    participants.map((p) => ({
      userId: p.userId,
      weight: method === 'equal' ? 1 : (p.basisPoints as number),
    })),
  );
}

/** Who paid, checked against the total (FR-04.3). */
export function validatePayers(payers: Contribution[], total: number): void {
  if (payers.length === 0) throw invalid('no_payers');
  if (!payers.every((p) => isWhole(p.amountMinor) && p.amountMinor > 0))
    throw invalid('invalid_payer_amount');
  if (new Set(payers.map((p) => p.userId)).size !== payers.length) throw invalid('duplicate_payer');
  if (payers.reduce((sum, p) => sum + p.amountMinor, 0) !== total)
    throw invalid('payers_must_match_total');
}

/**
 * Turns what each person paid and what each owes into debts. People who paid
 * more than their share are creditors, the rest debtors; both are taken in
 * user id order and debtors fill creditors one at a time, so the result is
 * deterministic and never has more debts than people (SRS section 5.1).
 */
export function matchDebts(contributions: Contribution[], shares: Share[]): Debt[] {
  const paid = contributions.reduce((sum, c) => sum + c.amountMinor, 0);
  const owed = shares.reduce((sum, s) => sum + s.amountMinor, 0);
  if (paid !== owed) throw invalid('contributions_must_match_total');

  const difference = new Map<string, number>();
  for (const c of contributions)
    difference.set(c.userId, (difference.get(c.userId) ?? 0) + c.amountMinor);
  for (const s of shares) difference.set(s.userId, (difference.get(s.userId) ?? 0) - s.amountMinor);
  const people = [...difference.keys()].sort();
  const creditors = people
    .filter((id) => (difference.get(id) ?? 0) > 0)
    .map((id) => ({ id, remaining: difference.get(id) ?? 0 }));

  const debts: Debt[] = [];
  let index = 0;
  for (const debtorId of people.filter((id) => (difference.get(id) ?? 0) < 0)) {
    let owes = -(difference.get(debtorId) ?? 0);
    while (owes > 0) {
      const creditor = creditors[index];
      if (!creditor) throw invalid('contributions_must_match_total');
      const taken = Math.min(owes, creditor.remaining);
      debts.push({ debtorId, creditorId: creditor.id, amountMinor: taken });
      owes -= taken;
      creditor.remaining -= taken;
      if (creditor.remaining === 0) index += 1;
    }
  }
  return debts;
}
