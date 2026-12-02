import type { Metadata } from 'next';
import Link from 'next/link';

import { DocPage, type DocSection } from '@/components/doc-page';
import { policiesUpdated, site } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Privacy policy',
  description:
    'What the FlatMate app and website collect, who can see it, which services process it, and how to have it deleted.',
  alternates: { canonical: '/privacy' },
};

const mail = <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>;

const sections: DocSection[] = [
  {
    id: 'who',
    title: 'Who we are',
    body: (
      <>
        <p>
          FlatMate is published by {site.publisher}. In this policy “we” means {site.publisher}, and
          “FlatMate” means the FlatMate mobile app, the service behind it, and this website.
        </p>
        <p>Questions about your data go to {mail}.</p>
      </>
    ),
  },
  {
    id: 'collect',
    title: 'What we collect',
    body: (
      <>
        <p>We collect only what the app needs to keep your flat’s records.</p>
        <table>
          <thead>
            <tr>
              <th scope="col">Data</th>
              <th scope="col">Why</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                Your email address and password, or your Google account’s email if you sign in with
                Google
              </td>
              <td>
                To create your account and sign you in. Passwords are stored only as secure hashes.
              </td>
            </tr>
            <tr>
              <td>Your display name and, if you add one, a profile photo</td>
              <td>So your flatmates know who you are.</td>
            </tr>
            <tr>
              <td>
                Your flats’ records: expenses, splits, payments, disputes, deposits, inventory,
                rooms, budgets, and the apartment’s name and optional location
              </td>
              <td>This is what FlatMate is for: keeping the shared record your flat relies on.</td>
            </tr>
            <tr>
              <td>Photos you attach: receipts, payment proof and dispute evidence</td>
              <td>To back up an expense, a payment or an objection.</td>
            </tr>
            <tr>
              <td>Receiving accounts you add: a bank or wallet name, account title and number</td>
              <td>
                So flatmates you choose know where to pay you. FlatMate never uses them to move
                money.
              </td>
            </tr>
            <tr>
              <td>A push token for your phone, and your notification settings</td>
              <td>To send the notifications you turned on.</td>
            </tr>
          </tbody>
        </table>
        <p>
          When an admin emails a join code, the address is used to send that one email and is not
          stored. We keep only a one-way hash of it, to limit how many invites can be sent.
        </p>
      </>
    ),
  },
  {
    id: 'not-collect',
    title: 'What we don’t collect',
    body: (
      <ul>
        <li>No bank or wallet passwords, PINs or one-time codes. FlatMate never asks for them.</li>
        <li>No advertising identifiers, and no analytics or tracking tools in the app.</li>
        <li>
          No location from your phone. An apartment’s location is only the text an admin types in.
        </li>
        <li>No contacts, and nothing from other apps.</li>
        <li>This website sets no cookies and runs no analytics.</li>
      </ul>
    ),
  },
  {
    id: 'see',
    title: 'Who can see what',
    body: (
      <>
        <p>Each apartment is separate. Nothing from one apartment is shown in another.</p>
        <ul>
          <li>
            Current members of an apartment see its expenses and the names and photos of its
            members.
          </li>
          <li>
            A payment is visible only to the person who paid, the person paid, and the apartment’s
            admins.
          </li>
          <li>
            A receiving account is private until you share it with an apartment. Members then see it
            masked until they choose to reveal the number.
          </li>
          <li>If you leave an apartment, you keep access only to the records you were part of.</li>
          <li>
            Notifications never contain names, amounts or account details, because they can appear
            on a locked screen.
          </li>
        </ul>
        <p>These rules are enforced by the database itself, not only by what the app shows.</p>
      </>
    ),
  },
  {
    id: 'processors',
    title: 'Services that process your data',
    body: (
      <>
        <p>
          We use a small number of providers to run FlatMate. They process data only to provide
          their service to us.
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">Provider</th>
              <th scope="col">What it does</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Supabase</td>
              <td>
                Hosts the database, sign-in and photo storage, in its Singapore region. Photos are
                kept in private storage and shown only through short-lived links.
              </td>
            </tr>
            <tr>
              <td>
                Expo, with Google Firebase Cloud Messaging and Apple Push Notification service
              </td>
              <td>Delivers push notifications to your phone.</td>
            </tr>
            <tr>
              <td>Google</td>
              <td>Signs you in, if you choose Continue with Google.</td>
            </tr>
            <tr>
              <td>Resend</td>
              <td>Sends join-code emails when an admin invites someone by email.</td>
            </tr>
            <tr>
              <td>Vercel</td>
              <td>
                Hosts this website. Like any web server, it records basic request logs such as IP
                addresses.
              </td>
            </tr>
          </tbody>
        </table>
        <p>
          We do not sell your data, share it for advertising, or give it to anyone else unless the
          law requires it.
        </p>
      </>
    ),
  },
  {
    id: 'retention',
    title: 'How long we keep it',
    body: (
      <>
        <p>We keep your account details for as long as you have an account.</p>
        <p>
          Shared financial records are different: your flatmates’ balances are worked out from them,
          so they are never edited or removed on their own. If you leave an apartment, the records
          you were part of stay with it. If you delete your account, your personal details are
          removed and those records are kept without your name or contact details.
        </p>
        <p>
          PDF statements are made on your phone and are not stored on our servers. Request logs on
          this website are kept for a short time by Vercel and then deleted.
        </p>
      </>
    ),
  },
  {
    id: 'security',
    title: 'Security',
    body: (
      <p>
        Data travels over encrypted connections and is encrypted at rest by our hosting provider.
        Access is checked by the database for every request, so a member cannot read another
        apartment’s data even by calling the service directly. No system is perfectly secure; if you
        find a problem, please tell us at {mail}.
      </p>
    ),
  },
  {
    id: 'rights',
    title: 'Your choices and rights',
    body: (
      <>
        <ul>
          <li>
            You can see and change your name, photo, email, password, receiving accounts and
            notification settings in the app.
          </li>
          <li>You can leave any apartment from the app.</li>
          <li>
            You can ask for a copy of your data, a correction, or deletion of your account by
            writing to {mail}. See <Link href="/delete-account">how to delete your account</Link>.
          </li>
        </ul>
        <p>
          Depending on where you live, you may have further rights under data-protection law,
          including complaining to your local regulator. We will help with any request we can.
        </p>
      </>
    ),
  },
  {
    id: 'children',
    title: 'Children',
    body: (
      <p>
        FlatMate is not meant for children under 13, and we do not knowingly collect their data.
      </p>
    ),
  },
  {
    id: 'changes',
    title: 'Changes to this policy',
    body: (
      <p>
        If this policy changes, we will update the date at the top of this page and, for important
        changes, tell you in the app before they take effect.
      </p>
    ),
  },
  {
    id: 'contact',
    title: 'Contact',
    body: <p>Write to {mail} with any question about privacy or this policy.</p>,
  },
];

export default function PrivacyPage() {
  return (
    <DocPage
      title="Privacy policy"
      updated={policiesUpdated}
      lead={
        <p>
          FlatMate keeps the record of shared costs between people who share a flat. This page
          explains exactly what that record contains, who can see it, and how to have it removed.
        </p>
      }
      sections={sections}
    />
  );
}
