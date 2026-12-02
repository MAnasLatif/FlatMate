import { router, useLocalSearchParams } from 'expo-router';
import { Button } from 'heroui-native';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FormAlert } from '@/components/form/form-alert';
import { PrivateImageView } from '@/components/private-image';
import { getEnv } from '@/lib/env';

/** A receipt, a payment proof or a piece of dispute evidence at full size. */
export default function PhotoScreen() {
  const { url } = useLocalSearchParams<{ url?: string }>();
  const insets = useSafeAreaInsets();
  // Only FlatMate's own signed links open here, never an address from elsewhere.
  const isValid =
    typeof url === 'string' && url.startsWith(`${getEnv().EXPO_PUBLIC_API_URL}/files/`);

  return (
    <View className="flex-1 gap-4 bg-background p-4" style={{ paddingBottom: insets.bottom + 16 }}>
      {isValid ? (
        <PrivateImageView url={url} />
      ) : (
        <>
          <FormAlert message="This photo link is incomplete." />
          <Button variant="secondary" onPress={() => router.back()}>
            Go back
          </Button>
        </>
      )}
    </View>
  );
}
