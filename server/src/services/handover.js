import { many, one, query } from '../db/pool.js';
import { accountSql } from './accounts.js';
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
  // The admin already knows when they took over themselves (dashboard or phone).
  if (triggeredBy !== 'admin' && triggeredBy !== 'phone') await notifyAdmin({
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

/** Chats where the AI is paused, and in how many of them the customer wrote last. */
export async function countPaused({ accounts = null } = {}) {
  return one(
    `select count(*)::int as paused,
            count(*) filter (where last_inbound_at > coalesce(last_outbound_at, '-infinity'))::int as unanswered
       from conversations where mode = 'human' and ${accountSql(accounts, 'account_id')}`,
  );
}

/** "Resume AI" for every paused chat of these accounts at once. Sends nothing. Returns the number resumed. */
export async function resolveAllHandovers(adminId, { accounts = null } = {}) {
  const { resumed } = await one(
    `with chats as (
       update conversations set mode = 'ai', needs_attention = false
        where mode = 'human' and ${accountSql(accounts, 'account_id')} returning id
     ), closed as (
       update human_handover set status = 'resolved', resolved_by = $1, resolved_at = now()
        where status = 'active' and conversation_id in (select id from chats)
     )
     select count(*)::int as resumed from chats`,
    [adminId],
  );
  return resumed;
}

export async function listHandovers(status = 'active', { accounts = null } = {}) {
  return many(
    `select h.*, c.account_id, c.name, c.profile_name, c.wa_id, conv.summary, conv.last_message_at
       from human_handover h join customers c on c.id = h.customer_id join conversations conv on conv.id = h.conversation_id
      where ($1::text is null or h.status = $1) and ${accountSql(accounts, 'c.account_id')} order by h.created_at desc limit 200`,
    [status || null],
  );
}

/**
 * Hand chats the owner took over from the WhatsApp Business app back to the AI once
 * the owner has not replied from the phone for `hours`. Returns the number resumed.
 */
export async function resumeIdlePhoneHandovers(hours) {
  if (!(hours > 0)) return 0;
  const rows = await many(
    `select h.conversation_id from human_handover h
      where h.status = 'active' and h.triggered_by = 'phone'
        and coalesce((select max(m.created_at) from messages m
                       where m.conversation_id = h.conversation_id and m.sender = 'admin'), h.created_at)
            < now() - make_interval(mins => $1::int)`,
    [Math.round(hours * 60)],
  );
  for (const r of rows) await resolveHandover(r.conversation_id, null);
  return rows.length;
}
