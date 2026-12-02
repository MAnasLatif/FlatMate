import { api } from '@/lib/api';

/** The signed-in user's profile. The photo link is valid for an hour. */
export type Profile = { id: string; display_name: string | null; avatar_url: string | null };

type ApiProfile = { id: string; displayName: string; email: string; avatarUrl: string | null };

const toProfile = (row: ApiProfile): Profile => ({
  id: row.id,
  display_name: row.displayName || null,
  avatar_url: row.avatarUrl,
});

export async function fetchProfile(): Promise<Profile> {
  const { profile } = await api<{ profile: ApiProfile }>('GET', '/v1/me/profile');
  return toProfile(profile);
}

/**
 * Names of people the user shares an apartment with, by id. Anyone else is
 * left out, so a missing name means "not someone you know here".
 */
export async function fetchDisplayNames(userIds: string[]): Promise<Record<string, string | null>> {
  if (userIds.length === 0) return {};
  const { names } = await api<{ names: Record<string, string> }>('GET', '/v1/people', {
    query: { ids: userIds.join(',') },
  });
  return names;
}

export async function updateDisplayName(displayName: string): Promise<void> {
  await api('PATCH', '/v1/me/profile', { body: { displayName } });
}

export type PickedImage = { uri: string; mimeType: string };

/** Replaces the user's photo. The API checks it is a real JPEG, PNG or WebP under 5 MB. */
export async function uploadAvatar(image: PickedImage): Promise<void> {
  const file = await fetch(image.uri);
  const body = await file.blob();
  await api('PUT', '/v1/me/avatar', { raw: { body, contentType: image.mimeType } });
}

export async function removeAvatar(): Promise<void> {
  await api('DELETE', '/v1/me/avatar');
}
