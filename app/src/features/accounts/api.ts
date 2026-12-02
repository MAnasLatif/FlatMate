import { api } from '@/lib/api';

export type AccountKind = 'bank' | 'wallet';

/** An account the user can be paid into. Private unless shared with an apartment. */
export type ReceivingAccount = {
  id: string;
  kind: AccountKind;
  provider: string;
  accountTitle: string;
  accountIdentifier: string;
  isPreferred: boolean;
};

/** One of the user's own accounts, with the apartments it is shared with. */
export type MyAccount = ReceivingAccount & { sharedWith: string[] };

export type AccountInput = Omit<ReceivingAccount, 'id' | 'isPreferred'>;

/** The user's accounts, preferred first, with the apartments each is shared in. */
export async function fetchMyAccounts(): Promise<MyAccount[]> {
  const { accounts } = await api<{ accounts: MyAccount[] }>('GET', '/v1/me/accounts');
  return accounts;
}

/** The accounts a member shared in an apartment, preferred first. */
export async function fetchSharedAccounts(
  apartmentId: string,
  userId: string,
): Promise<ReceivingAccount[]> {
  const { accounts } = await api<{ accounts: ReceivingAccount[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/members/${userId}/accounts`,
  );
  return accounts;
}

export async function createAccount(input: AccountInput): Promise<string> {
  const { id } = await api<{ id: string }>('POST', '/v1/me/accounts', { body: input });
  return id;
}

export async function updateAccount(accountId: string, input: AccountInput): Promise<void> {
  await api('PATCH', `/v1/me/accounts/${accountId}`, { body: input });
}

export async function deleteAccount(accountId: string): Promise<void> {
  await api('DELETE', `/v1/me/accounts/${accountId}`);
}

/** Makes one account the preferred one; the previous one stops being it. */
export async function setPreferredAccount(accountId: string): Promise<void> {
  await api('PUT', `/v1/me/accounts/${accountId}/preferred`);
}

/** Shows an account to the members of an apartment. */
export async function shareAccount(accountId: string, apartmentId: string): Promise<void> {
  await api('PUT', `/v1/me/accounts/${accountId}/shares/${apartmentId}`);
}

export async function unshareAccount(accountId: string, apartmentId: string): Promise<void> {
  await api('DELETE', `/v1/me/accounts/${accountId}/shares/${apartmentId}`);
}
