import { config } from '../config.js';
import { one, query } from '../db/pool.js';
import { normalizeDigits } from '../lib/language.js';
import { logger } from '../lib/logger.js';
import { normalizePhone } from '../lib/phone.js';
import { runAgent } from '../agent/agent.js';
import { rememberProducts } from '../agent/tools.js';
import { answerInTurn } from '../services/agentQueue.js';
import { addCustomerTags, upsertCustomerAndConversation } from '../services/customers.js';
import { activateHandover } from '../services/handover.js';
import { applyStatusUpdate, saveInbound, saveOwnerEcho, sendToCustomer } from '../services/messaging.js';
import { notifyAdmin } from '../services/notifications.js';
import { handleOrderButton, handlePaymentImage, sendDueSummaries } from '../services/orderFlow.js';
import { getProductBySku } from '../services/products.js';
import { getSettings } from '../services/settings.js';
import { answerLogin, loginRequest, rewardInText } from '../services/shopClub.js';
import { getFeatures } from '../services/shopFeatures.js';
import { addVideoFromWhatsApp, isFeedSender, NOT_READABLE } from '../services/shopFeed.js';
import { handleWholesaleImage, noteVideoFromPhone } from '../services/wholesale.js';
import { transcribeInbound } from '../services/voice.js';
import { accountByPhoneNumberId, isActive, touchWebhook } from '../services/accounts.js';
import { recordTouch } from '../services/ads/touches.js';
import { clientFor } from '../services/whatsapp.js';

const GREETING_RE =
  /^(hi+|hii+|hello+|helo|hey+|hy|salam|salaam|slam|aoa|a\.o\.a|assalam[\s-]*o?[\s-]*alaikum|asalam[\s-]*o?[\s-]*alaikum|assalamualaikum|السلام علیکم|السلام عليكم)[\s!.?,👋🙂😊]*$/i;

/** The option (1, 2 or 3) a customer picked from the welcome message: "1", "2️⃣", "۳", "option 1". Null for anything else. */
export function menuChoice(text) {
  const t = normalizeDigits(text).replace(/[\uFE0F\u20E3]/g, '').trim();
  return t.match(/^(?:(?:option|number|no)\.?\s*)?([123])\s*[.)]?$/i)?.[1] || null;
}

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

/**
 * Does this delivery need time: a customer message, or a video the team sent from its phone (it may be for the shop's feed)?
 * Delivery and read receipts, most of the traffic, need neither the AI nor time.
 */
export const hasCustomerMessages = (payload) =>
  (payload?.entry || []).some((e) => (e.changes || []).some((c) => (c.field === 'messages' && c.value?.messages?.length)
    || (c.field === 'smb_message_echoes' && c.value?.message_echoes?.some((m) => m.type === 'video'))));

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

/**
 * signedWith: the app secret that proved this payload. An account only accepts payloads of its own Meta app,
 * so whoever knows one app's secret cannot write into another account.
 */
export function handleWebhookPayload(payload, { signedWith } = {}) {
  return track(processPayload(payload, signedWith));
}

const unknownNumbers = new Map(); // phone_number_id -> last time it was logged

async function reportUnknownNumber(phoneId) {
  const last = unknownNumbers.get(phoneId) || 0;
  if (Date.now() - last < 3600_000) return;
  unknownNumbers.set(phoneId, Date.now());
  await logger.error('webhook.unknown_number', new Error(`A message arrived for Phone Number ID ${phoneId}, which is not connected. It was ignored. Connect it on the WhatsApp accounts page.`));
}

async function processPayload(payload, signedWith) {
  if (payload?.object !== 'whatsapp_business_account') return;
  const byNumber = new Map(); // phone_number_id -> its changes, in order
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field !== 'messages' && change.field !== 'smb_message_echoes') continue;
      const phoneId = String(change.value?.metadata?.phone_number_id || '');
      byNumber.set(phoneId, [...(byNumber.get(phoneId) || []), change]);
    }
  }
  // Numbers are handled side by side; a slow or failing one does not hold up the others.
  await Promise.all([...byNumber].map(async ([phoneId, changes]) => {
    try {
      const account = await accountByPhoneNumberId(phoneId);
      if (!account) return await reportUnknownNumber(phoneId);
      if (signedWith && account.app_secret !== signedWith) {
        return await logger.error('webhook.wrong_app', new Error(`A webhook for ${account.name} was signed by another Meta app and was ignored`), { accountId: account.id });
      }
      await touchWebhook(account);
      for (const change of changes) await processChange(account, change);
    } catch (err) {
      await logger.error('webhook.account', err, { phoneId });
    }
  }));
}

async function processChange(account, change) {
  const value = change.value || {};
  if (change.field === 'smb_message_echoes') {
    for (const echo of value.message_echoes || value.messages || []) {
      await handleOwnerEcho(account, echo).catch((err) => logger.error('webhook.echo', err, { id: echo?.id, accountId: account.id }));
    }
    return;
  }
  for (const status of value.statuses || []) {
    await applyStatusUpdate(status, account).catch((err) => logger.error('webhook.status', err, { accountId: account.id }));
  }
  const contacts = new Map((value.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
  // The AI starts only after every message of this delivery is stored, so it never answers half of a burst.
  const toAnswer = new Set();
  for (const msg of value.messages || []) {
    const id = await handleInbound(account, msg, contacts.get(msg.from)).catch((err) => logger.error('webhook.inbound', err, { id: msg.id, accountId: account.id }).then(() => null));
    if (id) toAnswer.add(id);
  }
  toAnswer.forEach(scheduleAgent);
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
  if (msg.type === 'order') out.body = msg.order?.text || null;
  if (msg.context?.id) out.metadata.reply_to = msg.context.id;
  return out;
}

/**
 * The pairs of the WhatsApp catalogue a message is about: one the customer asks about, or the cart they sent.
 * Only pairs of the inventory are named; the others are counted, so the AI asks instead of guessing. Null: none.
 */
async function catalogueItems(msg) {
  const cart = msg.type === 'order';
  const asked = cart ? msg.order?.product_items || [] : [msg.context?.referred_product].filter(Boolean);
  if (!asked.length) return null;
  const items = [];
  let unknown = 0;
  for (const a of asked.slice(0, 20)) {
    const p = await getProductBySku(a.product_retailer_id);
    if (p) items.push({ sku: p.sku, name: p.name, ...(cart ? { quantity: Number(a.quantity) || 1 } : {}) });
    else unknown++;
  }
  return { items, ...(unknown ? { unknown } : {}), ...(cart ? { cart } : {}) };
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
async function handleOwnerEcho(account, echo) {
  const to = normalizePhone(echo?.to);
  if (!to || !echo?.id) return;
  const parsed = parseInbound(echo);
  const { customer, conversation } = await upsertCustomerAndConversation(account.id, to, null);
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
  if (parsed.type === 'video') {
    // The phone of the number itself forwards a channel video to a team phone: that one is for the shop, not a customer.
    if (await isFeedSender(to)) {
      await addVideoFromWhatsApp(account, echo);
      return;
    }
    await noteVideoFromPhone(customer.id);
  }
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

/** A payment screenshot belongs to the retail order that waits for one, otherwise to the wholesale payment that is due. */
const paymentImage = async (...args) => (await handlePaymentImage(...args)) || handleWholesaleImage(...args);

async function handleInbound(account, msg, profileName) {
  if (!msg?.from || !msg?.id) return;
  if (msg.type === 'system' || msg.type === 'ephemeral') return;
  // Customers' unreadable messages are left alone. A team phone that fills the shop's feed hears that nothing arrived.
  const unreadable = msg.type === 'unsupported';
  if (unreadable && !(account.enabled && await isFeedSender(msg.from))) return;
  const parsed = parseInbound(msg);
  const { customer, conversation } = await upsertCustomerAndConversation(account.id, msg.from, profileName);
  const catalogue = await catalogueItems(msg).catch((err) => logger.error('webhook.catalogue', err, { id: msg.id }).then(() => null));
  if (catalogue) {
    parsed.metadata.catalogue = catalogue;
    await rememberProducts(conversation.id, catalogue.items);
  }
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
  // Which ad brought this customer here. A problem with it must never cost the customer an answer.
  if (msg.referral) await recordTouch({ referral: msg.referral, message: saved, customer, conversation, timestamp: msg.timestamp }).catch((err) => logger.error('ads.touch', err, { id: msg.id }));
  // Switched off: the message is kept for the team, but nothing is answered through this number.
  if (!account.enabled) {
    await query('update conversations set needs_attention = true where id = $1', [conversation.id]);
    return;
  }
  clientFor(account).markRead(msg.id).catch(() => {});
  if (parsed.type === 'reaction') return;

  const settings = await getSettings();
  const ctx = { conversation, customer, settings };
  // A video from a phone the owner allowed goes into the shop's video feed; the AI has nothing to say about it.
  if (unreadable || (parsed.type === 'video' && await isFeedSender(msg.from))) {
    await sendToCustomer({ ...ctx, sender: 'system', text: unreadable ? NOT_READABLE : await addVideoFromWhatsApp(account, msg) });
    return;
  }
  let text = parsed.body || '';

  // A customer logs in to the shop: the answer is a code, in any mode. The AI and the team have nothing to do with it.
  const login = parsed.type === 'text' && loginRequest(text);
  if (login && (await getFeatures()).login) {
    const answer = await answerLogin(login, customer.wa_id, customer.name || customer.profile_name);
    const sent = await sendToCustomer({ ...ctx, sender: 'system', text: answer.text, metadata: { shop_login: true } });
    if (answer.code) await query('update messages set body = $2 where id = $1', [sent.id, answer.masked]);
    await query('update conversations set unread_count = greatest(unread_count - 1, 0) where id = $1', [conversation.id]);
    return;
  }
  // A reward code of the shop's club: the team learns what it is worth, the chat goes on as always.
  const reward = parsed.type === 'text' && await rewardInText(text, customer.wa_id).catch((err) => logger.error('shop.reward', err, { id: saved.id }).then(() => null));
  if (reward) await notifyAdmin({ type: 'reward_code', title: `Reward code from ${customer.name || customer.profile_name || customer.wa_id}`, body: reward.text, conversationId: conversation.id, accountId: account.id });

  // 1. Consent: opt-out / opt-in for follow-ups and promotional messages.
  if (parsed.type === 'text' && matchesKeyword(text, settings.opt_out_keywords, { exact: true })) {
    await query('update customers set opted_out = true, opted_out_at = now(), marketing_opt_in_at = null, marketing_opt_in_source = null where id = $1', [customer.id]);
    await sendToCustomer({ ...ctx, sender: 'system', text: 'You have been unsubscribed from REVIVE PK follow-up messages. Reply START anytime to subscribe again. You can still message us whenever you like. 🙏' });
    return;
  }
  const optIn = parsed.type === 'text' && matchesKeyword(text, settings.opt_in_keywords, { exact: true });
  if (optIn) {
    await query(
      `update customers set opted_out = false, opted_out_at = null, marketing_opt_in_at = coalesce(marketing_opt_in_at, now()),
              marketing_opt_in_source = coalesce(marketing_opt_in_source, 'customer replied ' || $2) where id = $1`,
      [customer.id, text.trim().slice(0, 40)],
    );
  }
  if (optIn && customer.opted_out) {
    await sendToCustomer({ ...ctx, sender: 'system', text: 'Welcome back! ♻️ You are subscribed to REVIVE PK updates again.' });
    return;
  }

  // 2. Voice notes are transcribed so the AI (and the team) can read them.
  if (parsed.type === 'audio' && parsed.mediaId && settings.voice_transcribe_incoming && isActive(account)) {
    const voice = await transcribeInbound({ message: saved, settings, conversation, customer });
    if (voice.transcript) text = voice.transcript;
  }

  // 3. An order summary that waited for the customer to reopen the 24-hour window.
  await sendDueSummaries(customer.id).catch((err) => logger.error('order.due_summary', err, { customerId: customer.id }));

  // 4. Order workflow buttons (I AGREE, CONFIRM ORDER, CHANGE DETAILS) are handled by the system, in any mode.
  const replyId = parsed.metadata.reply_id || '';
  if (replyId && (await handleOrderButton(ctx, replyId))) return;

  // 5. Human takeover: AI stays silent (a payment screenshot is still stored for the team).
  const fresh = await one('select mode from conversations where id = $1', [conversation.id]);
  if (fresh.mode === 'human') {
    if (parsed.type === 'image') await paymentImage(ctx, saved, { silent: true }).catch((err) => logger.error('payment.proof', err, { id: saved.id }));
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

  // 6. Payment screenshot for an order waiting for its advance payment, or for a wholesale order.
  if (parsed.type === 'image' && (await paymentImage(ctx, saved))) return;

  // 7. Explicit request for a human.
  if (parsed.type === 'text' && matchesKeyword(text, settings.handover_keywords)) {
    await activateHandover({ conversation, customer, reason: `Customer asked: "${text.slice(0, 200)}"`, category: 'customer_request', triggeredBy: 'keyword' });
    await sendToCustomer({ ...ctx, sender: 'system', text: settings.handover_message });
    return;
  }

  // 8. Instant welcome for brand-new chats.
  if (conversation.is_new && settings.welcome_enabled) {
    await sendToCustomer({ ...ctx, sender: 'system', text: settings.welcome_message, metadata: { welcome: true } });
    await addCustomerTags(customer.id, ['new-lead']);
    if (parsed.type === 'text' && !catalogue && GREETING_RE.test(text.trim())) return;
  }

  // 9. An option picked from the welcome message gets the owner's own text. Only directly after the welcome: later on, a
  // "2" may answer another question (how many pairs, which of these shoes), so the AI reads it in context.
  const choice = parsed.type === 'text' ? menuChoice(text) : null;
  const reply = choice && settings[`welcome_reply_${choice}`]?.trim();
  if (reply) {
    const last = await one(
      `select metadata from messages where conversation_id = $1 and direction = 'outbound' order by id desc limit 1`, [conversation.id]);
    if (last?.metadata?.welcome) {
      await sendToCustomer({ ...ctx, sender: 'system', text: reply });
      return;
    }
  }

  // 10. AI reply: the caller schedules it (debounced, so a burst of messages gets one coherent answer).
  return conversation.id;
}

export function scheduleAgent(conversationId) {
  // Several copies of the app may handle this chat at once: they take turns through the database.
  if (config.serverless) {
    track(answerInTurn(conversationId, runAgent).catch((err) => logger.error('agent.schedule', err, { conversationId })));
    return;
  }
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
