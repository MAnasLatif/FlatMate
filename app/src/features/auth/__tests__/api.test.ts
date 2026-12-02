import { api } from '@/lib/api';

import {
  AuthError,
  changePassword,
  confirmEmailChange,
  requestEmailChange,
  resendConfirmationCode,
  resetPasswordWithCode,
  signUpWithEmail,
} from '../api';

const ok = <T>(data: T) => ({ data, error: null });

const mockClient = {
  signUp: { email: jest.fn(async (..._args: unknown[]) => ok({ token: null })) },
  signIn: { email: jest.fn(async (..._args: unknown[]) => ok({ token: 't' })) },
  emailOtp: {
    sendVerificationOtp: jest.fn(async (..._args: unknown[]) => ok({ success: true })),
    resetPassword: jest.fn(async (..._args: unknown[]) => ok({ success: true })),
  },
  changePassword: jest.fn(async (..._args: unknown[]) => ok({})),
};

jest.mock('@/lib/auth-client', () => ({
  authClient: {
    signUp: { email: (...args: unknown[]) => mockClient.signUp.email(...args) },
    signIn: { email: (...args: unknown[]) => mockClient.signIn.email(...args) },
    emailOtp: {
      sendVerificationOtp: (...args: unknown[]) => mockClient.emailOtp.sendVerificationOtp(...args),
      resetPassword: (...args: unknown[]) => mockClient.emailOtp.resetPassword(...args),
    },
    changePassword: (...args: unknown[]) => mockClient.changePassword(...args),
  },
  sessionCookie: async () => '',
}));
jest.mock('@/lib/api', () => ({
  ...jest.requireActual('@/lib/api'),
  api: jest.fn(async () => undefined),
}));

beforeEach(() => jest.clearAllMocks());

describe('signing up', () => {
  it('sends the name and waits for the code when there is no session yet', async () => {
    const result = await signUpWithEmail({
      displayName: 'Anas',
      email: 'anas@example.test',
      password: 'secret123',
    });
    expect(mockClient.signUp.email).toHaveBeenCalledWith({
      name: 'Anas',
      email: 'anas@example.test',
      password: 'secret123',
    });
    expect(result).toEqual({ needsEmailConfirmation: true });
  });

  it('sends a new confirmation code', async () => {
    await resendConfirmationCode('anas@example.test');
    expect(mockClient.emailOtp.sendVerificationOtp).toHaveBeenCalledWith({
      email: 'anas@example.test',
      type: 'email-verification',
    });
  });

  it('turns a refusal into an error with its code', async () => {
    mockClient.signUp.email.mockResolvedValueOnce({
      data: null,
      error: { code: 'USER_ALREADY_EXISTS', status: 422 },
    } as never);
    await expect(
      signUpWithEmail({ displayName: 'A', email: 'a@example.test', password: 'secret123' }),
    ).rejects.toEqual(new AuthError('USER_ALREADY_EXISTS', 422));
  });
});

describe('passwords', () => {
  it('resets with the code, then signs in with the new password', async () => {
    await resetPasswordWithCode('anas@example.test', '123456', 'new-secret-1');
    expect(mockClient.emailOtp.resetPassword).toHaveBeenCalledWith({
      email: 'anas@example.test',
      otp: '123456',
      password: 'new-secret-1',
    });
    expect(mockClient.signIn.email).toHaveBeenCalledWith({
      email: 'anas@example.test',
      password: 'new-secret-1',
    });
  });

  it('changes the password with the current one, ending other sessions', async () => {
    await changePassword('old-secret', 'new-secret-1');
    expect(mockClient.changePassword).toHaveBeenCalledWith({
      currentPassword: 'old-secret',
      newPassword: 'new-secret-1',
      revokeOtherSessions: true,
    });
  });
});

describe('changing email', () => {
  it('asks the API to send codes to both addresses', async () => {
    await requestEmailChange('new@example.test');
    expect(api).toHaveBeenCalledWith('POST', '/v1/me/email-change', {
      body: { newEmail: 'new@example.test' },
    });
  });

  it('confirms both codes together', async () => {
    await confirmEmailChange('new@example.test', { current: '111111', new: '222222' });
    expect(api).toHaveBeenCalledWith('POST', '/v1/me/email-change/confirm', {
      body: { newEmail: 'new@example.test', currentCode: '111111', newCode: '222222' },
    });
  });
});
