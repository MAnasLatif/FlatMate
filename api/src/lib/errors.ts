import type { ContentfulStatusCode } from 'hono/utils/http-status';

/**
 * An expected failure the client can act on. `code` is stable and machine
 * readable (the app maps it to copy); the message is for logs only and never
 * contains personal or financial details.
 */
export class AppError extends Error {
  constructor(
    readonly code: string,
    readonly status: ContentfulStatusCode = 400,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export const notFound = (what = 'not_found') => new AppError(what, 404);
export const forbidden = (code = 'forbidden') => new AppError(code, 403);

/** Maps a D1/SQLite error to the error the client sees, or null when it is a real fault. */
export function fromDatabaseError(error: unknown): AppError | null {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('stale_write')) return new AppError('conflict_retry', 409);
  if (message.includes('immutable_record')) return new AppError('immutable_record', 409);
  if (message.includes('UNIQUE constraint failed')) return new AppError('already_exists', 409);
  if (message.includes('CHECK constraint failed')) return new AppError('invalid_value', 422);
  if (message.includes('FOREIGN KEY constraint failed'))
    return new AppError('invalid_reference', 422);
  return null;
}
