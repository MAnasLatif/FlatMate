import { ApiError } from '@/lib/api';

import { confirmBothCodes, EmailChangeCodeError } from './email-change';

jest.mock('@/lib/auth-client', () => ({ authClient: {}, sessionCookie: async () => '' }));

const codes = { new: '111111', current: '222222' };

describe('confirmBothCodes', () => {
  it('sends both codes together with the new address', async () => {
    const confirm = jest.fn().mockResolvedValue(undefined);
    await confirmBothCodes({ newEmail: 'new@example.com', codes, confirm });
    expect(confirm).toHaveBeenCalledWith('new@example.com', codes);
  });

  it.each([
    ['invalid_current_code', 'current'],
    ['invalid_new_code', 'new'],
  ] as const)('says the %s came from the %s address', async (code, side) => {
    const rejected = new ApiError(code, 422);
    const confirm = jest.fn().mockRejectedValue(rejected);
    await expect(confirmBothCodes({ newEmail: 'new@example.com', codes, confirm })).rejects.toEqual(
      new EmailChangeCodeError(side, rejected),
    );
  });

  it('passes on other failures as they are', async () => {
    const offline = new Error('Network request failed');
    const confirm = jest.fn().mockRejectedValue(offline);
    await expect(confirmBothCodes({ newEmail: 'new@example.com', codes, confirm })).rejects.toBe(
      offline,
    );
  });
});
