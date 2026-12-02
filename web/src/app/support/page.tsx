import type { Metadata } from 'next';
import Link from 'next/link';

import { DocPage, type DocSection } from '@/components/doc-page';
import { site } from '@/lib/site';

import styles from './support.module.css';

export const metadata: Metadata = {
  title: 'Support',
  description: 'Answers to common questions about FlatMate, and how to reach us.',
  alternates: { canonical: '/support' },
};

const faqs: { question: string; answer: React.ReactNode }[] = [
  {
    question: 'Does FlatMate move money between us?',
    answer: (
      <p>
        No. You pay each other however you already do, by bank transfer, wallet or cash, and record
        it in FlatMate. The person you paid can object if it never arrived. FlatMate never holds
        money and never connects to a bank.
      </p>
    ),
  },
  {
    question: 'Does everyone have to approve each expense?',
    answer: (
      <p>
        No. Expenses are accepted by default. Anyone an expense affects can object within the
        apartment’s window, seven days unless your flat changes it, and that opens a dispute on that
        one expense.
      </p>
    ),
  },
  {
    question: 'What do provisional, disputed and final mean?',
    answer: (
      <p>
        Provisional: still inside its objection window. Disputed: held by an open dispute and not
        payable yet. Final: the window has closed. A final record is never edited; corrections are
        new entries linked to it.
      </p>
    ),
  },
  {
    question: 'How do I join my flat?',
    answer: (
      <p>
        Ask an admin of your apartment for its join code, enter it in the app, and wait for an admin
        to let you in. Admins can also email the code to you.
      </p>
    ),
  },
  {
    question: 'Can I be in more than one flat?',
    answer: (
      <p>
        Yes. Each apartment has its own members, currency, settlement day and balances, kept fully
        separate.
      </p>
    ),
  },
  {
    question: 'Which currencies does it support?',
    answer: (
      <p>
        Every currency in circulation. Each apartment uses one currency, chosen when it is created.
        FlatMate does not convert between currencies.
      </p>
    ),
  },
  {
    question: 'Can my flatmates see my bank details?',
    answer: (
      <p>
        Only if you share them. Receiving accounts are private until you share one with an
        apartment, and even then the number stays masked until someone chooses to reveal it.
      </p>
    ),
  },
  {
    question: 'Does it work without internet?',
    answer: (
      <p>
        Yes, for reading what was already loaded and for adding expenses, which send themselves when
        you are back online. Everything else needs a connection.
      </p>
    ),
  },
  {
    question: 'Is there an iPhone version?',
    answer: (
      <p>
        FlatMate comes to Android first. The iPhone version is built from the same app and follows.
      </p>
    ),
  },
  {
    question: 'How do I delete my account?',
    answer: (
      <p>
        See <Link href="/delete-account">deleting your account</Link> for the steps and what happens
        to shared records.
      </p>
    ),
  },
  {
    question: 'Can I run my own copy?',
    answer: (
      <p>
        Yes. FlatMate is open source under the {site.licence} licence. The{' '}
        <a href={site.sourceUrl}>repository</a> explains how to run it with your own Supabase
        project.
      </p>
    ),
  },
];

const sections: DocSection[] = [
  {
    id: 'contact',
    title: 'Contact us',
    body: (
      <>
        <p>
          Email <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>. Tell us which phone
          you use and what you expected to happen. Please don’t send passwords or full account
          numbers.
        </p>
      </>
    ),
  },
  {
    id: 'questions',
    title: 'Common questions',
    body: (
      <div className={styles.faqs}>
        {faqs.map((faq) => (
          <details key={faq.question} className={styles.faq}>
            <summary>{faq.question}</summary>
            <div className={styles.answer}>{faq.answer}</div>
          </details>
        ))}
      </div>
    ),
  },
  {
    id: 'bugs',
    title: 'Report a bug or suggest a feature',
    body: (
      <p>
        FlatMate is developed in the open. Open an issue on <a href={site.issuesUrl}>GitHub</a>, or
        email us if you would rather not.
      </p>
    ),
  },
];

export default function SupportPage() {
  return (
    <DocPage
      title="Support"
      lead={
        <p>
          Answers to the questions people ask most, and how to reach a person when they don’t cover
          yours.
        </p>
      }
      sections={sections}
    />
  );
}
