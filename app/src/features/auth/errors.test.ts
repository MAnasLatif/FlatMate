import { AuthError } from './api';
import { authErrorMessage, isEmailNotConfirmed } from './errors';

jest.mock('@/lib/auth-client', () => ({ authClient: {}, sessionCookie: async () => '' }));

describe('authErrorMessage', () => {
  it('explains a known error code', () => {
    expect(authErrorMessage(new AuthError('INVALID_EMAIL_OR_PASSWORD', 401))).toBe(
      'The email or password is incorrect.',
    );
    expect(authErrorMessage(new AuthError('INVALID_OTP', 400))).toMatch(/incorrect or has expired/);
  });

  it('explains a rate limit by its status', () => {
    expect(authErrorMessage(new AuthError('UNKNOWN', 429))).toMatch(/Too many attempts/);
  });

  it('reports a network failure as a connection problem', () => {
    expect(authErrorMessage(new TypeError('Network request failed'))).toMatch(
      /check your connection/i,
    );
  });

  it('never shows the server message for an unknown code', () => {
    expect(authErrorMessage(new AuthError('internal detail: relation "x"', 500))).toBe(
      'Something went wrong. Please try again.',
    );
    expect(authErrorMessage(undefined)).toBe('Something went wrong. Please try again.');
  });
});

describe('isEmailNotConfirmed', () => {
  it('recognises an unconfirmed email', () => {
    expect(isEmailNotConfirmed(new AuthError('EMAIL_NOT_VERIFIED', 403))).toBe(true);
    expect(isEmailNotConfirmed(new AuthError('INVALID_EMAIL_OR_PASSWORD', 401))).toBe(false);
  });
});
