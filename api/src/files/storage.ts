import { env } from 'cloudflare:workers';

import { AppError } from '../lib/errors.ts';

/**
 * Private images in R2: receipts, dispute evidence, payment proofs and
 * avatars. Nothing is public. The API hands out links signed for an hour;
 * the file route checks the signature before streaming the object.
 */

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const LINK_LIFETIME_S = 60 * 60;

/** The first bytes of each accepted format, so a renamed file of another kind is refused. */
function sniff(bytes: Uint8Array): ImageType | null {
  const starts = (...values: number[]) => values.every((value, i) => bytes[i] === value);
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Reads an uploaded image, checking its declared type, real type and size. */
export async function readImage(
  request: Request,
  maxBytes: number,
): Promise<{ bytes: ArrayBuffer; type: ImageType }> {
  const declared = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (!IMAGE_TYPES.includes(declared as ImageType))
    throw new AppError('unsupported_file_type', 415);
  const length = Number(request.headers.get('content-length') ?? '0');
  if (length > maxBytes) throw new AppError('file_too_large', 413);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength === 0) throw new AppError('empty_file', 400);
  if (bytes.byteLength > maxBytes) throw new AppError('file_too_large', 413);
  const type = sniff(new Uint8Array(bytes.slice(0, 16)));
  if (type !== declared) throw new AppError('unsupported_file_type', 415);
  return { bytes, type };
}

export async function putImage(key: string, image: { bytes: ArrayBuffer; type: ImageType }) {
  await env.FILES.put(key, image.bytes, { httpMetadata: { contentType: image.type } });
}

export async function deleteFile(key: string) {
  await env.FILES.delete(key);
}

async function signature(key: string, expires: number): Promise<string> {
  const secret = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`files:${env.BETTER_AUTH_SECRET}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    secret,
    new TextEncoder().encode(`${key}\n${expires}`),
  );
  return btoa(String.fromCharCode(...new Uint8Array(mac)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** A link to a private file that works for an hour, for whoever the API showed it to. */
export async function signedUrl(key: string, now = Date.now()): Promise<string> {
  // Rounded to the hour, so the same link is reused and images stay cached.
  const expires = Math.ceil(now / 1000 / LINK_LIFETIME_S) * LINK_LIFETIME_S + LINK_LIFETIME_S;
  const query = `exp=${expires}&sig=${await signature(key, expires)}`;
  return `${env.PUBLIC_URL}/files/${key.split('/').map(encodeURIComponent).join('/')}?${query}`;
}

/** Signs every key in a list of rows, keeping the rows otherwise as they are. */
export async function withUrls<T extends { storageKey: string | null }>(
  rows: T[],
): Promise<(Omit<T, 'storageKey'> & { url: string | null })[]> {
  return Promise.all(
    rows.map(async ({ storageKey, ...row }) => ({
      ...row,
      url: storageKey ? await signedUrl(storageKey) : null,
    })),
  );
}

/** Streams a file whose link is signed and not expired. */
export async function serveFile(request: Request, key: string): Promise<Response> {
  const url = new URL(request.url);
  const expires = Number(url.searchParams.get('exp'));
  const given = url.searchParams.get('sig') ?? '';
  const expected = new TextEncoder().encode(await signature(key, expires));
  const received = new TextEncoder().encode(given);
  const valid =
    Number.isFinite(expires) &&
    expires * 1000 >= Date.now() &&
    expected.byteLength === received.byteLength &&
    crypto.subtle.timingSafeEqual(expected, received);
  if (!valid) return new Response(null, { status: 403 });
  const object = await env.FILES.get(key);
  if (!object) return new Response(null, { status: 404 });
  return new Response(object.body, {
    headers: {
      'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      'cache-control': 'private, max-age=3600',
      'x-content-type-options': 'nosniff',
      etag: object.httpEtag,
    },
  });
}
