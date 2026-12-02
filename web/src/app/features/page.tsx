import type { Metadata } from 'next';
import Link from 'next/link';

import { ArrowRight } from '@/components/icons';
import { RouteSection } from '@/components/route';

import styles from './features.module.css';

export const metadata: Metadata = {
  title: 'Features',
  description:
    'Everything FlatMate does for a shared flat: splits, repeating bills, balances, disputes, payments, monthly settlement, deposits, inventory, rooms and more.',
  alternates: { canonical: '/features' },
};

type Line = {
  id: string;
  name: string;
  color: 'blue' | 'green' | 'purple' | 'amber' | 'ink';
  intro: string;
  stops: { name: string; text: string }[];
};

const lines: Line[] = [
  {
    id: 'expenses',
    name: 'Expenses and splits',
    color: 'blue',
    intro: 'Add a cost in seconds, and split it the way your flat actually shares it.',
    stops: [
      {
        name: 'Three ways to split',
        text: 'Equally, by percentage or in fixed amounts. Every split adds up to the total, to the cent.',
      },
      {
        name: 'Leave people out',
        text: 'Exclude anyone a cost doesn’t involve, and let more than one person pay towards it.',
      },
      {
        name: 'Receipts',
        text: 'Attach photos of the receipt. They are kept private to the apartment.',
      },
      {
        name: 'Categories and notes',
        text: 'File each cost under a category, with a note and a due date when it needs one.',
      },
      { name: 'Quick-adds', text: 'Save the costs you add often and fill the form with one tap.' },
      {
        name: 'Edits keep history',
        text: 'Changing a cost makes a new version with a fresh window to object, and the old one stays on record.',
      },
    ],
  },
  {
    id: 'bills',
    name: 'Bills that repeat',
    color: 'purple',
    intro:
      'Rent and utilities come round every month. FlatMate knows which ones to add and which to wait for.',
    stops: [
      {
        name: 'Fixed bills add themselves',
        text: 'Rent and other fixed charges are created on schedule, once per period, never twice.',
      },
      {
        name: 'Variable bills wait for the real figure',
        text: 'Electricity and the like prompt an admin for the amount instead of guessing it.',
      },
      {
        name: 'Bills nobody has paid yet',
        text: 'Record what the flat owes the landlord or a utility, and name who will pay it.',
      },
      {
        name: 'Reminders',
        text: 'Choose when people are reminded about due dates and the settlement day.',
      },
    ],
  },
  {
    id: 'balances',
    name: 'Balances you can trace',
    color: 'green',
    intro: 'Every number on your dashboard comes from records you can open.',
    stops: [
      {
        name: 'Who owes whom',
        text: 'See what you’ll receive and what you’ll send, in total and with each person.',
      },
      {
        name: 'Traced to the cost',
        text: 'Open any balance to see the expenses, payments and adjustments behind it.',
      },
      {
        name: 'Statuses that mean what they say',
        text: 'Provisional, disputed and final amounts are always shown apart.',
      },
      {
        name: 'Search and compare',
        text: 'Filter the month’s expenses, and compare spending across the last six months.',
      },
    ],
  },
  {
    id: 'disputes',
    name: 'Objections and disputes',
    color: 'amber',
    intro: 'Nobody has to approve every cost. Anyone affected can still say no in time.',
    stops: [
      {
        name: 'An objection window',
        text: 'Seven days by default, set per apartment. After it, a cost is final.',
      },
      {
        name: 'Propose your share',
        text: 'Object with the share you think is right, and the other side can accept it.',
      },
      {
        name: 'Only the dispute is held',
        text: 'Uncontested amounts stay payable while one expense is argued over.',
      },
      {
        name: 'A neutral decision',
        text: 'When two people can’t agree, an admin who isn’t involved decides.',
      },
      {
        name: 'Late corrections',
        text: 'Something found after a period closed becomes a linked adjustment, never a rewrite.',
      },
    ],
  },
  {
    id: 'payments',
    name: 'Payments and settling up',
    color: 'green',
    intro: 'Pay each other the way you already do. FlatMate keeps the record straight.',
    stops: [
      {
        name: 'Record a payment',
        text: 'With the amount, an optional reference and proof, and which of their accounts it went to.',
      },
      {
        name: 'The person paid can object',
        text: 'If it never arrived, they say so. If they don’t, it is confirmed by app policy, which is not a bank check.',
      },
      {
        name: 'Private receiving accounts',
        text: 'Share your bank or wallet details with the flats you choose, masked until revealed.',
      },
      {
        name: 'Settlement day',
        text: 'Each apartment picks its day. Anything unresolved carries forward instead of disappearing.',
      },
      {
        name: 'Netting and simplifying',
        text: 'Offset what two people owe each other, and simplify debts when everyone involved agrees.',
      },
      {
        name: 'PDF statements',
        text: 'Export your statement for any period. Admins can export the apartment’s report.',
      },
    ],
  },
  {
    id: 'living',
    name: 'Living together',
    color: 'purple',
    intro: 'The rest of shared life that ends up costing money.',
    stops: [
      {
        name: 'Several flats, one account',
        text: 'Belong to more than one apartment, each with its own currency, rules and members.',
      },
      {
        name: 'Joining with approval',
        text: 'Share a join code; an admin lets each person in. Former members can be invited back.',
      },
      {
        name: 'Security deposits',
        text: 'Track the deposit, each person’s share, and what happens to it when someone moves out.',
      },
      {
        name: 'Shared inventory',
        text: 'Keep a list of shared things, who owns them and what they cost.',
      },
      {
        name: 'Rooms',
        text: 'Record who lives where, and split bills by room and by the time each person lived there.',
      },
      {
        name: 'Budgets',
        text: 'Set monthly budgets; everyone is told when spending reaches 80% and 100%.',
      },
    ],
  },
  {
    id: 'everyday',
    name: 'Every day',
    color: 'ink',
    intro: 'The details that make it pleasant to use on a phone, at any hour.',
    stops: [
      {
        name: 'Works offline',
        text: 'Read what was loaded and add expenses without a connection; they send themselves later.',
      },
      {
        name: 'Updates live',
        text: 'See your flatmates’ changes as they happen, without refreshing.',
      },
      {
        name: 'Private notifications',
        text: 'Choose what reaches your phone. Notifications never show names, amounts or account numbers.',
      },
      { name: 'Light and dark', text: 'Follows your phone’s setting.' },
    ],
  },
];

export default function FeaturesPage() {
  return (
    <>
      <header className={`wrap ${styles.head}`}>
        <h1 className={styles.title}>The whole network</h1>
        <p className="lead">
          Every feature in FlatMate, grouped as the lines of one map. All of it is built and working
          in the app today.
        </p>
        <nav aria-label="Lines on this page" className={styles.index}>
          {lines.map((line) => (
            <a
              key={line.id}
              href={`#${line.id}`}
              className={styles.indexLink}
              style={{
                ['--line-color' as string]:
                  line.color === 'ink' ? 'var(--ink)' : `var(--${line.color})`,
              }}
            >
              {line.name}
            </a>
          ))}
        </nav>
      </header>

      {lines.map((line, index) => (
        <RouteSection
          key={line.id}
          id={line.id}
          title={line.name}
          terminus={index === lines.length - 1}
        >
          <p className={styles.intro}>{line.intro}</p>
          <ol
            className={styles.stops}
            style={{
              ['--line-color' as string]:
                line.color === 'ink' ? 'var(--ink)' : `var(--${line.color})`,
              ['--count' as string]: line.stops.length,
            }}
          >
            {line.stops.map((stop) => (
              <li key={stop.name} className={styles.stop}>
                <div className={styles.label}>
                  <h3>{stop.name}</h3>
                  <p>{stop.text}</p>
                </div>
                <span className={styles.dot} aria-hidden="true" />
              </li>
            ))}
          </ol>
        </RouteSection>
      ))}

      <div className={`wrap ${styles.close}`}>
        <Link href="/#get-the-app" className={styles.closeLink}>
          Coming soon to your phone
          <ArrowRight size={18} />
        </Link>
        <Link href="/support" className={styles.closeSecondary}>
          Questions? Read the support page
        </Link>
      </div>
    </>
  );
}
