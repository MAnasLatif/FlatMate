import { env } from 'cloudflare:workers';

import { fromDatabaseError } from './errors.ts';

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
