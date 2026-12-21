import { many, query } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { getSettings } from './settings.js';
import { whatsapp, isWhatsAppConfigured } from './whatsapp.js';
import { normalizePhone } from '../lib/phone.js';

/** Dashboard notification + optional WhatsApp alert to the admin's own number. */
export async function notifyAdmin({ type, title, body, conversationId }) {
  await query('insert into admin_notifications (type, title, body, conversation_id) values ($1, $2, $3, $4)', [
    type,
    title,
    body || null,
    conversationId || null,
  ]);
  const settings = await getSettings();
  if (settings.notify_admin_whatsapp && settings.admin_whatsapp_number && isWhatsAppConfigured()) {
    try {
      // Note: free-form alerts only arrive if the admin number messaged the business in the last 24h.
      await whatsapp.sendText(normalizePhone(settings.admin_whatsapp_number), `🔔 REVIVE PK: ${title}${body ? `\n${body}` : ''}`);
    } catch (err) {
      await logger.error('notify.admin_whatsapp', err, { type });
    }
  }
}

export async function listNotifications({ unreadOnly = false, limit = 30 } = {}) {
  return many(
    `select n.*, c.customer_id from admin_notifications n left join conversations c on c.id = n.conversation_id
     ${unreadOnly ? 'where n.read_at is null' : ''} order by n.created_at desc limit $1`,
    [Math.min(limit, 100)],
  );
}

export async function markNotificationsRead(ids) {
  if (ids?.length) await query('update admin_notifications set read_at = now() where id = any($1) and read_at is null', [ids]);
  else await query('update admin_notifications set read_at = now() where read_at is null');
}
