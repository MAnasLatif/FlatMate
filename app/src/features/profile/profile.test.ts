import { initialsOf } from './components/profile-avatar';
import { avatarUploadErrorMessage } from './errors';

jest.mock('@/lib/auth-client', () => ({ authClient: {}, sessionCookie: async () => '' }));

describe('initialsOf', () => {
  it.each([
    ['Anas Latif', 'AL'],
    ['zubair', 'ZU'],
    ['  Muhammad  Ajmal  Khan ', 'MK'],
    ['', ''],
    [null, ''],
  ])('turns %p into %p', (name, expected) => {
    expect(initialsOf(name)).toBe(expected);
  });
});

describe('avatarUploadErrorMessage', () => {
  it('explains a photo over the size limit', () => {
    expect(avatarUploadErrorMessage({ status: 413 })).toMatch(/under 5 MB/);
  });

  it('explains an unsupported file type', () => {
    expect(avatarUploadErrorMessage({ status: 415 })).toMatch(/JPEG, PNG or WebP/);
  });

  it('falls back to a general message', () => {
    expect(avatarUploadErrorMessage({ status: 500, message: 'internal' })).toBe(
      'Could not save your photo. Please try again.',
    );
  });
});
