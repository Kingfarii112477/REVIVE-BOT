import { many, one } from '../db/pool.js';
import { accountSql } from './accounts.js';
import { notifyAdmin } from './notifications.js';
import { addCustomerTags } from './customers.js';
import { query } from '../db/pool.js';

export async function createWholesaleLead({ customer, conversation, data }) {
  const existing = await one(
    `select id from wholesale_leads where customer_id = $1 and status in ('new','contacted','negotiating')
     order by created_at desc limit 1`,
    [customer.id],
  );
  const fields = [data.business_name, data.contact_name, data.city, data.approx_quantity || null, data.categories, data.contact_number, data.notes];
  let lead;
  if (existing) {
    lead = await one(
      `update wholesale_leads set business_name = coalesce($2, business_name), contact_name = coalesce($3, contact_name),
              city = coalesce($4, city), approx_quantity = coalesce($5, approx_quantity), categories = coalesce($6, categories),
              contact_number = coalesce($7, contact_number), notes = coalesce($8, notes)
        where id = $1 returning *`,
      [existing.id, ...fields],
    );
  } else {
    lead = await one(
      `insert into wholesale_leads (customer_id, conversation_id, business_name, contact_name, city, approx_quantity, categories, contact_number, notes)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *`,
      [customer.id, conversation.id, ...fields],
    );
    await notifyAdmin({
      type: 'wholesale_lead',
      title: `New wholesale lead: ${data.business_name || data.contact_name || customer.wa_id}`,
      body: [data.city, data.approx_quantity ? `${data.approx_quantity} pairs` : null, data.categories].filter(Boolean).join(' · '),
      conversationId: conversation.id,
    });
  }
  await query(`update customers set customer_type = 'wholesale' where id = $1`, [customer.id]);
  await query(`update conversations set intent = 'wholesale' where id = $1`, [conversation.id]);
  await addCustomerTags(customer.id, ['wholesale']);
  return { lead, updated: Boolean(existing) };
}

export async function listWholesaleLeads({ status, accounts = null } = {}) {
  return many(
    `select l.*, c.account_id, c.wa_id, c.profile_name, c.name as customer_name from wholesale_leads l join customers c on c.id = l.customer_id
      where ($1::text is null or l.status = $1) and ${accountSql(accounts, 'c.account_id')} order by l.created_at desc limit 500`,
    [status || null],
  );
}

export async function updateWholesaleLead(id, data) {
  const allowed = ['status', 'notes', 'business_name', 'contact_name', 'city', 'approx_quantity', 'categories', 'contact_number'];
  const cols = allowed.filter((f) => data[f] !== undefined);
  if (!cols.length) return one('select * from wholesale_leads where id = $1', [id]);
  return one(`update wholesale_leads set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} where id = $1 returning *`, [
    id,
    ...cols.map((c) => data[c]),
  ]);
}
