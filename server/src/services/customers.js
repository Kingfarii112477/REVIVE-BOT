import { many, one, query } from '../db/pool.js';

export async function upsertCustomerAndConversation(waId, profileName) {
  const customer = await one(
    `insert into customers (wa_id, profile_name, phone) values ($1, $2, $1)
     on conflict (wa_id) do update set profile_name = coalesce(excluded.profile_name, customers.profile_name)
     returning *, (xmax = 0) as is_new`,
    [waId, profileName || null],
  );
  const conversation = await one(
    `insert into conversations (customer_id) values ($1)
     on conflict (customer_id) do update set customer_id = excluded.customer_id
     returning *, (xmax = 0) as is_new`,
    [customer.id],
  );
  return { customer, conversation };
}

export async function getCustomer(id) {
  return one('select * from customers where id = $1', [id]);
}

export async function getCustomerByWaId(waId) {
  return one('select * from customers where wa_id = $1', [waId]);
}

const EDITABLE = ['name', 'phone', 'city', 'address', 'customer_type', 'language', 'tags', 'notes', 'opted_out'];

export async function updateCustomer(id, data) {
  const cols = EDITABLE.filter((f) => data[f] !== undefined);
  if (!cols.length) return getCustomer(id);
  const sets = cols.map((c, i) => `${c} = $${i + 2}`);
  if (data.opted_out !== undefined) sets.push(`opted_out_at = case when $${cols.indexOf('opted_out') + 2} then now() else null end`);
  return one(`update customers set ${sets.join(', ')} where id = $1 returning *`, [id, ...cols.map((c) => data[c])]);
}

export async function addCustomerTags(id, tags) {
  const clean = [...new Set((tags || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean))].slice(0, 20);
  if (!clean.length) return;
  await query(
    `update customers set tags = (select array(select distinct unnest(tags || $2::text[]))) where id = $1`,
    [id, clean],
  );
}

export async function listCustomers({ q, type, tag, limit = 50, offset = 0 }) {
  const where = [];
  const params = [];
  const p = (v) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (q) where.push(`(lower(coalesce(c.name,'') || ' ' || coalesce(c.profile_name,'') || ' ' || c.wa_id || ' ' || coalesce(c.city,'')) like ${p(`%${q.toLowerCase()}%`)})`);
  if (type) where.push(`c.customer_type = ${p(type)}`);
  if (tag) where.push(`${p(tag.toLowerCase())} = any(c.tags)`);
  const rows = await many(
    `select c.*, conv.id as conversation_id, conv.mode, conv.last_message_at,
            (select count(*) from orders o where o.customer_id = c.id and o.status <> 'cancelled') as order_count,
            (select coalesce(sum(o.total),0) from orders o where o.customer_id = c.id
               and o.status in ('confirmed','preparing_dispatch','dispatched','in_transit','delivered')) as lifetime_value,
            count(*) over() as total_count
       from customers c left join conversations conv on conv.customer_id = c.id
       ${where.length ? `where ${where.join(' and ')}` : ''}
       order by coalesce(conv.last_message_at, c.created_at) desc
       limit ${Math.min(Number(limit) || 50, 200)} offset ${Math.max(Number(offset) || 0, 0)}`,
    params,
  );
  return { items: rows.map(({ total_count, ...r }) => r), total: rows[0]?.total_count ?? 0 };
}

export function within24hWindow(customer, now = Date.now()) {
  if (!customer?.last_inbound_at) return false;
  return now - new Date(customer.last_inbound_at).getTime() < 24 * 60 * 60 * 1000;
}
