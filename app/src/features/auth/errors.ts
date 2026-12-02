import { isNetworkError } from '@/lib/errors';

/** Better Auth's and the API's error codes, as sentences (SRS FR-01.1). */
const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'The email or password is incorrect.',
  INVALID_PASSWORD: 'Your current password is incorrect.',
  EMAIL_NOT_VERIFIED: 'Confirm your email address first. Enter the code we sent you.',
  USER_ALREADY_EXISTS: 'An account with this email already exists. Sign in instead.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:
    'An account with this email already exists. Sign in instead.',
  PASSWORD_TOO_SHORT: 'Choose a stronger password with at least 8 characters.',
  PASSWORD_TOO_LONG: 'Choose a shorter password, up to 128 characters.',
  INVALID_OTP: 'This code is incorrect or has expired. Request a new one.',
  OTP_EXPIRED: 'This code is incorrect or has expired. Request a new one.',
  TOO_MANY_ATTEMPTS: 'Too many wrong codes. Request a new one.',
  invalid_current_code: 'This code is incorrect or has expired. Request new codes.',
  invalid_new_code: 'This code is incorrect or has expired. Request new codes.',
  same_email: 'This is already your email address.',
  SESSION_NOT_FRESH: 'For your security, sign in again before changing this.',
  INVALID_EMAIL: 'Enter a valid email address.',
};

const NETWORK_MESSAGE = 'Could not reach FlatMate. Check your connection and try again.';
const RATE_LIMITED_MESSAGE = 'Too many attempts. Wait a minute and try again.';
const FALLBACK_MESSAGE = 'Something went wrong. Please try again.';

function codeOf(error: unknown): string | undefined {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
  )
    return error.code;
  return undefined;
}

function statusOf(error: unknown): number | undefined {
  if (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof error.status === 'number'
  )
    return error.status;
  return undefined;
}

/**
 * Turns an auth error into a sentence for the user. Server messages are never
 * shown as-is, since they can expose internals.
 */
export function authErrorMessage(error: unknown): string {
  if (isNetworkError(error)) return NETWORK_MESSAGE;
  const code = codeOf(error);
  if (code && code in MESSAGES) return MESSAGES[code];
  if (statusOf(error) === 429) return RATE_LIMITED_MESSAGE;
  return FALLBACK_MESSAGE;
}

export function isEmailNotConfirmed(error: unknown): boolean {
  return codeOf(error) === 'EMAIL_NOT_VERIFIED';
}
