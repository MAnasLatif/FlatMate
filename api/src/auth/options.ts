import { expo } from '@better-auth/expo';
import type { BetterAuthOptions } from 'better-auth';
import { bearer, emailOTP } from 'better-auth/plugins';

export type OtpType = 'sign-in' | 'email-verification' | 'forget-password' | 'change-email';

export type AuthDeps = {
  database: BetterAuthOptions['database'];
  secret: string;
  baseURL: string;
  appScheme: string;
  google?: { clientId: string; clientSecret: string };
  /** Sends a 6-digit code. Never awaited by the auth flow, so a slow mail server cannot block sign-in. */
  sendCode: (email: string, code: string, type: OtpType) => Promise<void>;
  /** Runs work after the response, such as sending email (ctx.waitUntil in a Worker). */
  background?: (promise: Promise<unknown>) => void;
};

/**
 * The auth rules (SRS FR-01.1): email and password with 6-digit codes to
 * confirm sign-up, password reset and email change; Google sign-in; sessions
 * the mobile app keeps in SecureStore. Shared by the Worker and the schema script.
 */
export function authOptions(deps: AuthDeps) {
  return {
    database: deps.database,
    secret: deps.secret,
    baseURL: deps.baseURL,
    basePath: '/api/auth',
    trustedOrigins: [`${deps.appScheme}://`],
    user: {
      additionalFields: {
        // Profile photo in R2 under the user's own folder; null when there is none.
        avatarPath: { type: 'string', required: false, input: false },
      },
      changeEmail: { enabled: true },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
    },
    emailVerification: { autoSignInAfterVerification: true },
    socialProviders: deps.google
      ? { google: { clientId: deps.google.clientId, clientSecret: deps.google.clientSecret } }
      : {},
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
    },
    advanced: {
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
      ...(deps.background ? { backgroundTasks: { handler: deps.background } } : {}),
    },
    rateLimit: { enabled: true, storage: 'database' },
    plugins: [
      expo(),
      bearer(),
      emailOTP({
        otpLength: 6,
        expiresIn: 600,
        allowedAttempts: 5,
        sendVerificationOnSignUp: true,
        overrideDefaultEmailVerification: true,
        storeOTP: 'hashed',
        // A new address is confirmed with a code sent to it before it replaces the old one.
        changeEmail: { enabled: true },
        async sendVerificationOTP({ email, otp, type }) {
          const sending = deps.sendCode(email, otp, type as OtpType);
          if (deps.background) deps.background(sending);
          else await sending;
        },
      }),
    ],
  } satisfies BetterAuthOptions;
}
