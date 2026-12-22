import { config } from '../config.js';
import { one, query } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { normalizePhone } from '../lib/phone.js';
import { runAgent } from '../agent/agent.js';
import { addCustomerTags, upsertCustomerAndConversation } from '../services/customers.js';
import { activateHandover } from '../services/handover.js';
import { applyStatusUpdate, saveInbound, saveOwnerEcho, sendToCustomer } from '../services/messaging.js';
import { notifyAdmin } from '../services/notifications.js';
import { changeOrderStatus, getOrderByNumber, orderConfirmedText, OrderError } from '../services/orders.js';
import { getSettings } from '../services/settings.js';
import { whatsapp } from '../services/whatsapp.js';

const GREETING_RE =
  /^(hi+|hii+|hello+|helo|hey+|hy|salam|salaam|slam|aoa|a\.o\.a|assalam[\s-]*o?[\s-]*alaikum|asalam[\s-]*o?[\s-]*alaikum|assalamualaikum|السلام علیکم|السلام عليكم)[\s!.?,👋🙂😊]*$/i;

const pending = new Set();
const queues = new Map(); // conversationId -> { timer, running, rerun }

function track(promise) {
  pending.add(promise);
  promise.finally(() => pending.delete(promise));
  return promise;
}

/** Test helper: resolves once all in-flight processing has finished. */
export async function waitForIdle() {
  for (let i = 0; i < 200; i++) {
    const timers = [...queues.values()].some((q) => q.timer || q.running);
    if (!pending.size && !timers) return;
    await Promise.allSettled([...pending]);
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Resolves once no webhook processing or debounced agent run is pending (capped at maxMs). */
export async function whenIdle({ maxMs = 5 * 60 * 1000 } = {}) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const busy = [...queues.values()].some((q) => q.timer || q.running);
    if (!pending.size && !busy) return;
    await Promise.allSettled([...pending]);
    await new Promise((r) => setTimeout(r, 100));
  }
}

export function handleWebhookPayload(payload) {
  return track(processPayload(payload));
}

async function processPayload(payload) {
  if (payload?.object !== 'whatsapp_business_account') return;
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field !== 'messages' && change.field !== 'smb_message_echoes') continue;
      const value = change.value || {};
      const phoneId = value.metadata?.phone_number_id;
      if (config.whatsapp.phoneNumberId && phoneId && phoneId !== config.whatsapp.phoneNumberId) continue;
      if (change.field === 'smb_message_echoes') {
        for (const echo of value.message_echoes || value.messages || []) {
          await handleOwnerEcho(echo).catch((err) => logger.error('webhook.echo', err, { id: echo?.id }));
        }
        continue;
      }
      for (const status of value.statuses || []) {
        await applyStatusUpdate(status).catch((err) => logger.error('webhook.status', err));
      }
      const contacts = new Map((value.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
      for (const msg of value.messages || []) {
        await handleInbound(msg, contacts.get(msg.from)).catch((err) => logger.error('webhook.inbound', err, { id: msg.id }));
      }
    }
  }
}

export function parseInbound(msg) {
  const out = { type: msg.type, body: null, mediaId: null, metadata: {} };
  switch (msg.type) {
    case 'text':
      out.body = msg.text?.body || '';
      break;
    case 'image':
    case 'video':
    case 'document':
    case 'audio':
    case 'sticker':
      out.mediaId = msg[msg.type]?.id || null;
      out.body = msg[msg.type]?.caption || null;
      out.metadata.mime_type = msg[msg.type]?.mime_type;
      break;
    case 'interactive': {
      const r = msg.interactive?.button_reply || msg.interactive?.list_reply || {};
      out.body = r.title || '';
      out.metadata.reply_id = r.id;
      break;
    }
    case 'button':
      out.body = msg.button?.text || '';
      out.metadata.reply_id = msg.button?.payload;
      break;
    case 'location': {
      const l = msg.location || {};
      out.body = [l.name, l.address, l.latitude != null ? `(${l.latitude}, ${l.longitude})` : null].filter(Boolean).join(' ');
      break;
    }
    case 'reaction':
      out.body = msg.reaction?.emoji || '';
      out.metadata.reacted_to = msg.reaction?.message_id;
      break;
    default:
      out.body = null;
  }
  if (msg.context?.id) out.metadata.reply_to = msg.context.id;
  return out;
}

function matchesKeyword(text, keywords, { exact = false } = {}) {
  const t = String(text || '').trim().toLowerCase();
  if (!t) return false;
  return keywords.some((k) => (exact ? t === k : new RegExp(`(^|\\s)${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|\\s|[!.?,])`, 'i').test(t)));
}

/**
 * A reply the owner sent from the WhatsApp Business app on this number (coexistence).
 * Record it in the chat and pause the AI for this customer so both don't answer.
 */
async function handleOwnerEcho(echo) {
  const to = normalizePhone(echo?.to);
  if (!to || !echo?.id) return;
  const parsed = parseInbound(echo);
  const { customer, conversation } = await upsertCustomerAndConversation(to, null);
  const saved = await saveOwnerEcho({
    conversation,
    customer,
    waMessageId: echo.id,
    type: parsed.type,
    body: parsed.body,
    mediaId: parsed.mediaId,
    metadata: parsed.metadata,
    timestamp: echo.timestamp ? new Date(Number(echo.timestamp) * 1000) : null,
  });
  if (!saved || parsed.type === 'reaction') return;
  const active = await one(`select 1 from human_handover where conversation_id = $1 and status = 'active'`, [conversation.id]);
  if (!active) {
    await activateHandover({
      conversation,
      customer,
      reason: 'Replied from the WhatsApp Business app',
      category: 'admin',
      triggeredBy: 'phone',
    });
  } else {
    await query(`update conversations set mode = 'human' where id = $1`, [conversation.id]);
  }
  // The owner is handling it on the phone; no dashboard alert needed.
  await query(`update conversations set needs_attention = false where id = $1`, [conversation.id]);
}

async function handleInbound(msg, profileName) {
  if (!msg?.from || !msg?.id) return;
  if (msg.type === 'unsupported' || msg.type === 'system' || msg.type === 'ephemeral') return;
  const parsed = parseInbound(msg);
  const { customer, conversation } = await upsertCustomerAndConversation(msg.from, profileName);
  const saved = await saveInbound({
    conversation,
    customer,
    waMessageId: msg.id,
    type: parsed.type,
    body: parsed.body,
    mediaId: parsed.mediaId,
    metadata: parsed.metadata,
    timestamp: msg.timestamp ? new Date(Number(msg.timestamp) * 1000) : null,
  });
  if (!saved) return; // duplicate delivery from Meta
  whatsapp.markRead(msg.id).catch(() => {});
  if (parsed.type === 'reaction') return;

  const settings = await getSettings();
  const ctx = { conversation, customer };
  const text = parsed.body || '';

  // 1. Consent: opt-out / opt-in for follow-ups and promotional messages.
  if (parsed.type === 'text' && matchesKeyword(text, settings.opt_out_keywords, { exact: true })) {
    await query('update customers set opted_out = true, opted_out_at = now() where id = $1', [customer.id]);
    await sendToCustomer({ ...ctx, sender: 'system', text: 'You have been unsubscribed from REVIVE PK follow-up messages. Reply START anytime to subscribe again. You can still message us whenever you like. 🙏' });
    return;
  }
  if (parsed.type === 'text' && customer.opted_out && matchesKeyword(text, settings.opt_in_keywords, { exact: true })) {
    await query('update customers set opted_out = false, opted_out_at = null where id = $1', [customer.id]);
    await sendToCustomer({ ...ctx, sender: 'system', text: 'Welcome back! ♻️ You are subscribed to REVIVE PK updates again.' });
    return;
  }

  // 2. Deterministic order confirmation from the Confirm button.
  const replyId = parsed.metadata.reply_id || '';
  if (replyId.startsWith('confirm_order:')) {
    const handled = await confirmFromButton(replyId.slice('confirm_order:'.length), ctx, settings);
    if (handled) return;
  }

  // 3. Human takeover: AI stays silent.
  const fresh = await one('select mode from conversations where id = $1', [conversation.id]);
  if (fresh.mode === 'human') {
    await query('update conversations set needs_attention = true where id = $1', [conversation.id]);
    const unread = await one('select 1 from admin_notifications where conversation_id = $1 and read_at is null limit 1', [conversation.id]);
    if (!unread) {
      await notifyAdmin({
        type: 'human_message',
        title: `New message from ${customer.name || customer.profile_name || customer.wa_id}`,
        body: text.slice(0, 200) || `[${parsed.type}]`,
        conversationId: conversation.id,
      });
    }
    const byPhone = await one(
      `select 1 from human_handover where conversation_id = $1 and status = 'active' and triggered_by = 'phone'`,
      [conversation.id],
    );
    if (settings.human_mode_auto_reply && !byPhone) {
      await sendToCustomer({ ...ctx, sender: 'system', text: settings.human_mode_auto_reply });
    }
    return;
  }

  // 4. Explicit request for a human.
  if (parsed.type === 'text' && matchesKeyword(text, settings.handover_keywords)) {
    await activateHandover({ conversation, customer, reason: `Customer asked: "${text.slice(0, 200)}"`, category: 'customer_request', triggeredBy: 'keyword' });
    await sendToCustomer({ ...ctx, sender: 'system', text: settings.handover_message });
    return;
  }

  // 5. Instant welcome for brand-new chats.
  if (conversation.is_new && settings.welcome_enabled) {
    await sendToCustomer({ ...ctx, sender: 'system', text: settings.welcome_message });
    await addCustomerTags(customer.id, ['new-lead']);
    if (parsed.type === 'text' && GREETING_RE.test(text.trim())) return;
  }

  // 6. AI reply (debounced so a burst of messages gets one coherent answer).
  scheduleAgent(conversation.id);
}

async function confirmFromButton(orderNumber, ctx, settings) {
  const order = await getOrderByNumber(orderNumber);
  if (!order || order.customer_id !== ctx.customer.id) return false;
  if (order.status !== 'pending_confirmation') {
    await sendToCustomer({ ...ctx, sender: 'system', text: `Order ${order.order_number} is already ${order.status.replace(/_/g, ' ')}. ✅` });
    return true;
  }
  try {
    const confirmed = await changeOrderStatus(order.id, 'confirmed', { by: 'customer', note: 'Confirmed via WhatsApp button' });
    await addCustomerTags(ctx.customer.id, ['customer']);
    await sendToCustomer({ ...ctx, sender: 'system', text: orderConfirmedText(confirmed, settings), metadata: { order_number: confirmed.order_number } });
    await notifyAdmin({
      type: 'order_confirmed',
      title: `Order ${confirmed.order_number} confirmed`,
      body: `${confirmed.customer_name}, ${confirmed.city} · Rs. ${confirmed.total}`,
      conversationId: ctx.conversation.id,
    });
  } catch (err) {
    if (!(err instanceof OrderError)) throw err;
    await sendToCustomer({ ...ctx, sender: 'system', text: `Sorry, we could not confirm order ${order.order_number}: ${err.message}. Our team will help you shortly.` });
    await activateHandover({ conversation: ctx.conversation, customer: ctx.customer, reason: `Order confirmation failed: ${err.message}`, category: 'missing_info', triggeredBy: 'system' });
  }
  return true;
}

export function scheduleAgent(conversationId) {
  let q = queues.get(conversationId);
  if (!q) {
    q = { timer: null, running: false, rerun: false };
    queues.set(conversationId, q);
  }
  if (q.running) {
    q.rerun = true;
    return;
  }
  clearTimeout(q.timer);
  q.timer = setTimeout(() => {
    q.timer = null;
    q.running = true;
    track(
      runAgent(conversationId)
        .catch((err) => logger.error('agent.schedule', err, { conversationId }))
        .finally(() => {
          q.running = false;
          if (q.rerun) {
            q.rerun = false;
            scheduleAgent(conversationId);
          } else if (!q.timer) {
            queues.delete(conversationId);
          }
        }),
    );
  }, config.inboundDebounceMs);
}
