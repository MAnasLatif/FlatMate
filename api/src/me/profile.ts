import { emitChanges } from '../events/broadcast.ts';
import { deleteFile, MAX_AVATAR_BYTES, putImage, readImage, signedUrl } from '../files/storage.ts';
import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { nowIso } from '../lib/time.ts';

export type Profile = { id: string; displayName: string; email: string; avatarUrl: string | null };

async function avatarKey(userId: string) {
  return db()
    .prepare('select avatarPath from "user" where id = ?')
    .bind(userId)
    .first<string | null>('avatarPath');
}

export async function myProfile(userId: string): Promise<Profile> {
  const row = await db()
    .prepare('select id, name, email, avatarPath from "user" where id = ?')
    .bind(userId)
    .first<{ id: string; name: string; email: string; avatarPath: string | null }>();
  if (!row) throw new AppError('not_signed_in', 401);
  return {
    id: row.id,
    displayName: row.name,
    email: row.email,
    avatarUrl: row.avatarPath ? await signedUrl(row.avatarPath) : null,
  };
}

/** Names and photos change everywhere the person appears. */
async function announceProfile(userId: string) {
  const { results } = await db()
    .prepare('select distinct apartment_id from apartment_members where user_id = ?')
    .bind(userId)
    .all<{ apartment_id: string }>();
  emitChanges({
    users: [{ userId, kinds: ['profile'] }],
    apartments: results.map((r) => ({ apartmentId: r.apartment_id, kinds: ['profile'] })),
  });
}

export async function updateDisplayName(userId: string, displayName: string) {
  await db()
    .prepare('update "user" set name = ?, updatedAt = ? where id = ?')
    .bind(displayName, nowIso(), userId)
    .run();
  await announceProfile(userId);
}

/** A new key per photo, so no cache shows the old one; the old file is removed after. */
export async function setAvatar(userId: string, request: Request) {
  const image = await readImage(request, MAX_AVATAR_BYTES);
  const previous = await avatarKey(userId);
  const key = `avatars/${userId}/${newId()}`;
  await putImage(key, image);
  await db()
    .prepare('update "user" set avatarPath = ?, updatedAt = ? where id = ?')
    .bind(key, nowIso(), userId)
    .run();
  if (previous) await deleteFile(previous);
  await announceProfile(userId);
}

/** Clears the profile first, so a failed file removal never leaves it pointing at nothing. */
export async function removeAvatar(userId: string) {
  const previous = await avatarKey(userId);
  if (!previous) return;
  await db()
    .prepare('update "user" set avatarPath = null, updatedAt = ? where id = ?')
    .bind(nowIso(), userId)
    .run();
  await deleteFile(previous);
  await announceProfile(userId);
}

/** Display names of people who share an apartment with the caller, now or before. */
export async function displayNames(me: string, userIds: string[]): Promise<Record<string, string>> {
  if (userIds.length === 0) return {};
  const { results } = await db()
    .prepare(
      `select u.id, u.name from "user" u
       where u.id in (select value from json_each(?1))
         and (u.id = ?2 or exists (
           select 1 from apartment_members mine join apartment_members theirs on theirs.apartment_id = mine.apartment_id
           where mine.user_id = ?2 and theirs.user_id = u.id))`,
    )
    .bind(JSON.stringify(userIds), me)
    .all<{ id: string; name: string }>();
  return Object.fromEntries(results.map((r) => [r.id, r.name]));
}
