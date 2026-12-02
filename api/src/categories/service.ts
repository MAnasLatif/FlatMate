import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { nowIso } from '../lib/time.ts';
import { writeApartment } from '../lib/write.ts';

export type Category = { id: string; name: string };

/** The apartment's categories in use, by name. */
export async function listCategories(apartmentId: string): Promise<Category[]> {
  const { results } = await db()
    .prepare(
      `select id, name from expense_categories
       where apartment_id = ? and archived_at is null order by name`,
    )
    .bind(apartmentId)
    .all<Category>();
  return results;
}

/** "Other" stays as it is, for anything that fits nowhere else. */
const isOther = (name: string) => name.trim().toLowerCase() === 'other';

async function categoryIn(apartmentId: string, categoryId: string) {
  const row = await db()
    .prepare('select name, archived_at from expense_categories where id = ? and apartment_id = ?')
    .bind(categoryId, apartmentId)
    .first<{ name: string; archived_at: string | null }>();
  if (!row) throw new AppError('category_not_found', 404);
  if (isOther(row.name)) throw new AppError('category_fixed', 403);
  return row;
}

export function addCategory(apartmentId: string, adminId: string, name: string) {
  return writeApartment(apartmentId, async () => {
    const id = newId();
    return {
      statements: [
        db()
          .prepare(
            'insert into expense_categories (id, apartment_id, name, created_at) values (?, ?, ?, ?)',
          )
          .bind(id, apartmentId, name, nowIso()),
      ],
      events: [
        {
          apartmentId,
          actorId: adminId,
          entityType: 'category',
          entityId: id,
          action: 'created',
          details: { name },
        },
      ],
      result: id,
    };
  });
}

export function renameCategory(
  apartmentId: string,
  adminId: string,
  categoryId: string,
  name: string,
) {
  return writeApartment(apartmentId, async () => {
    const current = await categoryIn(apartmentId, categoryId);
    if (isOther(name)) throw new AppError('category_fixed', 403);
    return {
      statements: [
        db().prepare('update expense_categories set name = ? where id = ?').bind(name, categoryId),
      ],
      events: [
        {
          apartmentId,
          actorId: adminId,
          entityType: 'category',
          entityId: categoryId,
          action: 'renamed',
          details: { from: current.name, to: name },
        },
      ],
      result: undefined,
    };
  });
}

/** Stops offering a category. Expenses already in it keep it. */
export function archiveCategory(apartmentId: string, adminId: string, categoryId: string) {
  return writeApartment(apartmentId, async () => {
    const current = await categoryIn(apartmentId, categoryId);
    if (current.archived_at) return { statements: [], result: undefined };
    return {
      statements: [
        db()
          .prepare('update expense_categories set archived_at = ? where id = ?')
          .bind(nowIso(), categoryId),
      ],
      events: [
        {
          apartmentId,
          actorId: adminId,
          entityType: 'category',
          entityId: categoryId,
          action: 'archived',
        },
      ],
      result: undefined,
    };
  });
}
