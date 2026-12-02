import { emitChanges } from '../events/broadcast.ts';
import { pairPayable } from '../ledger/balances.ts';
import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { nowIso } from '../lib/time.ts';

/**
 * Where a member receives money. Private by default: an account shows in an
 * apartment only once its owner shares it there (SRS FR-07.8).
 */

export type AccountInput = {
  kind: 'bank' | 'wallet';
  provider: string;
  accountTitle: string;
  accountIdentifier: string;
};

export type ReceivingAccount = AccountInput & { id: string; isPreferred: boolean };
export type MyAccount = ReceivingAccount & { sharedWith: string[] };

const COLUMNS = `a.id, a.kind, a.provider, a.account_title as accountTitle,
  a.account_identifier as accountIdentifier, a.is_preferred = 1 as isPreferred`;

type Row = Omit<ReceivingAccount, 'isPreferred'> & { isPreferred: number };
const toAccount = (row: Row): ReceivingAccount => ({ ...row, isPreferred: row.isPreferred === 1 });

async function sharedApartments(accountId: string) {
  const { results } = await db()
    .prepare('select apartment_id from receiving_account_shares where account_id = ?')
    .bind(accountId)
    .all<{ apartment_id: string }>();
  return results.map((r) => r.apartment_id);
}

async function announce(userId: string, accountId: string | null, apartments: string[] = []) {
  const shared = accountId ? await sharedApartments(accountId) : [];
  emitChanges({
    users: [{ userId, kinds: ['account'] }],
    apartments: [...new Set([...shared, ...apartments])].map((apartmentId) => ({
      apartmentId,
      kinds: ['account'],
    })),
  });
}

async function ownAccount(userId: string, accountId: string) {
  const row = await db()
    .prepare('select 1 from receiving_accounts where id = ? and user_id = ?')
    .bind(accountId, userId)
    .first();
  if (!row) throw new AppError('account_not_found', 404);
}

export async function myAccounts(userId: string): Promise<MyAccount[]> {
  const { results } = await db()
    .prepare(
      `select ${COLUMNS},
         (select json_group_array(s.apartment_id) from receiving_account_shares s where s.account_id = a.id) as shares
       from receiving_accounts a where a.user_id = ? order by a.is_preferred desc, a.created_at`,
    )
    .bind(userId)
    .all<Row & { shares: string }>();
  return results.map(({ shares, ...row }) => ({
    ...toAccount(row),
    sharedWith: JSON.parse(shares) as string[],
  }));
}

export async function createAccount(userId: string, input: AccountInput): Promise<string> {
  const id = newId();
  const now = nowIso();
  await db()
    .prepare(
      `insert into receiving_accounts (id, user_id, kind, provider, account_title, account_identifier, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      userId,
      input.kind,
      input.provider,
      input.accountTitle,
      input.accountIdentifier,
      now,
      now,
    )
    .run();
  await announce(userId, null);
  return id;
}

export async function updateAccount(userId: string, accountId: string, input: AccountInput) {
  await ownAccount(userId, accountId);
  await db()
    .prepare(
      `update receiving_accounts set kind = ?, provider = ?, account_title = ?, account_identifier = ?, updated_at = ?
       where id = ?`,
    )
    .bind(
      input.kind,
      input.provider,
      input.accountTitle,
      input.accountIdentifier,
      nowIso(),
      accountId,
    )
    .run();
  await announce(userId, accountId);
}

export async function deleteAccount(userId: string, accountId: string) {
  await ownAccount(userId, accountId);
  const shared = await sharedApartments(accountId);
  await db().prepare('delete from receiving_accounts where id = ?').bind(accountId).run();
  await announce(userId, null, shared);
}

/** One preferred account at most: clearing the old one and setting the new go together. */
export async function setPreferred(userId: string, accountId: string) {
  await ownAccount(userId, accountId);
  const database = db();
  await database.batch([
    database
      .prepare(
        'update receiving_accounts set is_preferred = 0 where user_id = ? and is_preferred = 1',
      )
      .bind(userId),
    database
      .prepare('update receiving_accounts set is_preferred = 1, updated_at = ? where id = ?')
      .bind(nowIso(), accountId),
  ]);
  await announce(userId, accountId);
}

export async function shareAccount(
  userId: string,
  accountId: string,
  apartmentId: string,
  share: boolean,
) {
  await ownAccount(userId, accountId);
  if (share) {
    const member = await db()
      .prepare(
        'select 1 from apartment_members where apartment_id = ? and user_id = ? and left_at is null',
      )
      .bind(apartmentId, userId)
      .first();
    if (!member) throw new AppError('not_a_member', 403);
    await db()
      .prepare(
        `insert into receiving_account_shares (account_id, apartment_id, created_at) values (?, ?, ?)
         on conflict do nothing`,
      )
      .bind(accountId, apartmentId, nowIso())
      .run();
  } else {
    await db()
      .prepare('delete from receiving_account_shares where account_id = ? and apartment_id = ?')
      .bind(accountId, apartmentId)
      .run();
  }
  await announce(userId, accountId, [apartmentId]);
}

/**
 * The accounts a member shared in an apartment. Current members see them; a
 * former member only while they still owe that person something.
 */
export async function sharedAccounts(
  apartmentId: string,
  me: string,
  isCurrent: boolean,
  ownerId: string,
): Promise<ReceivingAccount[]> {
  if (!isCurrent && (await pairPayable(apartmentId, me, ownerId)) <= 0) return [];
  const { results } = await db()
    .prepare(
      `select ${COLUMNS} from receiving_account_shares s
       join receiving_accounts a on a.id = s.account_id
       where s.apartment_id = ? and a.user_id = ?
         and exists (select 1 from apartment_members m where m.apartment_id = s.apartment_id and m.user_id = a.user_id)
       order by a.is_preferred desc, a.created_at`,
    )
    .bind(apartmentId, ownerId)
    .all<Row>();
  return results.map(toAccount);
}
