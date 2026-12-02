import type { Metadata } from 'next';
import Link from 'next/link';

import { DocPage, type DocSection } from '@/components/doc-page';
import { policiesUpdated, site } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Terms of use',
  description:
    'The terms for using the FlatMate app and service: what FlatMate is, what it is not, and how accounts work.',
  alternates: { canonical: '/terms' },
};

const mail = <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>;

const sections: DocSection[] = [
  {
    id: 'agreement',
    title: 'Agreeing to these terms',
    body: (
      <p>
        These terms apply when you use the FlatMate app and the service published by{' '}
        {site.publisher}. By creating an account you agree to them. If you don’t agree, please don’t
        use FlatMate. Our <Link href="/privacy">privacy policy</Link> explains how we handle your
        data.
      </p>
    ),
  },
  {
    id: 'what',
    title: 'What FlatMate is',
    body: (
      <>
        <p>
          FlatMate is a record-keeping tool for people who share a flat. It helps you record shared
          costs, split them, see balances, raise disagreements and record payments you make to each
          other.
        </p>
        <p>
          <strong>FlatMate is not a payment service, a bank or a financial adviser.</strong> It
          never holds, moves or sends money, and it never connects to a bank or wallet. When someone
          records a payment, that is their claim that they paid. FlatMate does not verify it, and
          “confirmed by app policy” means only that nobody objected in time.
        </p>
      </>
    ),
  },
  {
    id: 'accounts',
    title: 'Your account',
    body: (
      <ul>
        <li>Give accurate details, and use your own account. One account is for one person.</li>
        <li>Keep your password safe. You are responsible for what is done with your account.</li>
        <li>You must be old enough to agree to these terms where you live, and at least 13.</li>
      </ul>
    ),
  },
  {
    id: 'apartments',
    title: 'Apartments, admins and members',
    body: (
      <>
        <p>
          Each apartment is run by its own admins. Admins can approve or decline people who ask to
          join, remove members, change roles and settings, and decide a dispute between two other
          members when they can’t agree.
        </p>
        <p>
          The amounts in an apartment are between its members. FlatMate shows what was recorded and
          applies the apartment’s rules, but it does not decide who is right in a disagreement
          between flatmates, and it is not responsible for money owed or paid between them.
        </p>
      </>
    ),
  },
  {
    id: 'content',
    title: 'Your content',
    body: (
      <p>
        You own what you add to FlatMate: your records, photos and other content. You give us
        permission to store it and show it to the people the app shares it with, only so that
        FlatMate works. Shared records stay with your apartment after you leave, so your flatmates’
        balances stay explainable.
      </p>
    ),
  },
  {
    id: 'acceptable-use',
    title: 'Using FlatMate fairly',
    body: (
      <>
        <p>Please don’t:</p>
        <ul>
          <li>
            record costs or payments you know are false, or use FlatMate to harass or deceive
            anyone;
          </li>
          <li>upload content that is illegal or that you have no right to share;</li>
          <li>try to reach data that isn’t yours, break the service, or overload it;</li>
          <li>use FlatMate to run a business of collecting money from other people.</li>
        </ul>
        <p>We may suspend an account that breaks these terms or puts other people at risk.</p>
      </>
    ),
  },
  {
    id: 'open-source',
    title: 'Open source',
    body: (
      <p>
        FlatMate’s source code is available under the {site.licence} licence at{' '}
        <a href={site.sourceUrl}>github.com/MAnasLatif/FlatMate</a>. That licence governs the code.
        These terms govern the service we run. If you run your own copy, you are responsible for it
        and for your users.
      </p>
    ),
  },
  {
    id: 'availability',
    title: 'Availability and changes',
    body: (
      <p>
        We work to keep FlatMate available and your records safe, but we can’t promise it will
        always be available or free of errors. We may change or improve features over time.
      </p>
    ),
  },
  {
    id: 'liability',
    title: 'Responsibility',
    body: (
      <p>
        FlatMate is provided as it is. As far as the law allows, we are not liable for losses that
        come from how members use it, from amounts recorded or paid between members, or from the
        service being unavailable. Nothing in these terms limits rights you have that the law does
        not allow to be limited.
      </p>
    ),
  },
  {
    id: 'ending',
    title: 'Ending your use',
    body: (
      <p>
        You can stop using FlatMate at any time and ask us to{' '}
        <Link href="/delete-account">delete your account</Link>. Before you go, it helps your
        flatmates if you settle what you owe and, if you are an apartment’s last admin, appoint
        another.
      </p>
    ),
  },
  {
    id: 'changes',
    title: 'Changes to these terms',
    body: (
      <p>
        If these terms change, we will update the date at the top of this page and, for important
        changes, tell you in the app before they take effect. Continuing to use FlatMate after that
        means you accept the new terms.
      </p>
    ),
  },
  {
    id: 'contact',
    title: 'Contact',
    body: <p>Questions about these terms go to {mail}.</p>,
  },
];

export default function TermsPage() {
  return (
    <DocPage
      title="Terms of use"
      updated={policiesUpdated}
      lead={
        <p>
          The plain terms for using FlatMate: what it is, what it isn’t, and how accounts and
          apartments work.
        </p>
      }
      sections={sections}
    />
  );
}
