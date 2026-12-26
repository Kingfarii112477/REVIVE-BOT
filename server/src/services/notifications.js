import { many, one, query } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { getSettings } from './settings.js';
import { accountSql, alertAccounts } from './accounts.js';
import { clientFor } from './whatsapp.js';
import { normalizePhone } from '../lib/phone.js';

/**
 * Send a text to a phone of the team (alerts, dispatch slips) through the first number that accepts it.
 * A number that is not registered, blocked or expired must never swallow an alert: the next one is tried.
 * Returns the id of the account that sent it, null when no number is connected; throws when every number failed.
 */
export async function sendToTeam(phone, text) {
  const problems = [];
  for (const account of await alertAccounts()) {
    try {
      await clientFor(account).sendText(phone, text);
      if (problems.length) logger.warn(`team message sent through ${account.name}; refused by ${problems.map((p) => p.message).join('; ')}`);
      return account.id;
    } catch (err) {
      problems.push(Object.assign(err, { message: `${account.name}: ${err.message}` }));
    }
  }
  if (problems.length) throw Object.assign(problems[0], { message: problems.map((p) => p.message).join('; ') });
  return null;
}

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
      const from = conversationId && (await one(
        'select a.name from conversations c join whatsapp_accounts a on a.id = c.account_id where c.id = $1', [conversationId],
      ));
      // Alerts go to the owner's own phone, normally from the same number, so one chat stays open for them.
      // Note: free-form alerts only arrive if the admin number messaged that number in the last 24h (see noteUndelivered).
      await sendToTeam(
        normalizePhone(settings.admin_whatsapp_number),
        `🔔 REVIVE PK${from ? ` (${from.name})` : ''}: ${title}${body ? `\n${body}` : ''}`,
      );
    } catch (err) {
      await logger.error('notify.admin_whatsapp', err, { type });
    }
  }
}

/**
 * Meta accepts an alert and only later reports that it was not delivered, mostly because the owner has not written to
 * that number for 24 hours. Without this note the owner would never know. At most one note a day.
 */
export async function noteUndelivered(status, account) {
  if (status.status !== 'failed') return;
  const settings = await getSettings();
  const team = [settings.admin_whatsapp_number, settings.dispatch_whatsapp_number].map((n) => n && normalizePhone(n)).filter(Boolean);
  if (!team.includes(normalizePhone(status.recipient_id))) return;
  const e = status.errors?.[0];
  const number = account.display_phone || account.name;
  await query(
    `insert into admin_notifications (type, title, body, account_id)
     select 'alert_undelivered', $1::text, $2::text, $3::smallint
      where not exists (select 1 from admin_notifications where type = 'alert_undelivered' and created_at > now() - interval '1 day')`,
    ['WhatsApp alerts are not reaching your phone',
      `Send any message from ${status.recipient_id} to ${number}: WhatsApp delivers alerts only for 24 hours after your last message to that number.${e ? ` (${e.code}: ${e.title || e.message || ''})` : ''}`,
      account.id],
  );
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
