import type { Membership } from '../authz/membership.ts';
import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { addMonths, monthStart, nowIso } from '../lib/time.ts';
import { writeApartment } from '../lib/write.ts';
import { computeShares, MAX_AMOUNT, type Participant, type SplitMethod } from '../money/split.ts';

/** Budgets, the inventory of shared things, and quick-add templates. */

const invalid = (code: string) => new AppError(code, 422);
export const MAX_TEMPLATES = 30;
export const MAX_ITEMS = 300;

function requireAuthor(membership: Membership) {
  if (!membership.canAddExpense) throw new AppError('not_allowed_to_add_expense', 403);
}

async function requireActiveCategory(apartmentId: string, categoryId: string | null) {
  if (!categoryId) return;
  const row = await db()
    .prepare(
      'select 1 from expense_categories where id = ? and apartment_id = ? and archived_at is null',
    )
    .bind(categoryId, apartmentId)
    .first();
  if (!row) throw invalid('invalid_category');
}

async function requireMembers(apartmentId: string, userIds: string[], error: string) {
  if (userIds.length === 0) return;
  const count = await db()
    .prepare(
      `select count(distinct user_id) as n from apartment_members
       where apartment_id = ? and left_at is null and user_id in (select value from json_each(?))`,
    )
    .bind(apartmentId, JSON.stringify(userIds))
    .first<number>('n');
  if (count !== new Set(userIds).size) throw invalid(error);
}

// Budgets (FR-10.4) -------------------------------------------------------

export type Budget = {
  id: string;
  categoryId: string | null;
  limitMinor: number;
  spentMinor: number;
};

const SPENT = `coalesce((select sum(x.amount_minor) from expenses x
  where x.apartment_id = b.apartment_id and x.status <> 'void' and x.expense_date >= ?2 and x.expense_date < ?3
    and (b.category_id is null or x.category_id = b.category_id)), 0)`;

export async function budgets(apartmentId: string, month: string): Promise<Budget[]> {
  if (month !== monthStart(month)) throw invalid('invalid_month');
  const { results } = await db()
    .prepare(
      `select b.id, b.category_id as categoryId, b.limit_minor as limitMinor, ${SPENT} as spentMinor
       from budgets b left join expense_categories c on c.id = b.category_id
       where b.apartment_id = ?1 and (b.category_id is null or c.archived_at is null)
       order by b.category_id is not null, lower(c.name)`,
    )
    .bind(apartmentId, month, addMonths(month, 1))
    .all<Budget>();
  return results;
}

const findBudget = (apartmentId: string, categoryId: string | null) =>
  db()
    .prepare('select id, limit_minor from budgets where apartment_id = ? and category_id is ?')
    .bind(apartmentId, categoryId)
    .first<{ id: string; limit_minor: number }>();

/** Sets a monthly limit for one category, or for all spending with no category. */
export function setBudget(membership: Membership, categoryId: string | null, limitMinor: number) {
  if (limitMinor <= 0 || limitMinor > MAX_AMOUNT) throw invalid('invalid_limit');
  const { apartmentId, userId } = membership;
  return writeApartment(apartmentId, async () => {
    await requireActiveCategory(apartmentId, categoryId);
    const existing = await findBudget(apartmentId, categoryId);
    if (existing?.limit_minor === limitMinor) return { statements: [], result: existing.id };
    const id = existing?.id ?? newId();
    const now = nowIso();
    const database = db();
    return {
      statements: [
        existing
          ? database
              .prepare('update budgets set limit_minor = ?, updated_at = ? where id = ?')
              .bind(limitMinor, now, id)
          : database
              .prepare(
                `insert into budgets (id, apartment_id, category_id, limit_minor, created_by, created_at, updated_at)
                 values (?, ?, ?, ?, ?, ?, ?)`,
              )
              .bind(id, apartmentId, categoryId, limitMinor, userId, now, now),
        // A new limit starts its alerts afresh.
        database.prepare('delete from budget_alerts where budget_id = ?').bind(id),
      ],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'budget',
          entityId: id,
          action: 'set',
          details: {
            category_id: categoryId,
            before: existing?.limit_minor ?? null,
            after: limitMinor,
          },
        },
      ],
      result: id,
    };
  });
}

export function removeBudget(membership: Membership, categoryId: string | null) {
  const { apartmentId, userId } = membership;
  return writeApartment(apartmentId, async () => {
    const existing = await findBudget(apartmentId, categoryId);
    if (!existing) return { statements: [], result: undefined };
    return {
      statements: [db().prepare('delete from budgets where id = ?').bind(existing.id)],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'budget',
          entityId: existing.id,
          action: 'removed',
          details: { category_id: categoryId, before: existing.limit_minor },
        },
      ],
      result: undefined,
    };
  });
}

// Inventory (FR-10.7) -----------------------------------------------------

export type ItemInput = {
  name: string;
  notes: string | null;
  ownerType: 'apartment' | 'member';
  ownerId: string | null;
  condition: 'new' | 'good' | 'fair' | 'poor';
  status: 'in_use' | 'needs_repair' | 'gone';
};

type ItemRow = {
  id: string;
  name: string;
  notes: string | null;
  owner_type: string;
  owner_id: string | null;
  condition: string;
  status: string;
};

/** Adds an item, or changes one. A retried add returns the first item. */
export function saveItem(
  membership: Membership,
  itemId: string | null,
  input: ItemInput,
  clientRequestId: string | null,
): Promise<string> {
  requireAuthor(membership);
  const { apartmentId, userId } = membership;
  const name = input.name.trim();
  const notes = input.notes?.trim() || null;
  if (name.length < 1 || name.length > 80) throw invalid('invalid_item_name');
  if (notes && notes.length > 500) throw invalid('item_notes_too_long');
  if ((input.ownerType === 'apartment') !== (input.ownerId === null))
    throw invalid('invalid_item_owner');
  return writeApartment(apartmentId, async () => {
    const database = db();
    const existing = itemId
      ? await database
          .prepare(
            'select id, name, notes, owner_type, owner_id, condition, status from inventory_items where id = ? and apartment_id = ?',
          )
          .bind(itemId, apartmentId)
          .first<ItemRow>()
      : null;
    if (itemId && !existing) throw new AppError('item_not_found', 404);
    if (input.ownerId && input.ownerId !== existing?.owner_id)
      await requireMembers(apartmentId, [input.ownerId], 'item_owner_not_member');
    const now = nowIso();
    if (!existing) {
      if (clientRequestId) {
        const saved = await database
          .prepare(
            'select id from inventory_items where apartment_id = ? and client_request_id = ?',
          )
          .bind(apartmentId, clientRequestId)
          .first<string>('id');
        if (saved) return { statements: [], result: saved };
      }
      const count = await database
        .prepare('select count(*) as n from inventory_items where apartment_id = ?')
        .bind(apartmentId)
        .first<number>('n');
      if ((count ?? 0) >= MAX_ITEMS) throw invalid('too_many_items');
      const id = newId();
      return {
        statements: [
          database
            .prepare(
              `insert into inventory_items (id, apartment_id, name, notes, owner_type, owner_id, condition, status,
                 created_by, client_request_id, created_at, updated_at)
               values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              id,
              apartmentId,
              name,
              notes,
              input.ownerType,
              input.ownerId,
              input.condition,
              input.status,
              userId,
              clientRequestId,
              now,
              now,
            ),
        ],
        events: [
          {
            apartmentId,
            actorId: userId,
            entityType: 'inventory_item',
            entityId: id,
            action: 'created',
            details: { name },
          },
        ],
        result: id,
      };
    }
    const changed = [
      name !== existing.name && 'name',
      notes !== existing.notes && 'notes',
      (input.ownerType !== existing.owner_type || input.ownerId !== existing.owner_id) && 'owner',
      input.condition !== existing.condition && 'condition',
      input.status !== existing.status && 'status',
    ].filter(Boolean);
    if (changed.length === 0) return { statements: [], result: existing.id };
    return {
      statements: [
        database
          .prepare(
            `update inventory_items set name = ?, notes = ?, owner_type = ?, owner_id = ?, condition = ?, status = ?,
               updated_at = ? where id = ?`,
          )
          .bind(
            name,
            notes,
            input.ownerType,
            input.ownerId,
            input.condition,
            input.status,
            now,
            existing.id,
          ),
      ],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'inventory_item',
          entityId: existing.id,
          action: 'updated',
          details: { name, changed, status: input.status, condition: input.condition },
        },
      ],
      result: existing.id,
    };
  });
}

export function removeItem(membership: Membership, itemId: string) {
  if (membership.role !== 'admin') throw new AppError('admin_required', 403);
  const { apartmentId, userId } = membership;
  return writeApartment(apartmentId, async () => {
    const item = await db()
      .prepare('select name from inventory_items where id = ? and apartment_id = ?')
      .bind(itemId, apartmentId)
      .first<string>('name');
    if (item === null) throw new AppError('item_not_found', 404);
    return {
      statements: [db().prepare('delete from inventory_items where id = ?').bind(itemId)],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'inventory_item',
          entityId: itemId,
          action: 'removed',
          details: { name: item },
        },
      ],
      result: undefined,
    };
  });
}

/** Counts an expense towards an item, as its purchase or as upkeep. One item per expense. */
export function linkCost(
  membership: Membership,
  expenseId: string,
  itemId: string,
  kind: 'purchase' | 'maintenance',
) {
  requireAuthor(membership);
  const { apartmentId, userId } = membership;
  return writeApartment(apartmentId, async () => {
    const database = db();
    const expense = await database
      .prepare('select title, status from expenses where id = ? and apartment_id = ?')
      .bind(expenseId, apartmentId)
      .first<{ title: string; status: string }>();
    if (!expense) throw new AppError('expense_not_found', 404);
    const item = await database
      .prepare('select name from inventory_items where id = ? and apartment_id = ?')
      .bind(itemId, apartmentId)
      .first<string>('name');
    if (item === null) throw new AppError('item_not_found', 404);
    if (expense.status === 'void') throw invalid('expense_void');
    const linked = await database
      .prepare('select item_id, kind from inventory_costs where expense_id = ?')
      .bind(expenseId)
      .first<{ item_id: string; kind: string }>();
    if (linked?.item_id === itemId && linked.kind === kind)
      return { statements: [], result: undefined };
    return {
      statements: [
        database
          .prepare(
            `insert into inventory_costs (expense_id, item_id, apartment_id, kind, linked_by, created_at) values (?, ?, ?, ?, ?, ?)
             on conflict (expense_id) do update set item_id = excluded.item_id, kind = excluded.kind,
               linked_by = excluded.linked_by, created_at = excluded.created_at`,
          )
          .bind(expenseId, itemId, apartmentId, kind, userId, nowIso()),
      ],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'inventory_item',
          entityId: itemId,
          action: 'cost_linked',
          details: { name: item, expense_id: expenseId, expense_title: expense.title, kind },
        },
      ],
      result: undefined,
    };
  });
}

export function unlinkCost(membership: Membership, expenseId: string) {
  requireAuthor(membership);
  const { apartmentId, userId } = membership;
  return writeApartment(apartmentId, async () => {
    const link = await db()
      .prepare(
        `select c.item_id, c.kind, i.name, x.title from inventory_costs c
         join inventory_items i on i.id = c.item_id join expenses x on x.id = c.expense_id
         where c.expense_id = ? and c.apartment_id = ?`,
      )
      .bind(expenseId, apartmentId)
      .first<{ item_id: string; kind: string; name: string; title: string }>();
    if (!link) throw new AppError('cost_not_linked', 404);
    return {
      statements: [
        db().prepare('delete from inventory_costs where expense_id = ?').bind(expenseId),
      ],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'inventory_item',
          entityId: link.item_id,
          action: 'cost_unlinked',
          details: {
            name: link.name,
            expense_id: expenseId,
            kind: link.kind,
            expense_title: link.title,
          },
        },
      ],
      result: undefined,
    };
  });
}

export async function inventory(apartmentId: string) {
  const { results } = await db()
    .prepare(
      `select i.id, i.name, i.notes, i.owner_type as ownerType, i.owner_id as ownerId, i.condition, i.status,
         i.created_at as createdAt,
         coalesce(sum(x.amount_minor) filter (where c.kind = 'purchase' and x.status <> 'void'), 0) as purchaseMinor,
         coalesce(sum(x.amount_minor) filter (where c.kind = 'maintenance' and x.status <> 'void'), 0) as maintenanceMinor,
         count(c.expense_id) as costCount,
         coalesce(max(x.status in ('provisional', 'disputed')), 0) as hasProvisional
       from inventory_items i
       left join inventory_costs c on c.item_id = i.id
       left join expenses x on x.id = c.expense_id
       where i.apartment_id = ? group by i.id order by lower(i.name), i.created_at`,
    )
    .bind(apartmentId)
    .all<{ hasProvisional: number }>();
  return results.map((row) => ({ ...row, hasProvisional: row.hasProvisional === 1 }));
}

export async function itemCosts(apartmentId: string, itemId: string) {
  const { results } = await db()
    .prepare(
      `select c.expense_id as expenseId, c.kind, x.title, x.amount_minor as amountMinor,
         x.expense_date as expenseDate, x.status
       from inventory_costs c join expenses x on x.id = c.expense_id
       where c.item_id = ? and c.apartment_id = ? order by x.expense_date desc`,
    )
    .bind(itemId, apartmentId)
    .all();
  return results;
}

export async function expenseItemLink(apartmentId: string, expenseId: string) {
  return db()
    .prepare(
      `select c.item_id as itemId, i.name as itemName, c.kind from inventory_costs c
       join inventory_items i on i.id = c.item_id where c.expense_id = ? and c.apartment_id = ?`,
    )
    .bind(expenseId, apartmentId)
    .first();
}

// Quick-add templates (FR-04.10) ---------------------------------------------

export type QuickAddInput = {
  title: string;
  amountMinor: number | null;
  categoryId: string | null;
  categoryDetail: string | null;
  splitMethod: SplitMethod;
  /** Null: shared equally by everyone who is a member when it is used. */
  participants: Participant[] | null;
};

/** Saves a template; saving one with the same title replaces it. */
export function saveQuickAdd(membership: Membership, input: QuickAddInput): Promise<string> {
  requireAuthor(membership);
  const { apartmentId, userId } = membership;
  const title = input.title.trim();
  const detail = input.categoryDetail?.trim() || null;
  if (title.length < 1 || title.length > 100) throw invalid('invalid_title');
  if (input.amountMinor !== null && (input.amountMinor <= 0 || input.amountMinor > MAX_AMOUNT))
    throw invalid('invalid_total');
  if (detail && !input.categoryId) throw invalid('category_detail_without_category');
  if (detail && detail.length > 60) throw invalid('category_detail_too_long');
  if (input.splitMethod === 'fixed' && input.amountMinor === null)
    throw invalid('fixed_split_needs_fixed_amount');
  if (input.participants === null && input.splitMethod !== 'equal') throw invalid('invalid_split');
  return writeApartment(apartmentId, async () => {
    await requireActiveCategory(apartmentId, input.categoryId);
    if (input.participants) {
      computeShares(input.amountMinor ?? 10_000, input.splitMethod, input.participants);
      await requireMembers(
        apartmentId,
        input.participants.map((p) => p.userId),
        'participant_not_member',
      );
    }
    const database = db();
    const existing = await database
      .prepare(
        'select id from expense_templates where apartment_id = ? and lower(title) = lower(?)',
      )
      .bind(apartmentId, title)
      .first<string>('id');
    if (!existing) {
      const count = await database
        .prepare('select count(*) as n from expense_templates where apartment_id = ?')
        .bind(apartmentId)
        .first<number>('n');
      if ((count ?? 0) >= MAX_TEMPLATES) throw invalid('too_many_templates');
    }
    const participants = input.participants
      ? JSON.stringify(
          input.participants.map((p) => ({
            user_id: p.userId,
            ...(p.basisPoints !== undefined ? { basis_points: p.basisPoints } : {}),
            ...(p.amountMinor !== undefined ? { amount_minor: p.amountMinor } : {}),
          })),
        )
      : null;
    const id = existing ?? newId();
    const now = nowIso();
    return {
      statements: [
        existing
          ? database
              .prepare(
                `update expense_templates set title = ?, amount_minor = ?, category_id = ?, category_detail = ?,
                   split_method = ?, participants = ?, updated_at = ? where id = ?`,
              )
              .bind(
                title,
                input.amountMinor,
                input.categoryId,
                detail,
                input.splitMethod,
                participants,
                now,
                id,
              )
          : database
              .prepare(
                `insert into expense_templates (id, apartment_id, title, amount_minor, category_id, category_detail,
                   split_method, participants, created_by, created_at, updated_at)
                 values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .bind(
                id,
                apartmentId,
                title,
                input.amountMinor,
                input.categoryId,
                detail,
                input.splitMethod,
                participants,
                userId,
                now,
                now,
              ),
      ],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'expense_template',
          entityId: id,
          action: existing ? 'updated' : 'created',
        },
      ],
      result: id,
    };
  });
}

export function deleteQuickAdd(membership: Membership, templateId: string) {
  requireAuthor(membership);
  const { apartmentId, userId } = membership;
  return writeApartment(apartmentId, async () => {
    const found = await db()
      .prepare('select 1 from expense_templates where id = ? and apartment_id = ?')
      .bind(templateId, apartmentId)
      .first();
    if (!found) throw new AppError('template_not_found', 404);
    return {
      statements: [db().prepare('delete from expense_templates where id = ?').bind(templateId)],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'expense_template',
          entityId: templateId,
          action: 'deleted',
        },
      ],
      result: undefined,
    };
  });
}

export async function quickAdds(apartmentId: string) {
  const { results } = await db()
    .prepare(
      `select id, title, amount_minor as amountMinor, category_id as categoryId, category_detail as categoryDetail,
         split_method as splitMethod, participants
       from expense_templates where apartment_id = ? order by title`,
    )
    .bind(apartmentId)
    .all<{ participants: string | null }>();
  return results.map((row) => ({
    ...row,
    participants: row.participants
      ? (
          JSON.parse(row.participants) as {
            user_id: string;
            basis_points?: number;
            amount_minor?: number;
          }[]
        ).map((p) => ({
          userId: p.user_id,
          ...(p.basis_points !== undefined ? { basisPoints: p.basis_points } : {}),
          ...(p.amount_minor !== undefined ? { amountMinor: p.amount_minor } : {}),
        }))
      : null,
  }));
}
