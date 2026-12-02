import { env } from 'cloudflare:workers';

import { AppError, fromDatabaseError } from './errors.ts';

export const db = () => env.DB;

export type Statement = D1PreparedStatement;

/** Runs statements as one transaction: all of them commit, or none do. */
export async function atomically(statements: Statement[]): Promise<D1Result[]> {
  if (statements.length === 0) return [];
  try {
    return await db().batch(statements);
  } catch (error) {
    throw fromDatabaseError(error) ?? error;
  }
}

const MAX_ATTEMPTS = 3;

/**
 * A financial write to one apartment. `build` reads what it needs and returns
 * the statements to run; they run behind a version guard, so if another write
 * to the same apartment commits in between, nothing is applied and `build`
 * runs again on fresh data. This replaces Postgres row locks.
 */
export async function writeApartment<T>(
  apartmentId: string,
  build: () => Promise<{ statements: Statement[]; result: T }>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    const version = await db()
      .prepare('select version from apartments where id = ?')
      .bind(apartmentId)
      .first<number>('version');
    if (version === null) throw new AppError('apartment_not_found', 404);
    const { statements, result } = await build();
    const guard = db()
      .prepare('insert into write_guards (apartment_id, expected_version) values (?, ?)')
      .bind(apartmentId, version);
    try {
      await atomically([guard, ...statements]);
      return result;
    } catch (error) {
      const retry = error instanceof AppError && error.code === 'conflict_retry';
      if (!retry || attempt >= MAX_ATTEMPTS) throw error;
    }
  }
}
