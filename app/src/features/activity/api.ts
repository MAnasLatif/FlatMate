import { api } from '@/lib/api';
import type { Json } from '@/lib/json';

/** The filters of the timeline; null shows everything. */
export const ACTIVITY_GROUPS = [
  { value: 'expenses', label: 'Expenses' },
  { value: 'disputes', label: 'Disputes' },
  { value: 'payments', label: 'Payments' },
  { value: 'members', label: 'Members' },
  { value: 'settings', label: 'Settings' },
] as const;

export type ActivityGroup = (typeof ACTIVITY_GROUPS)[number]['value'];

export type ActivityFilter = { group: ActivityGroup | null; actorId: string | null };

export const NO_ACTIVITY_FILTER: ActivityFilter = { group: null, actorId: null };

/**
 * One entry of the apartment's timeline (FR-10.8), from the audit trail. The
 * database shows each person only the entries about records they may read.
 */
export type ActivityEntry = {
  id: number;
  createdAt: string;
  /** Null when FlatMate did it on schedule, such as making an expense final. */
  actorId: string | null;
  entityType: string;
  entityId: string | null;
  action: string;
  details: Json;
  /** The record's name where it has one and still exists: an expense's title. */
  subject: string | null;
  amountMinor: number | null;
  /** Who it is about: who paid, the member, the person asking to join. */
  personId: string | null;
  /** The other person: who was paid, or who is owed. */
  counterpartyId: string | null;
};

export const ACTIVITY_PAGE_SIZE = 30;

/** One page, newest first, continuing before the entry with id `before`. */
export async function fetchActivityPage(
  apartmentId: string,
  filter: ActivityFilter,
  before: number | null,
): Promise<ActivityEntry[]> {
  const { activity } = await api<{ activity: ActivityEntry[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/activity`,
    { query: { group: filter.group, actorId: filter.actorId, before, limit: ACTIVITY_PAGE_SIZE } },
  );
  return activity;
}
