import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable } from 'react-native';

import { useIsOnline } from '@/lib/network';

import { LoadError, PendingSkeleton } from './query-states';

/**
 * Private photos come with a link the API signed for an hour; the record that
 * lists a photo brings a fresh one each time it loads.
 */

/** A small square of a private photo that opens it. */
export function PrivateImageThumbnail({
  url,
  label,
  onPress,
}: {
  url: string | null;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      className="size-24 overflow-hidden rounded-xl bg-default"
    >
      {url ? (
        <Image source={{ uri: url }} style={{ flex: 1 }} contentFit="cover" />
      ) : (
        <PendingSkeleton
          className="flex-1"
          accessibilityLabel="Loading photo"
          offlineText="Offline"
        />
      )}
    </Pressable>
  );
}

/** One private photo at full size, fitted to the space it is given. */
export function PrivateImageView({ url }: { url: string }) {
  const [imageFailed, setImageFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const isOnline = useIsOnline();

  // Links are never saved, so offline a photo cannot be fetched.
  if (!isOnline && imageFailed) {
    return (
      <PendingSkeleton
        className="flex-1 rounded-xl"
        accessibilityLabel="Loading photo"
        offlineText="Available when online"
      />
    );
  }
  if (imageFailed) {
    return (
      <LoadError
        message="Could not show the photo."
        onRetry={() => {
          setImageFailed(false);
          setAttempt((count) => count + 1);
        }}
      />
    );
  }
  return (
    <Image
      key={attempt}
      source={{ uri: url }}
      style={{ flex: 1 }}
      contentFit="contain"
      accessibilityLabel="Photo"
      onError={() => setImageFailed(true)}
    />
  );
}
