import { api } from '@/lib/api';

/**
 * A monthly cap on the apartment's spending, for everything (no category) or
 * one category (FR-10.3). Admins set them; every member sees them. Spending
 * counts the expenses dated in the month, without cancelled ones, and with
 * bills not paid yet.
 */
export type Budget = {
  id: string;
  /** Null: all of the apartment's spending. */
  categoryId: string | null;
  limitMinor: number;
  spentMinor: number;
};

/** The budgets with the spending of the month starting on `month` (YYYY-MM-01). */
export async function fetchBudgets(apartmentId: string, month: string): Promise<Budget[]> {
  const { budgets } = await api<{ budgets: Budget[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/budgets`,
    { query: { month } },
  );
  return budgets;
}

/** Sets a monthly limit for a category, or for all spending with null. Admins only. */
export async function setBudget(
  apartmentId: string,
  categoryId: string | null,
  limitMinor: number,
): Promise<void> {
  await api('PUT', `/v1/apartments/${apartmentId}/budgets`, { body: { categoryId, limitMinor } });
}

export async function removeBudget(apartmentId: string, categoryId: string | null): Promise<void> {
  await api('DELETE', `/v1/apartments/${apartmentId}/budgets`, { body: { categoryId } });
}
