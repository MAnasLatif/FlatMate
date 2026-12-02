import { auth } from '../auth/auth.ts';
import { AppError } from '../lib/errors.ts';

/**
 * Changing email needs a code from both the current and the new address
 * (SRS FR-01.1). Both codes are sent together and checked together; Better
 * Auth's own change-email endpoints are closed to clients (see index.ts), so
 * this is the only way in.
 */

export async function requestEmailChange(headers: Headers, currentEmail: string, newEmail: string) {
  const email = newEmail.trim().toLowerCase();
  if (email === currentEmail.toLowerCase()) throw new AppError('same_email', 422);
  const api = auth().api;
  await api.sendVerificationOTP({ body: { email: currentEmail, type: 'email-verification' } });
  await api.requestEmailChangeEmailOTP({ body: { newEmail: email }, headers });
}

export async function confirmEmailChange(
  headers: Headers,
  currentEmail: string,
  input: { newEmail: string; currentCode: string; newCode: string },
) {
  const api = auth().api;
  try {
    await api.checkVerificationOTP({
      body: { email: currentEmail, type: 'email-verification', otp: input.currentCode },
    });
  } catch {
    throw new AppError('invalid_current_code', 422);
  }
  try {
    await api.changeEmailEmailOTP({
      body: { newEmail: input.newEmail.trim().toLowerCase(), otp: input.newCode },
      headers,
    });
  } catch {
    throw new AppError('invalid_new_code', 422);
  }
}
