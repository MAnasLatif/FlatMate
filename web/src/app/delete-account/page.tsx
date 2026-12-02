import type { Metadata } from 'next';
import Link from 'next/link';

import { DocPage, type DocSection } from '@/components/doc-page';
import { site } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Delete your account',
  description: `How to delete your FlatMate account (published by ${site.publisher}), what is deleted, and what stays with your flat.`,
  alternates: { canonical: '/delete-account' },
};

const subject = 'Delete my FlatMate account';
const mailto = `mailto:${site.contactEmail}?subject=${encodeURIComponent(subject)}`;

const sections: DocSection[] = [
  {
    id: 'request',
    title: 'How to ask',
    body: (
      <>
        <ol>
          <li>
            Send an email to <a href={mailto}>{site.contactEmail}</a> from the address you sign in
            with.
          </li>
          <li>Use the subject “{subject}”. You don’t need to give a reason.</li>
          <li>We reply to confirm, then delete the account and email you when it is done.</li>
        </ol>
        <p>If you signed in with Google, send the email from that Google address.</p>
      </>
    ),
  },
  {
    id: 'deleted',
    title: 'What is deleted',
    body: (
      <ul>
        <li>Your email address, sign-in details and password</li>
        <li>Your name and profile photo</li>
        <li>Your receiving accounts (bank or wallet details)</li>
        <li>Your phone’s push tokens and your notification settings</li>
      </ul>
    ),
  },
  {
    id: 'kept',
    title: 'What stays with your flat',
    body: (
      <>
        <p>
          The expenses, payments and disputes you were part of stay in each apartment’s records,
          without your name or contact details. Your flatmates’ balances are worked out from those
          records, so removing them would change what other people owe each other.
        </p>
        <p>Photos you attached to those records stay with them for the same reason.</p>
      </>
    ),
  },
  {
    id: 'before',
    title: 'Before you ask',
    body: (
      <ul>
        <li>Settle what you owe, or agree with your flatmates how it will be settled.</li>
        <li>If you are an apartment’s last admin, make another member an admin first.</li>
        <li>
          Download any PDF statements you want to keep. They are made on your phone, so they are
          yours already.
        </li>
      </ul>
    ),
  },
  {
    id: 'in-app',
    title: 'Deleting from the app',
    body: (
      <p>
        Deleting your account from inside the app is on its way. Until then, the email above is the
        way to do it. Leaving an apartment, which you can already do in the app, does not delete
        your account.
      </p>
    ),
  },
];

export default function DeleteAccountPage() {
  return (
    <DocPage
      title="Delete your FlatMate account"
      lead={
        <p>
          FlatMate is published by {site.publisher}. You can ask us to delete your account and
          personal data at any time. For more on how we handle data, read the{' '}
          <Link href="/privacy">privacy policy</Link>.
        </p>
      }
      sections={sections}
    />
  );
}
