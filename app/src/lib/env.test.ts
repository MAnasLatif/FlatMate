import { parseEnv } from './env';

const valid = { EXPO_PUBLIC_API_URL: 'https://api.example.test' };

describe('parseEnv', () => {
  it('returns the configuration when every variable is valid', () => {
    expect(parseEnv(valid)).toEqual({ ...valid, EXPO_PUBLIC_AUTH_GOOGLE_ENABLED: false });
  });

  it('drops a trailing slash from the API address', () => {
    expect(parseEnv({ EXPO_PUBLIC_API_URL: 'https://api.example.test/' }).EXPO_PUBLIC_API_URL).toBe(
      'https://api.example.test',
    );
  });

  it('turns on Google sign-in only for the exact value "true"', () => {
    expect(
      parseEnv({ ...valid, EXPO_PUBLIC_AUTH_GOOGLE_ENABLED: 'true' })
        .EXPO_PUBLIC_AUTH_GOOGLE_ENABLED,
    ).toBe(true);
    expect(() => parseEnv({ ...valid, EXPO_PUBLIC_AUTH_GOOGLE_ENABLED: 'yes' })).toThrow(
      /EXPO_PUBLIC_AUTH_GOOGLE_ENABLED/,
    );
  });

  it('names a missing variable', () => {
    expect(() => parseEnv({})).toThrow(/EXPO_PUBLIC_API_URL/);
  });

  it('rejects an address that is not a URL, without printing it', () => {
    const secret = 'do-not-print-me';
    let message = '';
    try {
      parseEnv({ EXPO_PUBLIC_API_URL: secret });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('EXPO_PUBLIC_API_URL');
    expect(message).not.toContain(secret);
  });
});
