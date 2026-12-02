import { env } from 'cloudflare:workers';

import type { OtpType } from '../auth/options.ts';

const subjects: Record<OtpType, string> = {
  'sign-in': 'Your FlatMate sign-in code',
  'email-verification': 'Confirm your email for FlatMate',
  'forget-password': 'Reset your FlatMate password',
  'change-email': 'Confirm your new email for FlatMate',
};

/** Sends a 6-digit code through Cloudflare Email Service. The code is the only personal detail in it. */
export async function sendCodeEmail(to: string, code: string, type: OtpType): Promise<void> {
  const text = `Your FlatMate code is ${code}. It expires in 10 minutes. If you didn't ask for it, ignore this email.`;
  await env.EMAIL.send({
    to,
    from: env.EMAIL_FROM,
    subject: subjects[type],
    text,
    html: `<p>Your FlatMate code is</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>It expires in 10 minutes. If you didn't ask for it, ignore this email.</p>`,
  });
}

/** Names typed by users go into a header, so they lose line breaks and stay short. */
const oneLine = (value: string, maxLength = 80) =>
  value
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLength);

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char,
  );

/** Emails a join code to someone an admin invites (SRS FR-02.4). */
export async function sendInviteEmail(
  to: string,
  invite: { code: string; apartmentName: string; inviterName: string | null },
): Promise<void> {
  const apartment = oneLine(invite.apartmentName);
  const inviter = invite.inviterName ? oneLine(invite.inviterName) : null;
  const lines = [
    `${inviter ?? 'An admin'} invited you to share ${apartment} on FlatMate, the app flatmates use to split shared costs.`,
    '',
    `Your join code: ${invite.code}`,
    '',
    '1. Install FlatMate and sign in.',
    '2. Choose Join by code and enter the code.',
    `3. An admin of ${apartment} lets you in.`,
    '',
    'If you were not expecting this email, you can ignore it.',
  ];
  await env.EMAIL.send({
    to,
    from: env.EMAIL_FROM,
    subject: inviter
      ? `${inviter} invited you to ${apartment} on FlatMate`
      : `You're invited to ${apartment} on FlatMate`,
    text: lines.join('\n'),
    html: lines
      .filter((line) => line !== '')
      .map((line) => `<p>${escapeHtml(line)}</p>`)
      .join(''),
  });
}
