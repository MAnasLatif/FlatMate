/** Facts about the site and the product that more than one page uses. */
export const site = {
  name: 'FlatMate',
  /** The public address. Set NEXT_PUBLIC_SITE_URL to preview another deployment. */
  url: process.env.NEXT_PUBLIC_SITE_URL ?? 'https://flatmate.anaslatif.dev',
  tagline: 'Shared costs, drawn plainly.',
  description:
    'FlatMate is the open-source app for people who share a flat. Record shared costs, split them fairly, see who owes whom, raise disagreements and settle up each month. It never moves money.',
  publisher: 'anaslatif.dev',
  contactEmail: 'contact@anaslatif.dev',
  sourceUrl: 'https://github.com/MAnasLatif/FlatMate',
  issuesUrl: 'https://github.com/MAnasLatif/FlatMate/issues',
  licence: 'MIT',
  /** Store listings. Both stay null until the app is published, and the site says "coming soon". */
  stores: {
    googlePlay: null as string | null,
    appStore: null as string | null,
  },
} as const;

/** The date the policies last changed, shown on each and kept in one place. */
export const policiesUpdated = '2026-12-02';
