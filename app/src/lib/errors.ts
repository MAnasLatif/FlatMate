const NETWORK_MESSAGE = 'Could not reach FlatMate. Check your connection and try again.';

/**
 * A sentence to show the user when a database, storage or function call fails.
 * Server messages are never shown as-is, since they can expose internals.
 *
 * `known` maps the stable error keys our database functions raise (such as
 * "last_admin") or a Postgres error code (such as "23505") to a sentence.
 * Anything else gets `fallback`.
 */
export function userErrorMessage(
  error: unknown,
  fallback: string,
  known: Record<string, string> = {},
): string {
  if (isNetworkError(error)) {
    return NETWORK_MESSAGE;
  }
  const message = stringField(error, 'message');
  if (message && message in known) {
    return known[message];
  }
  const code = stringField(error, 'code');
  if (code && code in known) {
    return known[code];
  }
  return fallback;
}

function stringField(error: unknown, field: 'message' | 'code'): string | undefined {
  if (typeof error === 'object' && error !== null && field in error) {
    const value = (error as Record<string, unknown>)[field];
    return typeof value === 'string' ? value : undefined;
  }
  return undefined;
}

export function isNetworkError(error: unknown): boolean {
  const message = stringField(error, 'message');
  return message !== undefined && /network request failed|failed to fetch/i.test(message);
}

// The API's codes for refusals worth retrying: another write to the same
// apartment landed first, or the server failed.
const TRANSIENT_CODES = new Set(['conflict_retry', 'internal']);

/**
 * Whether trying the same request again could give a different answer. A
 * permission or validation error will not, so retrying it only delays the
 * message the user needs to see.
 */
export function isRetryableError(error: unknown): boolean {
  if (isNetworkError(error)) return true;
  const code = stringField(error, 'code');
  if (code && TRANSIENT_CODES.has(code)) return true;
  const status = httpStatusOf(error);
  if (status !== undefined) return status >= 500 || status === 408 || status === 429;
  // A timeout or an unexpected failure may pass; a refusal with a code will not.
  return code === undefined;
}

/** The HTTP status of a refused request, when there was one. */
export function httpStatusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('status' in error && typeof error.status === 'number') return error.status;
  return undefined;
}
