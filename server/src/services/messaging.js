import { many, one, query } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { whatsappFor } from './whatsapp.js';
import { classifyFailure } from './accounts.js';
import { within24hWindow } from './customers.js';
import { noteUndelivered } from './notifications.js';
import { onSummaryDelivered } from './orders.js';

/** Store an inbound message. Returns null when this WhatsApp message id was already processed. */
export async function saveInbound({ conversation, customer, waMessageId, type, body, mediaId, metadata, timestamp }) {
  const row = await one(
    `insert into messages (conversation_id, customer_id, direction, sender, type, body, media_id, wa_message_id, status, metadata)
     values ($1, $2, 'inbound', 'customer', $3, $4, $5, $6, 'received', $7)
     on conflict (wa_message_id) do nothing returning *`,
    [conversation.id, customer.id, type, body, mediaId || null, waMessageId,
      JSON.stringify({ ...(metadata || {}), ...(timestamp ? { wa_timestamp: timestamp } : {}) })],
  );
  if (!row) return null;
  await query(
    `update conversations set last_message_at = now(), last_inbound_at = now(), unread_count = unread_count + 1,
            status = 'open', followup_count = 0 where id = $1`,
    [conversation.id],
  );
  await query('update customers set last_inbound_at = now() where id = $1', [customer.id]);
  return row;
}

/**
 * Store a message the business sent from the WhatsApp Business app on the same number
 * (coexistence "message echo"). Returns null when this message id was already stored.
 */
export async function saveOwnerEcho({ conversation, customer, waMessageId, type, body, mediaId, metadata, timestamp }) {
  const row = await one(
    `insert into messages (conversation_id, customer_id, direction, sender, type, body, media_id, wa_message_id, status, metadata)
     values ($1, $2, 'outbound', 'admin', $3, $4, $5, $6, 'sent', $7)
     on conflict (wa_message_id) do nothing returning *`,
    [conversation.id, customer.id, type, body, mediaId || null, waMessageId,
      JSON.stringify({ ...(metadata || {}), source: 'whatsapp_business_app', ...(timestamp ? { wa_timestamp: timestamp } : {}) })],
  );
  if (!row) return null;
  await query(
    `update conversations set last_message_at = now(), last_outbound_at = now(),
            admin_message_count = admin_message_count + 1, unread_count = 0 where id = $1`,
    [conversation.id],
  );
  return row;
}

const RETRYABLE_CODES = new Set([4, 80007, 130429, 131056, 131000]);

/** Rate limits and temporary server errors are worth another try; bad requests are not. */
export function isRetryableSendError(err) {
  const status = Number(err?.status);
  return status === 429 || status >= 500 || RETRYABLE_CODES.has(Number(err?.details?.code));
}

/**
 * Send a message to a customer through the WhatsApp Cloud API and record it.
 * kind: text | image | video | buttons | template | audio (audio: { mediaId, voice } of uploaded media)
 * retries: extra attempts on rate limits / temporary errors (same message row, never duplicated on success).
 * Never records a fake success: when the API is unavailable the message is stored as failed.
 */
export async function sendToCustomer({
  conversation, customer, sender, kind = 'text', text, imageUrl, imageMediaId, videoUrl, buttons, template, audio, metadata = {}, retries = 0,
}) {
  // The reply leaves through the number the customer wrote to. A mix-up is a bug: stop before anything is sent.
  if (!customer.account_id || customer.account_id !== conversation.account_id || customer.id !== conversation.customer_id) {
    throw new Error(`Refusing to send: conversation ${conversation.id} and customer ${customer.id} belong to different WhatsApp accounts`);
  }
  const row = await one(
    `insert into messages (conversation_id, customer_id, direction, sender, type, body, media_url, status, metadata)
     values ($1, $2, 'outbound', $3, $4, $5, $6, 'queued', $7) returning *`,
    [
      conversation.id,
      customer.id,
      sender,
      kind === 'buttons' ? 'interactive' : kind,
      kind === 'template' ? template.rendered || `[template:${template.name}] ${(template.params || []).join(' | ')}` : text,
      imageUrl || videoUrl || template?.headerImage || null,
      JSON.stringify({ ...metadata, ...(buttons ? { buttons } : {}), ...(audio ? { voice: audio.voice !== false, ...audio.meta } : {}) }),
    ],
  );
  const mediaId = audio?.mediaId || imageMediaId;
  if (mediaId) await query('update messages set media_id = $2 where id = $1', [row.id, mediaId]);
  try {
    const whatsapp = await whatsappFor(customer.account_id);
    let result;
    for (let attempt = 0; ; attempt++) {
      try {
        if (kind === 'image' && imageMediaId) result = await whatsapp.sendImageId(customer.wa_id, imageMediaId, text);
        else if (kind === 'image') result = await whatsapp.sendImage(customer.wa_id, imageUrl, text);
        else if (kind === 'video') result = await whatsapp.sendVideo(customer.wa_id, videoUrl, text);
        else if (kind === 'buttons') result = await whatsapp.sendButtons(customer.wa_id, text, buttons);
        else if (kind === 'template') result = await whatsapp.sendTemplate(customer.wa_id, template.name, template.language, template.params, { headerImage: template.headerImage });
        else if (kind === 'audio') result = await whatsapp.sendAudio(customer.wa_id, audio.mediaId, { voice: audio.voice !== false });
        else result = await whatsapp.sendText(customer.wa_id, text);
        break;
      } catch (err) {
        if (attempt >= retries || !isRetryableSendError(err)) throw err;
        await new Promise((r) => setTimeout(r, process.env.NODE_ENV === 'test' ? 5 : 1500 * (attempt + 1)));
      }
    }

    const counterCol = sender === 'ai' ? 'ai_message_count' : sender === 'admin' ? 'admin_message_count' : null;
    await query(`update messages set status = 'sent', wa_message_id = $2 where id = $1`, [row.id, result.waMessageId]);
    await query(
      `update conversations set last_message_at = now(), last_outbound_at = now()
              ${counterCol ? `, ${counterCol} = ${counterCol} + 1` : ''} where id = $1`,
      [conversation.id],
    );
    return { ...row, status: 'sent', wa_message_id: result.waMessageId, ok: true };
  } catch (err) {
    await query(`update messages set status = 'failed', error = $2 where id = $1`, [row.id, err.message.slice(0, 1000)]);
    await logger.error('whatsapp.send', err, { conversationId: conversation.id, accountId: customer.account_id, kind });
    return { ...row, status: 'failed', error: err.message, ok: false, failure: classifyFailure(err) };
  }
}

/**
 * Business-initiated message: free-form text inside the 24h customer-service window,
 * an approved template outside it. Returns { ok, reason }.
 */
export async function sendBusinessInitiated({ conversation, customer, sender, text, templateName, templateLanguage, templateParams, metadata }) {
  if (within24hWindow(customer)) {
    const r = await sendToCustomer({ conversation, customer, sender, text, metadata });
    return { ok: r.ok, via: 'text', reason: r.error, failure: r.failure };
  }
  if (templateName) {
    const r = await sendToCustomer({
      conversation,
      customer,
      sender,
      kind: 'template',
      template: { name: templateName, language: templateLanguage, params: templateParams || [] },
      metadata,
    });
    return { ok: r.ok, via: 'template', reason: r.error, failure: r.failure };
  }
  return { ok: false, via: null, reason: 'Outside the 24-hour window and no approved template is configured' };
}

const STATUS_ORDER = ['queued', 'sent', 'delivered', 'read', 'failed'];

/**
 * account: the number the status arrived for; a status can only change messages of that account.
 * Receipts are most of the webhook traffic, so this is one trip to the database.
 */
export async function applyStatusUpdate(status, account) {
  const next = status.status;
  // "sent" says nothing new: the message was saved as sent when Meta accepted it.
  if (!STATUS_ORDER.includes(next) || next === 'queued' || next === 'sent') return;
  const err = status.errors?.[0] ? `${status.errors[0].code}: ${status.errors[0].title || status.errors[0].message || ''}` : null;
  // sent < delivered < read; failed is terminal. Never downgrade, also when two receipts are handled side by side.
  const msg = await one(
    `with msg as (
       select m.id, exists (select 1 from orders o where o.summary_wa_message_id = m.wa_message_id and o.status = 'summary_sent') as summary_waits
         from messages m join conversations c on c.id = m.conversation_id where m.wa_message_id = $1 and c.account_id = $2
     ), changed as (
       update messages m set status = $3, error = coalesce($4, m.error) from msg
        where m.id = msg.id and ($3 = 'failed' or coalesce(array_position($5::text[], m.status::text), 1) < array_position($5::text[], $3::text))
       returning m.id
     )
     select msg.id, msg.summary_waits, exists (select 1 from changed) as changed from msg`,
    [status.id, account.id, next, err, STATUS_ORDER],
  );
  if (!msg) return noteUndelivered(status, account); // not a chat message: perhaps an alert to the team's own phone
  // The order summary reached the customer: the order now waits for their approval.
  if (msg.changed && msg.summary_waits && next !== 'failed') await onSummaryDelivered(status.id);
}

export async function getHistory(conversationId, limit) {
  const rows = await many(
    `select * from (select * from messages where conversation_id = $1 order by id desc limit $2) m
     order by id asc`,
    [conversationId, limit],
  );
  return rows;
}
