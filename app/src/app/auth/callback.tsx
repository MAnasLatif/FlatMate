import { router } from 'expo-router';
import { Spinner } from 'heroui-native';
import { useEffect } from 'react';
import { View } from 'react-native';

import { authClient } from '@/lib/auth-client';

/**
 * Landing route for flatmate://auth/callback. Google sign-in finishes inside
 * the browser session, where Better Auth stores the session; if the system
 * delivers the redirect to the app instead, the session is read again here.
 */
export default function AuthCallbackScreen() {
  useEffect(() => {
    void authClient.getSession().finally(() => router.replace('/'));
  }, []);

  return (
    <View className="flex-1 items-center justify-center gap-4 bg-background px-6">
      <Spinner accessibilityLabel="Signing you in" />
    </View>
  );
}
