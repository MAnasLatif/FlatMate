/**
 * Join codes: 8 characters from Crockford's base 32, shown as XXXX-XXXX.
 * Only a hash is used to look a code up; codes are typed by people, so
 * reading normalizes case, separators and the letters O, I and L.
 */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function generateCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => ALPHABET[byte % 32]).join('');
}

/** XXXXXXXX as people see it. */
export const showCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4, 8)}`;

export function normalizeCode(code: string): string {
  return code
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export const hashCode = (code: string) => sha256Hex(normalizeCode(code));
