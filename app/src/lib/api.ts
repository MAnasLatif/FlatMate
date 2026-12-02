import { sessionCookie } from './auth-client';
import { getEnv } from './env';

/**
 * A request the API refused. `code` is the API's stable error key (such as
 * `not_admin` or `period_closed`); the app maps it to a sentence, and
 * `message` holds the same key so `userErrorMessage` finds it.
 */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

type QueryValue = string | number | boolean | null | undefined;

export type RequestOptions = {
  body?: unknown;
  query?: Record<string, QueryValue>;
  /** A raw body, such as an image, sent with its own content type. */
  raw?: { body: BodyInit; contentType: string };
};

const TIMEOUT_MS = 20_000;

export function apiUrl(path: string, query?: Record<string, QueryValue>): string {
  const url = `${getEnv().EXPO_PUBLIC_API_URL}${path}`;
  if (!query) return url;
  const params = Object.entries(query)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  return params.length > 0 ? `${url}?${params.join('&')}` : url;
}

/**
 * Calls the FlatMate API as the signed-in user. Resolves with the JSON body,
 * or undefined for an empty response; rejects with an ApiError for a refusal
 * and with the fetch error when the API cannot be reached.
 */
export async function api<T = void>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const cookie = await sessionCookie();
  if (cookie) headers.cookie = cookie;
  let body: BodyInit | undefined;
  if (options.raw) {
    headers['content-type'] = options.raw.contentType;
    body = options.raw.body;
  } else if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const response = await fetch(apiUrl(path, options.query), {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  const json: unknown = text ? JSON.parse(text) : undefined;
  if (!response.ok) {
    const code =
      typeof json === 'object' && json !== null && 'error' in json && typeof json.error === 'string'
        ? json.error
        : `http_${response.status}`;
    throw new ApiError(code, response.status);
  }
  return json as T;
}
