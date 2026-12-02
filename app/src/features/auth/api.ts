import { api } from '@/lib/api';
import { authClient } from '@/lib/auth-client';

/**
 * Signing in and managing the account through Better Auth on the FlatMate
 * API (SRS FR-01.1). Every confirmation is a 6-digit code sent by email.
 */

/** A Better Auth refusal as an Error whose code the auth screens map to a sentence. */
export class AuthError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
    this.name = 'AuthError';
  }
}

type Result<T> = {
  data: T | null;
  error: { code?: string; message?: string; status: number } | null;
};

function unwrap<T>(result: Result<T>): T {
  if (result.error) {
    throw new AuthError(
      result.error.code ?? result.error.message ?? 'UNKNOWN',
      result.error.status,
    );
  }
  return result.data as T;
}

export type SignUpResult = { needsEmailConfirmation: boolean };

export async function signUpWithEmail(input: {
  displayName: string;
  email: string;
  password: string;
}): Promise<SignUpResult> {
  const data = unwrap(
    await authClient.signUp.email({
      name: input.displayName,
      email: input.email,
      password: input.password,
    }),
  );
  // Without a session the email still needs its code.
  return { needsEmailConfirmation: !data.token };
}

/** Confirms the sign-up code; a confirmed email signs the person in. */
export async function confirmEmailWithCode(email: string, code: string): Promise<void> {
  unwrap(await authClient.emailOtp.verifyEmail({ email, otp: code }));
}

export async function resendConfirmationCode(email: string): Promise<void> {
  unwrap(await authClient.emailOtp.sendVerificationOtp({ email, type: 'email-verification' }));
}

export async function signInWithEmail(email: string, password: string): Promise<void> {
  unwrap(await authClient.signIn.email({ email, password }));
}

export async function signOut(): Promise<void> {
  unwrap(await authClient.signOut());
}

export async function requestPasswordReset(email: string): Promise<void> {
  unwrap(await authClient.emailOtp.requestPasswordReset({ email }));
}

/**
 * Sets a new password with the code from the reset email, then signs in with
 * it. Every other session of the account ends.
 */
export async function resetPasswordWithCode(
  email: string,
  code: string,
  password: string,
): Promise<void> {
  unwrap(await authClient.emailOtp.resetPassword({ email, otp: code, password }));
  await signInWithEmail(email, password);
}

/** Changes the password of the signed-in user; the current one proves it is them. */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  unwrap(
    await authClient.changePassword({ currentPassword, newPassword, revokeOtherSessions: true }),
  );
}

/** Sends a code to the current address and one to the new address. */
export async function requestEmailChange(newEmail: string): Promise<void> {
  await api('POST', '/v1/me/email-change', { body: { newEmail } });
}

export async function resendEmailChangeCodes(newEmail: string): Promise<void> {
  await requestEmailChange(newEmail);
}

/** Changes the email once both codes are right; `invalid_current_code` or `invalid_new_code` says which was not. */
export async function confirmEmailChange(
  newEmail: string,
  codes: { current: string; new: string },
): Promise<void> {
  await api('POST', '/v1/me/email-change/confirm', {
    body: { newEmail, currentCode: codes.current, newCode: codes.new },
  });
}

/**
 * Google sign-in in the system browser. Better Auth opens Google and returns
 * to the app with the session; a closed browser returns 'cancelled'.
 */
export async function signInWithGoogle(): Promise<'signed-in' | 'cancelled'> {
  const result = await authClient.signIn.social({ provider: 'google', callbackURL: '/' });
  if (result.error) {
    throw new AuthError(
      result.error.code ?? result.error.message ?? 'UNKNOWN',
      result.error.status,
    );
  }
  const session = await authClient.getSession();
  return session.data ? 'signed-in' : 'cancelled';
}
