import { many, one, query } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { getSettings } from './settings.js';
import { accountSql, alertAccount } from './accounts.js';
import { whatsappFor } from './whatsapp.js';
import { normalizePhone } from '../lib/phone.js';

/** Dashboard notification + optional WhatsApp alert to the admin's own number. */
export async function notifyAdmin({ type, title, body, conversationId, accountId }) {
  await query('insert into admin_notifications (type, title, body, conversation_id, account_id) values ($1, $2, $3, $4, $5)', [
    type,
    title,
    body || null,
    conversationId || null,
    accountId || null,
  ]);
  const settings = await getSettings();
  if (settings.notify_admin_whatsapp && settings.admin_whatsapp_number) {
    try {
      const sender = await alertAccount();
      if (!sender) return;
      const from = conversationId && (await one(
        'select a.name from conversations c join whatsapp_accounts a on a.id = c.account_id where c.id = $1', [conversationId],
      ));
      // Alerts go to the owner's own phone, always from the first working number, so one chat stays open for them.
      // Note: free-form alerts only arrive if the admin number messaged that number in the last 24h.
      await (await whatsappFor(sender.id)).sendText(
        normalizePhone(settings.admin_whatsapp_number),
        `🔔 REVIVE PK${from ? ` (${from.name})` : ''}: ${title}${body ? `\n${body}` : ''}`,
      );
    } catch (err) {
      await logger.error('notify.admin_whatsapp', err, { type });
    }
  }
}

const VISIBLE = (accounts) => (accounts ? `(coalesce(n.account_id, c.account_id) is null or ${accountSql(accounts, 'coalesce(n.account_id, c.account_id)')})` : 'true');

export async function listNotifications({ unreadOnly = false, accounts = null, limit = 30 } = {}) {
  return many(
    `select n.*, c.customer_id, coalesce(n.account_id, c.account_id) as account_id from admin_notifications n left join conversations c on c.id = n.conversation_id
     where ${VISIBLE(accounts)} ${unreadOnly ? 'and n.read_at is null' : ''} order by n.created_at desc limit $1`,
    [Math.min(limit, 100)],
  );
}

export async function countUnread({ accounts = null } = {}) {
  const r = await one(
    `select count(*) as n from admin_notifications n left join conversations c on c.id = n.conversation_id
      where n.read_at is null and ${VISIBLE(accounts)}`,
  );
  return r.n;
}

export async function markNotificationsRead(ids, { accounts = null } = {}) {
  await query(
    `update admin_notifications set read_at = now() where id in (
       select n.id from admin_notifications n left join conversations c on c.id = n.conversation_id
        where n.read_at is null and ${VISIBLE(accounts)} and ($1::bigint[] is null or n.id = any($1)))`,
    [ids?.length ? ids : null],
  );
}
