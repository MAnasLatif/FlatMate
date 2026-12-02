import type { Metadata } from 'next';
import Link from 'next/link';

import { ArrowRight, Check, Code, Cross } from '@/components/icons';
import { NetworkMap } from '@/components/network-map';
import { RouteSection } from '@/components/route';
import { SettleUp } from '@/components/settle-up';
import { StoreSigns } from '@/components/store-signs';
import { site } from '@/lib/site';

import styles from './page.module.css';

export const metadata: Metadata = {
  alternates: { canonical: '/' },
};

const journey = [
  {
    name: 'Added',
    text: 'Someone adds the cost when it happens: who paid, who shares it, and how it splits. Equally, by percentage or in fixed amounts, to the cent.',
  },
  {
    name: 'Provisional',
    text: 'For seven days, or however long your flat chooses, anyone it affects can object. Nobody has to press Accept.',
  },
  {
    name: 'Final',
    text: 'When the window closes the cost is final, and it is never edited again. A correction is a new entry linked to the old one.',
  },
  {
    name: 'Settled',
    text: 'Pay each other however you like, then record it. The person paid can say it never arrived; if they don’t, it counts.',
  },
];

const does = [
  'Records every shared cost and payment, and who it involves',
  'Splits to the cent, with leftover cents shared by a fixed rule',
  'Marks each amount provisional, disputed or final',
  'Carries anything unresolved into next month instead of wiping it',
];

const never = [
  'Holds, moves or sends money',
  'Connects to a bank account or wallet',
  'Verifies a transfer: a recorded payment is a claim, not proof',
  'Sells your data or shows you ads',
];

const lines = [
  {
    color: 'blue',
    name: 'Costs and bills',
    stops: [
      'Equal, percentage and fixed splits',
      'More than one payer',
      'Receipt photos',
      'Rent that repeats itself',
      'Bills nobody has paid yet',
    ],
  },
  {
    color: 'green',
    name: 'Balances and settling',
    stops: [
      'Your balance with each person',
      'Payments with proof',
      'Netting off',
      'Debts simplified by agreement',
      'Monthly statements as PDF',
    ],
  },
  {
    color: 'purple',
    name: 'Living together',
    stops: [
      'Several flats, one account',
      'Join codes an admin approves',
      'Security deposits',
      'Shared inventory',
      'Rooms and splits by room',
    ],
  },
] as const;

export default function HomePage() {
  return (
    <>
      <section className={styles.hero} aria-labelledby="hero-title">
        <div className={`wrap ${styles.heroInner}`}>
          <h1 id="hero-title" className={styles.heroBoard}>
            Every flatmate is a line. Every shared cost, a&nbsp;stop.
          </h1>
          <div className={styles.heroRoute}>
            <p className={`lead ${styles.heroLead}`}>
              FlatMate is the app for people who share a flat. Add costs as they happen, split them
              fairly, and see who owes whom, traced back to every cost behind it.
            </p>
            <span className={styles.heroTrack} aria-hidden="true" />
            <div className={styles.heroTerminus}>
              <StoreSigns />
              <Link href="#how-it-works" className={styles.textLink}>
                See how it works
                <ArrowRight size={18} />
              </Link>
            </div>
          </div>
          <div className={styles.heroMap}>
            <NetworkMap />
          </div>
        </div>
      </section>

      <RouteSection id="how-it-works" title="How a shared cost travels">
        <p className="lead">
          Costs are accepted by default. Each one passes the same four stops, and its status always
          says where it is.
        </p>
        <ol className={styles.journey}>
          {journey.map((stop) => (
            <li key={stop.name} className={styles.journeyStop}>
              <span className={styles.journeyDot} aria-hidden="true" />
              <h3>{stop.name}</h3>
              <p>{stop.text}</p>
            </li>
          ))}
        </ol>
      </RouteSection>

      <RouteSection id="disputes" title="When someone disagrees">
        <div className={styles.split}>
          <div className={styles.prose}>
            <p>
              Anyone an expense affects can object while it is provisional, and propose what they
              think their share should be. That opens a dispute on that one expense.
            </p>
            <p>
              Only the amount in dispute is held. Everything else stays payable, so one disagreement
              never freezes the whole flat. If the two sides can’t agree, an admin who isn’t
              involved decides.
            </p>
          </div>
          <dl className={styles.statusKey}>
            <div>
              <dt>
                <span className={`${styles.chip} ${styles.chipProvisional}`}>Provisional</span>
              </dt>
              <dd>Inside its objection window. Payable, and still open to challenge.</dd>
            </div>
            <div>
              <dt>
                <span className={`${styles.chip} ${styles.chipDisputed}`}>Disputed</span>
              </dt>
              <dd>Held by an open dispute. Not payable until it is resolved.</dd>
            </div>
            <div>
              <dt>
                <span className={`${styles.chip} ${styles.chipFinal}`}>Final</span>
              </dt>
              <dd>The window has closed. A correction is a new linked entry, never an edit.</dd>
            </div>
          </dl>
        </div>
      </RouteSection>

      <RouteSection id="settle-up" title="Settle up with fewer payments">
        <p className="lead">
          Each flat picks its own settlement day. Netting and simplifying are always shown in full,
          and nobody’s creditor changes without their agreement.
        </p>
        <SettleUp />
      </RouteSection>

      <RouteSection
        id="money"
        title="FlatMate keeps the record. It never touches the money."
        tone="sign"
      >
        <div className={styles.compare}>
          <div>
            <h3 className={styles.compareTitle}>What FlatMate does</h3>
            <ul className={styles.compareList}>
              {does.map((item) => (
                <li key={item}>
                  <Check size={22} className={styles.iconYes} />
                  {item}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className={styles.compareTitle}>What it never does</h3>
            <ul className={styles.compareList}>
              {never.map((item) => (
                <li key={item}>
                  <Cross size={22} className={styles.iconNo} />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </RouteSection>

      <RouteSection id="features" title="Everything a shared flat runs on">
        <div className={styles.lines}>
          {lines.map((line) => (
            <div
              key={line.name}
              className={styles.lineGuide}
              style={{
                ['--line-color' as string]: `var(--${line.color})`,
                ['--line-ink' as string]: `var(--${line.color}-ink)`,
              }}
            >
              <h3 className={styles.lineName}>{line.name}</h3>
              <ol className={styles.lineStops}>
                {line.stops.map((stop) => (
                  <li key={stop}>{stop}</li>
                ))}
              </ol>
            </div>
          ))}
        </div>
        <p className={styles.alsoRuns}>
          It also works offline, updates live while your flatmates add things, and sends
          notifications that never show names, amounts or account numbers.
        </p>
        <Link href="/features" className={styles.textLink}>
          See every feature
          <ArrowRight size={18} />
        </Link>
      </RouteSection>

      <RouteSection id="open-source" title="Open source, and yours to run">
        <div className={styles.split}>
          <p className={styles.prose}>
            FlatMate is released under the {site.licence} licence. Read every line of it, report a
            problem, or run your own copy on your own Cloudflare account. The rules that keep
            balances honest live in the server code, where you can read them too.
          </p>
          <div className={styles.heroActions}>
            <a href={site.sourceUrl} className={styles.secondary}>
              <Code size={18} />
              View the source
            </a>
            <a href={site.issuesUrl} className={styles.secondary}>
              Report an issue
            </a>
          </div>
        </div>
      </RouteSection>

      <RouteSection id="get-the-app" title="Coming soon to your phone" terminus>
        <p className="lead">
          FlatMate is being prepared for Google Play first, then the App Store, from the same app.
          The store links appear here the day each one goes live.
        </p>
        <StoreSigns size="lg" />
        <p className={styles.note}>
          Want to know when? Watch the <a href={site.sourceUrl}>repository on GitHub</a> for the
          release, or write to <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>.
        </p>
      </RouteSection>
    </>
  );
}
