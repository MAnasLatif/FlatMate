import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { signOut } from '@/features/auth/api';
import { unregisterThisDevice } from '@/features/notifications/push';

import {
  fetchDisplayNames,
  fetchProfile,
  type PickedImage,
  removeAvatar,
  updateDisplayName,
  uploadAvatar,
} from './api';

export const profileKeys = {
  profile: (userId: string) => ['profile', userId] as const,
  names: (userIds: string[]) => ['profile-names', [...userIds].sort().join(',')] as const,
};

/** Names for people who may not be listed as current members, such as after someone left. */
export function useDisplayNames(userIds: string[]) {
  return useQuery({
    queryKey: profileKeys.names(userIds),
    queryFn: () => fetchDisplayNames(userIds),
    enabled: userIds.length > 0,
  });
}

export function useProfile(userId: string) {
  return useQuery({
    queryKey: profileKeys.profile(userId),
    queryFn: () => fetchProfile(),
  });
}

export function useUpdateDisplayName(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (displayName: string) => updateDisplayName(displayName),
    // Autosave can send a second name while the first is in flight; running
    // them one after another means the last name typed is the one kept.
    scope: { id: `display-name:${userId}` },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: profileKeys.profile(userId) }),
  });
}

export function useUploadAvatar(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (image: PickedImage) => uploadAvatar(image),
    // A new photo gets a new link, so the profile brings it.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: profileKeys.profile(userId) }),
  });
}

export function useRemoveAvatar(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => removeAvatar(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: profileKeys.profile(userId) }),
  });
}

/** Signs out, after removing this device from the user's push notifications. */
export function useSignOut() {
  return useMutation({
    mutationFn: async () => {
      await unregisterThisDevice();
      await signOut();
    },
  });
}
