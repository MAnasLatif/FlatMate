import type { SplitMethod, SplitParticipant } from '@/features/expenses/split';
import { api } from '@/lib/api';

/**
 * A quick-add template for a common expense (FR-10.3). It belongs to the
 * apartment: every member sees it, and anyone who may add expenses saves or
 * deletes it. Using one only fills in the Add expense form.
 */
export type QuickAdd = {
  id: string;
  title: string;
  /** Null when the amount differs each time. */
  amountMinor: number | null;
  categoryId: string | null;
  categoryDetail: string | null;
  splitMethod: SplitMethod;
  /** Null: shared equally by everyone who is a member when it is used. */
  participants: SplitParticipant[] | null;
};

export type QuickAddInput = Omit<QuickAdd, 'id'>;

/** The apartment's templates, by name. */
export async function fetchQuickAdds(apartmentId: string): Promise<QuickAdd[]> {
  const { quickAdds } = await api<{ quickAdds: QuickAdd[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/quick-adds`,
  );
  return quickAdds;
}

/** Saves a template; one with the same name, in any case, is replaced. */
export async function saveQuickAdd(apartmentId: string, input: QuickAddInput): Promise<string> {
  const { id } = await api<{ id: string }>('PUT', `/v1/apartments/${apartmentId}/quick-adds`, {
    body: input,
  });
  return id;
}

export async function deleteQuickAdd(apartmentId: string, templateId: string): Promise<void> {
  await api('DELETE', `/v1/apartments/${apartmentId}/quick-adds/${templateId}`);
}
