/**
 * The example flat the home page draws. Everything here is illustrative:
 * the people, costs and dates are made up, and the page labels them so.
 *
 * Amounts are integers in minor units (cents), and equal splits follow the
 * app's rule (SRS section 5.1): each person gets the floor of the total over
 * the number of people, and the leftover cents go one each to the people
 * whose id sorts first.
 */

export type LineColor = 'blue' | 'green' | 'purple';

export type Member = {
  id: string;
  name: string;
  line: LineColor;
};

export type ExpenseStatus = 'provisional' | 'final';

export type Expense = {
  id: string;
  title: string;
  amountMinor: number;
  paidBy: string;
  sharedBy: readonly string[];
  status: ExpenseStatus;
  /** Days left to object while the expense is provisional. */
  daysLeft?: number;
};

export const members: readonly Member[] = [
  { id: 'ayesha', name: 'Ayesha', line: 'blue' },
  { id: 'bilal', name: 'Bilal', line: 'green' },
  { id: 'chen', name: 'Chen', line: 'purple' },
];

export const expenses: readonly Expense[] = [
  {
    id: 'cleaning',
    title: 'Cleaning supplies',
    amountMinor: 2_200,
    paidBy: 'chen',
    sharedBy: ['bilal', 'chen'],
    status: 'provisional',
    daysLeft: 5,
  },
  {
    id: 'rent',
    title: 'Rent',
    amountMinor: 150_000,
    paidBy: 'ayesha',
    sharedBy: ['ayesha', 'bilal', 'chen'],
    status: 'final',
  },
  {
    id: 'internet',
    title: 'Internet',
    amountMinor: 4_500,
    paidBy: 'ayesha',
    sharedBy: ['ayesha', 'bilal', 'chen'],
    status: 'final',
  },
  {
    id: 'electricity',
    title: 'Electricity',
    amountMinor: 9_640,
    paidBy: 'bilal',
    sharedBy: ['ayesha', 'bilal', 'chen'],
    status: 'provisional',
    daysLeft: 3,
  },
  {
    id: 'groceries',
    title: 'Groceries',
    amountMinor: 8_431,
    paidBy: 'chen',
    sharedBy: ['ayesha', 'bilal', 'chen'],
    status: 'provisional',
    daysLeft: 6,
  },
  {
    id: 'movie-night',
    title: 'Movie night',
    amountMinor: 3_000,
    paidBy: 'bilal',
    sharedBy: ['ayesha', 'bilal'],
    status: 'final',
  },
];

/** Splits a total equally, giving leftover minor units to the people whose id sorts first. */
export function splitEqually(totalMinor: number, people: readonly string[]): Map<string, number> {
  if (!Number.isInteger(totalMinor) || totalMinor < 0) {
    throw new Error(`Amount must be a whole number of minor units, got ${totalMinor}`);
  }
  if (people.length === 0) throw new Error('An expense needs at least one person to share it');
  const sorted = [...people].sort();
  const base = Math.floor(totalMinor / sorted.length);
  let leftover = totalMinor - base * sorted.length;
  const shares = new Map<string, number>();
  for (const person of sorted) {
    shares.set(person, base + (leftover > 0 ? 1 : 0));
    if (leftover > 0) leftover -= 1;
  }
  return shares;
}

/** What `debtor` owes `creditor` from one direction of the ledger, before anything is netted. */
export type Debt = { debtor: string; creditor: string; amountMinor: number };

/** Every debt the expenses create, one per pair and direction. */
export function pairDebts(list: readonly Expense[]): Debt[] {
  const owed = new Map<string, number>();
  for (const expense of list) {
    for (const [person, share] of splitEqually(expense.amountMinor, expense.sharedBy)) {
      if (person === expense.paidBy || share === 0) continue;
      const key = `${person}>${expense.paidBy}`;
      owed.set(key, (owed.get(key) ?? 0) + share);
    }
  }
  return [...owed].map(([key, amountMinor]) => {
    const [debtor, creditor] = key.split('>');
    return { debtor, creditor, amountMinor };
  });
}

/** Nets each pair off against itself: what is left is owed one way only. */
export function netPairs(debts: readonly Debt[]): Debt[] {
  const net = new Map<string, Debt>();
  for (const debt of debts) {
    const [a, b] = [debt.debtor, debt.creditor].sort();
    const key = `${a}|${b}`;
    // Positive: a owes b.
    const signed = debt.debtor === a ? debt.amountMinor : -debt.amountMinor;
    const current = net.get(key);
    const total =
      (current ? (current.debtor === a ? current.amountMinor : -current.amountMinor) : 0) + signed;
    net.set(
      key,
      total >= 0
        ? { debtor: a, creditor: b, amountMinor: total }
        : { debtor: b, creditor: a, amountMinor: -total },
    );
  }
  return [...net.values()].filter((debt) => debt.amountMinor > 0);
}

/**
 * Settles everyone's net position in as few payments as possible, largest
 * debtor to largest creditor first. In the app this only happens when every
 * person involved agrees; the page shows it as the agreed result.
 */
export function simplify(debts: readonly Debt[]): Debt[] {
  const position = new Map<string, number>();
  for (const debt of debts) {
    position.set(debt.debtor, (position.get(debt.debtor) ?? 0) - debt.amountMinor);
    position.set(debt.creditor, (position.get(debt.creditor) ?? 0) + debt.amountMinor);
  }
  const byAmount = (a: [string, number], b: [string, number]) =>
    b[1] - a[1] || a[0].localeCompare(b[0]);
  const creditors = [...position].filter(([, value]) => value > 0).sort(byAmount);
  const debtors = [...position]
    .filter(([, value]) => value < 0)
    .map(([person, value]): [string, number] => [person, -value])
    .sort(byAmount);
  const result: Debt[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amountMinor = Math.min(debtors[i][1], creditors[j][1]);
    result.push({ debtor: debtors[i][0], creditor: creditors[j][0], amountMinor });
    debtors[i][1] -= amountMinor;
    creditors[j][1] -= amountMinor;
    if (debtors[i][1] === 0) i += 1;
    if (creditors[j][1] === 0) j += 1;
  }
  return result;
}

/** One person's position: what they paid, their share, and what they owe and are owed after netting. */
export function positionOf(person: string, list: readonly Expense[]) {
  let paidMinor = 0;
  let shareMinor = 0;
  for (const expense of list) {
    if (expense.paidBy === person) paidMinor += expense.amountMinor;
    shareMinor += splitEqually(expense.amountMinor, expense.sharedBy).get(person) ?? 0;
  }
  const net = netPairs(pairDebts(list));
  return {
    paidMinor,
    shareMinor,
    owes: net.filter((debt) => debt.debtor === person),
    owed: net.filter((debt) => debt.creditor === person),
  };
}

/** Formats minor units as a plain amount with two decimals and grouped thousands. */
export function formatAmount(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100).toLocaleString('en-US');
  return `${sign}${whole}.${String(abs % 100).padStart(2, '0')}`;
}

export function memberName(id: string): string {
  return members.find((member) => member.id === id)?.name ?? id;
}
