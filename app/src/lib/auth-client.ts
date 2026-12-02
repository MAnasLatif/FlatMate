import { expoClient } from '@better-auth/expo/client';
import { emailOTPClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import * as SecureStore from 'expo-secure-store';

import { getEnv } from './env';

/**
 * The Better Auth client. The session cookie lives in SecureStore (the
 * keychain), and every API request sends it; nothing else stores it.
 */
export const authClient = createAuthClient({
  baseURL: getEnv().EXPO_PUBLIC_API_URL,
  plugins: [
    expoClient({ scheme: 'flatmate', storagePrefix: 'flatmate', storage: SecureStore }),
    emailOTPClient(),
  ],
});

/** The cookie header that proves who is signed in, or an empty string. */
export function sessionCookie(): Promise<string> {
  return authClient.getCookie();
}
