import { many, one, query } from '../db/pool.js';
import { notifyAdmin } from './notifications.js';

export async function activateHandover({ conversation, customer, reason, category = 'other', triggeredBy }) {
  const existing = await one(`select * from human_handover where conversation_id = $1 and status = 'active'`, [conversation.id]);
  await query(`update conversations set mode = 'human', needs_attention = true where id = $1`, [conversation.id]);
  if (existing) return { handover: existing, alreadyActive: true };
  const handover = await one(
    `insert into human_handover (conversation_id, customer_id, reason, category, triggered_by)
     values ($1, $2, $3, $4, $5) on conflict do nothing returning *`,
    [conversation.id, customer.id, reason.slice(0, 1000), category, triggeredBy],
  );
  if (triggeredBy !== 'admin') await notifyAdmin({
    type: 'handover',
    title: `Human needed: ${customer.name || customer.profile_name || customer.wa_id}`,
    body: `${category.replace(/_/g, ' ')}: ${reason}`.slice(0, 500),
    conversationId: conversation.id,
  });
  return { handover, alreadyActive: false };
}

export async function resolveHandover(conversationId, adminId) {
  await query(
    `update human_handover set status = 'resolved', resolved_by = $2, resolved_at = now()
     where conversation_id = $1 and status = 'active'`,
    [conversationId, adminId || null],
  );
  return one(`update conversations set mode = 'ai', needs_attention = false where id = $1 returning *`, [conversationId]);
}

export async function listHandovers(status = 'active') {
  return many(
    `select h.*, c.name, c.profile_name, c.wa_id, conv.summary, conv.last_message_at
       from human_handover h join customers c on c.id = h.customer_id join conversations conv on conv.id = h.conversation_id
      where ($1::text is null or h.status = $1) order by h.created_at desc limit 200`,
    [status || null],
  );
}
