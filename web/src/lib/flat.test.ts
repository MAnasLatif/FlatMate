import { describe, expect, it } from 'vitest';

import {
  expenses,
  formatAmount,
  netPairs,
  pairDebts,
  positionOf,
  simplify,
  splitEqually,
} from './flat';

const sum = (values: Iterable<number>) => [...values].reduce((total, value) => total + value, 0);

describe('splitEqually', () => {
  it('always adds up to the total, leftover cents to the ids that sort first', () => {
    const shares = splitEqually(100, ['chen', 'ayesha', 'bilal']);
    expect(Object.fromEntries(shares)).toEqual({ ayesha: 34, bilal: 33, chen: 33 });
    expect(sum(shares.values())).toBe(100);
  });

  it('splits every example expense exactly', () => {
    for (const expense of expenses) {
      expect(sum(splitEqually(expense.amountMinor, expense.sharedBy).values())).toBe(
        expense.amountMinor,
      );
    }
  });

  it('refuses fractions of a minor unit and empty splits', () => {
    expect(() => splitEqually(10.5, ['a'])).toThrow();
    expect(() => splitEqually(100, [])).toThrow();
  });
});

describe('netting and simplifying', () => {
  const debts = pairDebts(expenses);
  const net = netPairs(debts);

  it('keeps each pair owing in one direction only', () => {
    const pairs = net.map((debt) => [debt.debtor, debt.creditor].sort().join('|'));
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it("never changes anyone's net position", () => {
    const positionFrom = (list: typeof debts, person: string) =>
      sum(list.filter((d) => d.creditor === person).map((d) => d.amountMinor)) -
      sum(list.filter((d) => d.debtor === person).map((d) => d.amountMinor));
    const simplified = simplify(net);
    for (const person of ['ayesha', 'bilal', 'chen']) {
      expect(positionFrom(net, person)).toBe(positionFrom(debts, person));
      expect(positionFrom(simplified, person)).toBe(positionFrom(debts, person));
    }
    expect(simplified.length).toBeLessThanOrEqual(net.length);
  });

  it('balances the whole flat: what is owed equals what is owing', () => {
    const totals = ['ayesha', 'bilal', 'chen'].map((person) => {
      const { paidMinor, shareMinor } = positionOf(person, expenses);
      return paidMinor - shareMinor;
    });
    expect(sum(totals)).toBe(0);
  });
});

describe('formatAmount', () => {
  it('groups thousands and keeps two decimals', () => {
    expect(formatAmount(150_000)).toBe('1,500.00');
    expect(formatAmount(8_431)).toBe('84.31');
    expect(formatAmount(-5)).toBe('-0.05');
  });
});
