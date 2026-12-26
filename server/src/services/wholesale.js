import { many, one, query } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { accountSql } from './accounts.js';
import { logActivity } from './activity.js';
import { addCustomerTags } from './customers.js';
import { sendBusinessInitiated, sendToCustomer } from './messaging.js';
import { notifyAdmin } from './notifications.js';
import { messageLanguage, wholesaleBalanceText, wholesaleMessages, wholesaleTokenText } from './orderMessages.js';
import { normalizeReference, referenceProblem } from './payments.js';
import { readReceipt } from './receiptReader.js';
import { getSettings, paymentAccount, tokenChoices } from './settings.js';
import { isWhatsAppConfigured, whatsappFor } from './whatsapp.js';

const VIDEOS_PER_CUSTOMER = 3;
const MAX_PROOF_BYTES = 5 * 1024 * 1024;
const OPEN = `status in ('new','contacted','negotiating')`;

/** The customer's running wholesale enquiry, or null. */
export async function openLead(customerId) {
  return one(`select * from wholesale_leads where customer_id = $1 and ${OPEN} order by created_at desc limit 1`, [customerId]);
}

/** What the AI should know about: the running enquiry, otherwise the last completed one. */
export async function currentLead(customerId) {
  return one(`select * from wholesale_leads where customer_id = $1 and status <> 'lost' order by (status = 'won'), created_at desc limit 1`, [customerId]);
}

export async function createWholesaleLead({ customer, conversation, data }) {
  const existing = await openLead(customer.id);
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
    if (data.notes && data.notes !== existing.notes) {
      await notifyAdmin({
        type: 'wholesale_lead', title: `Wholesale: ${lead.business_name || lead.contact_name || customer.wa_id}`,
        body: String(data.notes).slice(0, 300), conversationId: conversation.id,
      });
    }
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

// ---------------------------------------------------------------- lot videos and the refundable token

export async function listWholesaleVideos(limit = 50) {
  return many('select * from wholesale_videos order by created_at desc, id desc limit $1', [limit]);
}

export async function addWholesaleVideo(v) {
  return one(
    `insert into wholesale_videos (url, original_url, thumbnail_url, public_id, duration_sec, bytes) values ($1, $2, $3, $4, $5, $6) returning *`,
    [v.url, v.original_url || null, v.thumbnail_url || null, v.public_id || null, v.duration_sec ?? null, v.bytes ?? null],
  );
}

export async function removeWholesaleVideo(id) {
  return one('delete from wholesale_videos where id = $1 returning *', [id]);
}

const words = (customer) => wholesaleMessages(messageLanguage(customer));
const say = (ctx, text, kind) => sendToCustomer({ conversation: ctx.conversation, customer: ctx.customer, sender: 'system', text, metadata: { kind } });
const leadName = (lead, customer) => lead.business_name || lead.contact_name || customer.name || customer.profile_name || customer.wa_id;

/** Send the newest lot videos. The team is alerted when none reaches the customer. Returns how many were sent. */
async function deliverVideos({ customer, conversation }, lead) {
  const videos = await listWholesaleVideos(VIDEOS_PER_CUSTOMER);
  let sent = 0;
  for (const v of videos) {
    const r = await sendToCustomer({ conversation, customer, sender: 'system', kind: 'video', videoUrl: v.url, text: words(customer).lot, metadata: { kind: 'wholesale_video' }, retries: 1 });
    if (r.ok) sent++;
  }
  if (!sent) {
    await notifyAdmin({
      type: 'wholesale_video_needed', title: `Token received, show the stock: ${leadName(lead, customer)}`,
      body: videos.length ? 'The lot video could not be delivered. Please send it from the chat.' : 'No lot video is uploaded (Wholesale leads page). Please upload one, or send it in the chat.',
      conversationId: conversation.id,
    });
    return 0;
  }
  await query('update wholesale_leads set videos_sent_at = now() where id = $1', [lead.id]);
  await logActivity({ type: 'wholesale_video_sent', conversationId: conversation.id, customerId: customer.id, value: sent });
  return sent;
}

/** The customer wants to see the stock (again). The first time it goes out by itself, when the team has received the token. */
export async function sendWholesaleVideos(ctx) {
  const lead = await openLead(ctx.customer.id);
  if (lead?.token_status === 'submitted') return { error: 'The team is still checking their token. The stock video is sent automatically as soon as it is confirmed. Tell the customer that.' };
  if (lead?.token_status !== 'received') return { error: 'The token comes first: call send_wholesale_payment_details. The stock is shown once the token is received.' };
  const sent = await deliverVideos(ctx, lead);
  if (!sent) return { sent: false, note: 'No video could be sent. Say the team will show the stock in this chat.' };
  return { sent: true, videos: sent };
}

async function accountMissing(conversation) {
  await notifyAdmin({
    type: 'payment_settings_missing', title: 'Payment details are not set',
    body: 'A wholesale customer is waiting for the payment details. Add the account in Payment settings.', conversationId: conversation.id,
  });
}

/**
 * The details of the payment that is due now: the token (the first step of every wholesale order) or, once booked with TCS, the rest.
 * The amounts and the account come from the settings, never from the AI.
 */
export async function sendWholesalePaymentDetails(ctx) {
  const { settings, customer, conversation } = ctx;
  const due = await waitingForPayment(customer.id);
  const lead = due?.stage === 'balance' ? due.lead : await openLead(customer.id);
  if (due?.stage !== 'balance') {
    if (!lead?.approx_quantity) return { error: 'First ask how many pairs they want and save it with create_wholesale_lead (approx_quantity).' };
    if (lead.approx_quantity < settings.wholesale_min_pairs) {
      return { error: `Wholesale starts at ${settings.wholesale_min_pairs} pairs. Tell the customer; for fewer pairs offer the retail stock.` };
    }
    if (lead.approx_quantity > settings.wholesale_max_pairs) {
      return { error: `More than ${settings.wholesale_max_pairs} pairs is arranged by the team: call request_human_handover (wholesale_negotiation).` };
    }
  }
  if (due?.stage !== 'balance' && ['submitted', 'received'].includes(lead.token_status)) {
    return { payment_details_sent: false, note: 'Their token is already with us and nothing else is due yet. The rest is due when the team sends the TCS tracking ID.' };
  }
  const account = paymentAccount(settings);
  if (!account) {
    await accountMissing(conversation);
    return { payment_details_sent: false, note: 'Say the team will send the payment details here.' };
  }
  const language = messageLanguage(customer);
  const amounts = tokenChoices(settings);
  const r = due?.stage === 'balance'
    ? await say(ctx, wholesaleBalanceText({ tracking: lead.tracking_number, amount: lead.balance_amount }, account, language), 'wholesale_balance')
    : await say(ctx, wholesaleTokenText(amounts, account, language), 'wholesale_token');
  if (!r.ok) return { payment_details_sent: false, note: 'Say the team will send the payment details here.' };
  if (due?.stage !== 'balance') {
    // The buyer chooses the amount, so it is only known when the team has seen the money.
    await query(`update wholesale_leads set token_status = 'requested', token_amount = null, token_updated_at = now(), token_updated_by = 'system' where id = $1`, [lead.id]);
    await logActivity({ type: 'wholesale_token_requested', conversationId: conversation.id, customerId: customer.id });
  }
  return { payment_details_sent: true, note: 'The steps, the amount and the account were sent as their own message. Reply with an empty text, unless the customer also asked something else: then answer only that.' };
}

/** Where else a transaction ID was already used (an order or another wholesale payment), or null. */
async function referenceUsedBy(reference, leadId, stage) {
  if (!reference) return null;
  const order = await one(
    'select o.order_number from payments p join orders o on o.id = p.order_id where p.transaction_ref_norm = $1 limit 1', [reference]);
  if (order) return `order ${order.order_number}`;
  const other = await one(
    `select id from wholesale_leads where (token_reference = $1 and not (id = $2 and $3 = 'token'))
        or (balance_reference = $1 and not (id = $2 and $3 = 'balance')) limit 1`, [reference, leadId, stage]);
  if (!other) return null;
  return String(other.id) === String(leadId) ? 'the token of this order' : `wholesale lead ${other.id}`;
}

/** The payment this customer is expected to send now: { lead, stage: 'token' | 'balance' }, or null. */
async function waitingForPayment(customerId) {
  const lead = await one(
    `select * from wholesale_leads where customer_id = $1 and status <> 'lost'
        and (balance_status in ('requested', 'submitted') or (token_status in ('requested', 'submitted') and balance_status = 'none'))
      order by (balance_status in ('requested', 'submitted')) desc, created_at desc limit 1`, [customerId]);
  return lead && { lead, stage: lead.balance_status === 'none' ? 'token' : 'balance' };
}
const STAGE = { token: 'token', balance: 'remaining payment' };
const expected = (lead, stage, settings) => (lead[`${stage}_amount`] != null ? Number(lead[`${stage}_amount`]) : tokenChoices(settings).join(' or '));

/** An image arrived while a wholesale payment is awaited: keep it as the payment screenshot. Returns true when handled. */
export async function handleWholesaleImage(ctx, message, { silent = false } = {}) {
  const { customer, conversation, settings } = ctx;
  if (message.type !== 'image' || !message.media_id) return false;
  const due = await waitingForPayment(customer.id);
  if (!due || !(await isWhatsAppConfigured(customer.account_id))) return false;
  const { lead, stage } = due;
  let receipt = null;
  try {
    const media = await (await whatsappFor(customer.account_id)).downloadMedia(message.media_id);
    if (!String(media.mimeType).startsWith('image/') || media.buffer.length > MAX_PROOF_BYTES) return false;
    receipt = await readReceipt({ buffer: media.buffer, mimeType: media.mimeType, model: settings.ai_model || undefined });
  } catch (err) {
    await logger.error('wholesale.token_image', err, { leadId: lead.id });
  }
  // A shoe photo is not a payment: leave it to the AI. An unreadable image is kept, so that no payment is missed.
  if (receipt?.is_payment_receipt === false) return false;
  const reference = normalizeReference(receipt?.transaction_id) || null;
  const usedBy = await referenceUsedBy(reference, lead.id, stage);
  await query(
    `update wholesale_leads set ${stage}_status = 'submitted', ${stage}_receipt = $2, ${stage}_reference = coalesce(${stage}_reference, $3), ${stage}_note = $4,
            ${stage}_updated_at = now(), ${stage}_updated_by = 'customer' where id = $1`,
    [lead.id, receipt ? JSON.stringify(receipt) : null, reference, usedBy ? `Transaction ID already used for ${usedBy}` : null],
  );
  if (!silent) await say(ctx, words(customer).proof, `wholesale_${stage}_proof`);
  await notifyAdmin({
    type: usedBy ? 'payment_duplicate' : 'payment_submitted',
    title: `Wholesale ${STAGE[stage]} to check: ${leadName(lead, customer)}`,
    body: `${usedBy ? `⚠️ Transaction ID already used for ${usedBy}. ` : ''}Expected ${expected(lead, stage, settings)}${receipt?.amount != null ? `, screenshot reads ${receipt.amount}` : ''}${reference ? `, TID ${reference}` : ''}. Check the account before marking it as received.`,
    conversationId: conversation.id,
  });
  await logActivity({ type: `wholesale_${stage}_proof`, conversationId: conversation.id, customerId: customer.id, ok: !usedBy });
  return true;
}

/** The customer typed the transaction ID of the payment that is due. */
export async function submitWholesaleReference(ctx, input) {
  const { customer, conversation, settings } = ctx;
  const due = await waitingForPayment(customer.id);
  if (!due) return { error: 'No wholesale payment is awaited from this customer.' };
  const { lead, stage } = due;
  const reference = normalizeReference(input);
  const problem = referenceProblem(reference, { accountNumber: settings.payment_account_number, customerPhones: [customer.wa_id, lead.contact_number] });
  if (problem) return { error: problem };
  const usedBy = await referenceUsedBy(reference, lead.id, stage);
  await query(
    `update wholesale_leads set ${stage}_status = 'submitted', ${stage}_reference = $2, ${stage}_note = $3, ${stage}_updated_at = now(), ${stage}_updated_by = 'customer' where id = $1`,
    [lead.id, reference, usedBy ? `Transaction ID already used for ${usedBy}` : null],
  );
  await say(ctx, words(customer).reference(reference), `wholesale_${stage}_reference`);
  await notifyAdmin({
    type: usedBy ? 'payment_duplicate' : 'payment_submitted',
    title: `Wholesale ${STAGE[stage]} to check: ${leadName(lead, customer)}`,
    body: `${usedBy ? `⚠️ Already used for ${usedBy}. ` : ''}TID ${reference}, expected ${expected(lead, stage, settings)}. Check the account before marking it as received.`,
    conversationId: conversation.id,
  });
  return { recorded: true, note: 'The customer was told the team will check. Never say the payment is received or verified.' };
}

async function tellCustomer(lead, build, kind) {
  const customer = await one('select * from customers where id = $1', [lead.customer_id]);
  const conversation = await one('select * from conversations where customer_id = $1 order by (id = $2) desc, id desc limit 1', [lead.customer_id, lead.conversation_id]);
  if (!conversation) return { customer_told: false, reason: 'No chat', customer };
  const r = await sendBusinessInitiated({ conversation, customer, sender: 'system', text: build(messageLanguage(customer)), metadata: { kind } });
  await logActivity({ type: kind, conversationId: conversation.id, customerId: customer.id, ok: r.ok });
  return { customer_told: r.ok, reason: r.ok ? undefined : r.reason, customer, conversation };
}

const DECISIONS = {
  token: {
    received: { from: ['requested', 'submitted'], to: 'received', status: 'negotiating', text: 'received' },
    rejected: { from: ['submitted'], to: 'requested', status: null, text: 'rejected' },
    refunded: { from: ['received'], to: 'refunded', status: 'lost', text: 'refunded' },
  },
  balance: {
    received: { from: ['requested', 'submitted'], to: 'received', status: 'won', text: 'paid' },
    rejected: { from: ['submitted'], to: 'requested', status: null, text: 'rejected' },
  },
};

/**
 * The team's decision after looking at the real account. The customer is told in the chat, and sees the stock once the token is there.
 * amount: what really arrived (needed for a token, because the buyer chooses the amount).
 */
export async function decideWholesalePayment(leadId, stage, action, by, amount = null) {
  const rule = DECISIONS[stage]?.[action];
  if (!rule) throw new HttpError(400, 'This is not possible for this payment');
  const tokenArrived = stage === 'token' && action === 'received';
  if (tokenArrived && !amount) throw new HttpError(400, 'Enter the token amount that arrived in the account. If you see no field for it, reload the page.');
  const lead = await one(
    `update wholesale_leads set ${stage}_status = $2, status = coalesce($3, status), ${stage}_updated_at = now(), ${stage}_updated_by = $4,
            ${stage}_amount = coalesce($6, ${stage}_amount)
            ${action === 'rejected' ? `, ${stage}_reference = null, ${stage}_note = null, ${stage}_receipt = null` : ''}
      where id = $1 and ${stage}_status = any($5) ${action === 'refunded' ? `and balance_status = 'none'` : ''} returning *`,
    [leadId, rule.to, rule.status, by, rule.from, tokenArrived ? amount : null],
  );
  if (!lead) throw new HttpError(409, 'This payment is not at that step any more. Reload the page.');
  const { customer, conversation, ...told } = await tellCustomer(lead, (lang) => {
    const text = wholesaleMessages(lang)[rule.text];
    return typeof text === 'function' ? text(lead[`${stage}_amount`]) : text;
  }, `wholesale_${stage}_${action}`);
  if (!tokenArrived) return { lead, ...told };
  if (told.customer_told) return { lead, ...told, videos_sent: await deliverVideos({ customer, conversation }, lead) };
  await notifyAdmin({
    type: 'wholesale_video_needed', title: `Token received, show the stock: ${leadName(lead, customer)}`,
    body: `The customer could not be told (${told.reason}). Please contact them and show the stock.`, conversationId: conversation?.id || null,
  });
  return { lead, ...told, videos_sent: 0 };
}

/** The team booked the stock with TCS: send the tracking ID and ask for the remaining payment at once. */
export async function sendTracking(leadId, { trackingNumber, amount }, by) {
  const account = paymentAccount(await getSettings());
  if (!account) throw new HttpError(400, 'Add the account in Payment settings first');
  const lead = await one(
    `update wholesale_leads set tracking_number = $2, balance_amount = $3, balance_status = 'requested', status = 'negotiating',
            balance_updated_at = now(), balance_updated_by = $4
      where id = $1 and token_status = 'received' and balance_status in ('none', 'requested') returning *`,
    [leadId, trackingNumber, amount, by],
  );
  if (!lead) throw new HttpError(409, 'The tracking ID can be sent once the token is received and until the remaining payment arrives.');
  const { customer_told, reason } = await tellCustomer(lead, (lang) => wholesaleBalanceText({ tracking: trackingNumber, amount }, account, lang), 'wholesale_balance');
  return { lead, customer_told, reason };
}
