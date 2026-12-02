import { db } from '../lib/db.ts';

/** Which filter of the activity feed an entry belongs to (FR-10.3). */
export const ACTIVITY_GROUPS = ['expenses', 'disputes', 'payments', 'members', 'settings'] as const;
export type ActivityGroup = (typeof ACTIVITY_GROUPS)[number];

const GROUP = `(case
  when e.entity_type = 'expense' and e.action like 'dispute\\_%' escape '\\' then 'disputes'
  when e.entity_type in ('expense', 'inventory_item') then 'expenses'
  when e.entity_type in ('payment', 'offset', 'adjustment', 'settlement_period', 'deposit', 'debt_transfer') then 'payments'
  when e.entity_type in ('member', 'join_request', 'rejoin_invite', 'invite') then 'members'
  else 'settings' end)`;

export type ActivityEntry = {
  id: number;
  createdAt: string;
  actorId: string | null;
  entityType: string;
  entityId: string | null;
  action: string;
  details: unknown;
  /** What it is about, by name: an expense's title, a category, a room. */
  subject: string | null;
  amountMinor: number | null;
  personId: string | null;
  counterpartyId: string | null;
};

/** The apartment's timeline, newest first, paged by id. */
export async function activity(
  apartmentId: string,
  filter: {
    group: ActivityGroup | null;
    actorId: string | null;
    before: number | null;
    limit: number;
  },
): Promise<ActivityEntry[]> {
  const { results } = await db()
    .prepare(
      `select e.id, e.created_at as createdAt, e.actor_id as actorId, e.entity_type as entityType,
         e.entity_id as entityId, e.action, e.details,
         case e.entity_type
           when 'expense' then x.title
           when 'expense_template' then t.title
           when 'recurring_template' then rt.title
           when 'recurring_bill' then rbt.title
           when 'category' then c.name
           when 'budget' then bc.name
           when 'deposit' then dp.title
           when 'inventory_item' then coalesce(ii.name, json_extract(e.details, '$.name'))
           when 'room' then coalesce(rm.name, json_extract(e.details, '$.name'))
         end as subject,
         case e.entity_type
           when 'expense' then x.amount_minor
           when 'payment' then p.amount_minor
           when 'offset' then o.amount_minor
           when 'adjustment' then a.amount_minor
           when 'deposit' then json_extract(e.details, '$.amount_minor')
           when 'debt_transfer' then json_extract(e.details, '$.amount_minor')
         end as amountMinor,
         case e.entity_type
           when 'payment' then p.payer_id
           when 'offset' then o.initiator_id
           when 'adjustment' then a.debtor_id
           when 'member' then e.entity_id
           when 'join_request' then json_extract(e.details, '$.user_id')
           when 'rejoin_invite' then json_extract(e.details, '$.user_id')
           when 'deposit' then json_extract(e.details, '$.user_id')
           when 'room' then json_extract(e.details, '$.user_id')
           when 'debt_transfer' then json_extract(e.details, '$.debtor_id')
         end as personId,
         case e.entity_type
           when 'payment' then p.recipient_id
           when 'offset' then o.counterparty_id
           when 'adjustment' then a.creditor_id
           when 'deposit' then json_extract(e.details, '$.counterparty_id')
           when 'debt_transfer' then json_extract(e.details, '$.creditor_id')
         end as counterpartyId
       from audit_events e
       left join expenses x on e.entity_type = 'expense' and x.id = e.entity_id
       left join expense_templates t on e.entity_type = 'expense_template' and t.id = e.entity_id
       left join recurring_templates rt on e.entity_type = 'recurring_template' and rt.id = e.entity_id
       left join recurring_instances ri on e.entity_type = 'recurring_bill' and ri.id = e.entity_id
       left join recurring_templates rbt on rbt.id = ri.template_id
       left join expense_categories c on e.entity_type = 'category' and c.id = e.entity_id
       left join expense_categories bc on e.entity_type = 'budget' and bc.id = json_extract(e.details, '$.category_id')
       left join payments p on e.entity_type = 'payment' and p.id = e.entity_id
       left join offsets o on e.entity_type = 'offset' and o.id = e.entity_id
       left join adjustments a on e.entity_type = 'adjustment' and a.id = e.entity_id
       left join deposits dp on e.entity_type = 'deposit' and dp.id = e.entity_id
       left join inventory_items ii on e.entity_type = 'inventory_item' and ii.id = e.entity_id
       left join rooms rm on e.entity_type = 'room' and rm.id = e.entity_id
       where e.apartment_id = ?1 and (?2 is null or e.id < ?2) and (?3 is null or e.actor_id = ?3)
         and (?4 is null or ${GROUP} = ?4)
       order by e.id desc limit ?5`,
    )
    .bind(apartmentId, filter.before, filter.actorId, filter.group, filter.limit)
    .all<Omit<ActivityEntry, 'details'> & { details: string }>();
  return results.map((row) => ({
    ...row,
    amountMinor: row.amountMinor === null ? null : Number(row.amountMinor),
    details: JSON.parse(row.details) as unknown,
  }));
}
