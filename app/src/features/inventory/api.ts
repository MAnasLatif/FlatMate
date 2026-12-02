import { api } from '@/lib/api';

/**
 * The apartment's shared inventory (FR-10.5). An item belongs to the flat or
 * to one member, which moves no money. Its costs are ordinary expenses linked
 * to it, so they are split, disputed and settled as usual and the item only
 * adds them up.
 */
export type ItemOwnerType = 'apartment' | 'member';
export type ItemCondition = 'new' | 'good' | 'fair' | 'poor';
export type ItemStatus = 'in_use' | 'needs_repair' | 'gone';
export type CostKind = 'purchase' | 'maintenance';
export type ExpenseStatus = 'provisional' | 'disputed' | 'final' | 'void';

export type InventoryItem = {
  id: string;
  name: string;
  notes: string | null;
  ownerType: ItemOwnerType;
  /** Set when the item is one member's own. */
  ownerId: string | null;
  condition: ItemCondition;
  status: ItemStatus;
  createdAt: string;
  /** What its linked expenses add up to now; cancelled ones count for nothing. */
  purchaseMinor: number;
  maintenanceMinor: number;
  costCount: number;
  /** A total includes an expense that can still be objected to, or is disputed. */
  hasProvisional: boolean;
};

export type InventoryItemInput = {
  name: string;
  notes: string | null;
  ownerType: ItemOwnerType;
  ownerId: string | null;
  condition: ItemCondition;
  status: ItemStatus;
};

/** An expense counted towards an item. */
export type InventoryCost = {
  expenseId: string;
  kind: CostKind;
  title: string;
  amountMinor: number;
  expenseDate: string;
  status: ExpenseStatus;
};

/** Which item an expense counts towards. */
export type ExpenseItemLink = { itemId: string; itemName: string; kind: CostKind };

/** The apartment's items by name, with their totals. */
export async function fetchInventory(apartmentId: string): Promise<InventoryItem[]> {
  const { items } = await api<{ items: InventoryItem[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/inventory`,
  );
  return items;
}

/** The expenses linked to one item, newest first. */
export async function fetchItemCosts(
  apartmentId: string,
  itemId: string,
): Promise<InventoryCost[]> {
  const { costs } = await api<{ costs: InventoryCost[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/inventory/${itemId}/costs`,
  );
  return costs;
}

/** The item an expense counts towards, or null. */
export async function fetchExpenseItemLink(
  apartmentId: string,
  expenseId: string,
): Promise<ExpenseItemLink | null> {
  const { link } = await api<{ link: ExpenseItemLink | null }>(
    'GET',
    `/v1/apartments/${apartmentId}/expenses/${expenseId}/item`,
  );
  return link;
}

/** Adds an item (no itemId) or changes one. Returns its id. */
export async function saveInventoryItem(
  apartmentId: string,
  input: InventoryItemInput,
  options: { itemId?: string; requestId?: string },
): Promise<string> {
  const body = { ...input, clientRequestId: options.requestId ?? null };
  const { id } = options.itemId
    ? await api<{ id: string }>(
        'PATCH',
        `/v1/apartments/${apartmentId}/inventory/${options.itemId}`,
        { body },
      )
    : await api<{ id: string }>('POST', `/v1/apartments/${apartmentId}/inventory`, { body });
  return id;
}

/** Removes an item; the expenses that counted towards it stay. Admins only. */
export async function removeInventoryItem(apartmentId: string, itemId: string): Promise<void> {
  await api('DELETE', `/v1/apartments/${apartmentId}/inventory/${itemId}`);
}

/** Counts an expense towards an item, as its purchase or upkeep. */
export async function linkInventoryCost(input: {
  apartmentId: string;
  expenseId: string;
  itemId: string;
  kind: CostKind;
}): Promise<void> {
  await api('PUT', `/v1/apartments/${input.apartmentId}/expenses/${input.expenseId}/item`, {
    body: { itemId: input.itemId, kind: input.kind },
  });
}

export async function unlinkInventoryCost(apartmentId: string, expenseId: string): Promise<void> {
  await api('DELETE', `/v1/apartments/${apartmentId}/expenses/${expenseId}/item`);
}
