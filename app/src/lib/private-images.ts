import * as ImagePicker from 'expo-image-picker';

import { api } from './api';
import { httpStatusOf } from './errors';
import { randomUuid } from './uuid';

/** Private buckets of photos: receipts, dispute evidence and payment proof. All have the same limits. */
export type PickedImage = { id: string; uri: string; mimeType: string };

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
/** The limits of the photo buckets, checked again by storage. */
export const IMAGE_MIME_TYPES = Object.keys(EXTENSIONS);
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;

/** Where a photo comes from: the device's library, or the camera, taken now. */
export type ImageSource = 'library' | 'camera';

/**
 * Lets the user choose one photo from their library, or take one with the
 * camera. Returns null when they cancel, or an error sentence when the camera
 * is not allowed or the photo breaks the bucket limits.
 */
export async function pickImage(
  source: ImageSource = 'library',
): Promise<{ image: PickedImage } | { error: string } | null> {
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      return { error: 'Allow FlatMate to use the camera in your phone settings to take a photo.' };
    }
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7 };
  const result =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return null;

  const mimeType = asset.mimeType ?? 'image/jpeg';
  if (!IMAGE_MIME_TYPES.includes(mimeType)) return { error: 'Choose a JPEG, PNG or WebP photo.' };
  if (asset.fileSize !== undefined && asset.fileSize > IMAGE_MAX_BYTES) {
    return { error: 'This photo is too large. Choose one under 10 MB.' };
  }
  return { image: { id: randomUuid(), uri: asset.uri, mimeType } };
}

/**
 * Uploads a photo to the API path that registers it, such as
 * `/v1/expenses/{id}/receipts/{photo id}`. The photo's id makes a retried
 * upload land on the same record, so it is safe to send again.
 */
export async function uploadPrivateImage<T = { id: string }>(
  path: string,
  image: PickedImage,
): Promise<T> {
  const file = await fetch(image.uri);
  const body = await file.blob();
  return api<T>('PUT', path, { raw: { body, contentType: image.mimeType } });
}

/** Explains why a photo upload failed, using the limits of the photo buckets. */
export function photoUploadErrorReason(error: unknown): string | null {
  const status = httpStatusOf(error);
  if (status === 413) return 'This photo is too large. Choose one under 10 MB.';
  if (status === 415) return 'Choose a JPEG, PNG or WebP photo.';
  return null;
}
