import { describe, expect, it } from 'vitest';

import { apportion, computeShares, matchDebts, validatePayers } from '../src/money/split.ts';

const [a, b, c, d] = ['a', 'b', 'c', 'd'];
const people = (...ids: string[]) => ids.map((userId) => ({ userId }));
const sum = (shares: { amountMinor: number }[]) => shares.reduce((t, s) => t + s.amountMinor, 0);
const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return null;
};

describe('computeShares', () => {
  it('splits equally, leftover units to the earliest ids (SRS 5.1)', () => {
    expect(computeShares(1000, 'equal', people(c, a, b))).toEqual([
      { userId: a, amountMinor: 334 },
      { userId: b, amountMinor: 333 },
      { userId: c, amountMinor: 333 },
    ]);
    expect(sum(computeShares(1, 'equal', people(a, b, c, d)))).toBe(1);
  });

  it('splits by percentage, largest remainders first', () => {
    const shares = computeShares(1001, 'percentage', [
      { userId: a, basisPoints: 3333 },
      { userId: b, basisPoints: 3333 },
      { userId: c, basisPoints: 3334 },
    ]);
    expect(sum(shares)).toBe(1001);
    expect(shares.map((s) => s.amountMinor)).toEqual([334, 333, 334]);
  });

  it('keeps huge totals exact', () => {
    const shares = computeShares(999_999_999_999, 'percentage', [
      { userId: a, basisPoints: 1 },
      { userId: b, basisPoints: 9999 },
    ]);
    expect(sum(shares)).toBe(999_999_999_999);
  });

  it('takes fixed amounts as given and checks them', () => {
    expect(
      computeShares(500, 'fixed', [
        { userId: b, amountMinor: 200 },
        { userId: a, amountMinor: 300 },
      ]),
    ).toEqual([
      { userId: a, amountMinor: 300 },
      { userId: b, amountMinor: 200 },
    ]);
    expect(code(() => computeShares(500, 'fixed', [{ userId: a, amountMinor: 499 }]))).toBe(
      'fixed_amounts_must_match_total',
    );
  });

  it('refuses bad input', () => {
    expect(code(() => computeShares(0, 'equal', people(a)))).toBe('invalid_total');
    expect(code(() => computeShares(100, 'equal', []))).toBe('no_participants');
    expect(code(() => computeShares(100, 'equal', people(a, a)))).toBe('duplicate_participant');
    expect(code(() => computeShares(100, 'percentage', [{ userId: a, basisPoints: 9999 }]))).toBe(
      'percentages_must_total_100',
    );
    expect(code(() => computeShares(100, 'percentage', [{ userId: a, basisPoints: 1.5 }]))).toBe(
      'invalid_share',
    );
  });
});

describe('payers and debts', () => {
  it('validates payers', () => {
    expect(code(() => validatePayers([], 100))).toBe('no_payers');
    expect(code(() => validatePayers([{ userId: a, amountMinor: 0 }], 100))).toBe(
      'invalid_payer_amount',
    );
    expect(code(() => validatePayers([{ userId: a, amountMinor: 99 }], 100))).toBe(
      'payers_must_match_total',
    );
  });

  it('matches debtors to creditors in id order', () => {
    // a paid 900 for a, b, c equally; d paid 300 of it too.
    const shares = computeShares(1200, 'equal', people(a, b, c, d));
    const debts = matchDebts(
      [
        { userId: a, amountMinor: 900 },
        { userId: d, amountMinor: 300 },
      ],
      shares,
    );
    expect(debts).toEqual([
      { debtorId: b, creditorId: a, amountMinor: 300 },
      { debtorId: c, creditorId: a, amountMinor: 300 },
    ]);
  });

  it('apportions by weight', () => {
    expect(
      apportion(10, [
        { userId: a, weight: 1 },
        { userId: b, weight: 2 },
      ]),
    ).toEqual([
      { userId: a, amountMinor: 3 },
      { userId: b, amountMinor: 7 },
    ]);
  });
});
