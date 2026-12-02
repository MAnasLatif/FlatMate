import { env } from 'cloudflare:workers';

import type { OtpType } from '../auth/options.ts';

const subjects: Record<OtpType, string> = {
  'sign-in': 'Your FlatMate sign-in code',
  'email-verification': 'Confirm your email for FlatMate',
  'forget-password': 'Reset your FlatMate password',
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
