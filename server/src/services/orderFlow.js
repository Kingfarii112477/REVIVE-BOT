/**
 * Order workflow steps that talk to the customer. Every message here is built from database values
 * (orderMessages.js) and sent by the system, not written by the AI.
 */
import { many, one, query } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { normalizePhone } from '../lib/phone.js';
import { logActivity } from './activity.js';
import { addCustomerTags, within24hWindow } from './customers.js';
import { activateHandover } from './handover.js';
import { sendBusinessInitiated, sendToCustomer } from './messaging.js';
import { notifyAdmin, sendToTeam } from './notifications.js';
import * as M from './orderMessages.js';
import {
  approveOrder, CLOSED_STATUSES, getOrder, getOrderByNumber, markPaymentDetailsSent, markSummarySent, markTermsAccepted, markTermsSent,
  OrderError, requestChanges, SUMMARY_STATUSES, summaryBlocker,
} from './orders.js';
import { ensurePayment, getPaymentByOrder, normalizeReference, recordProof, submitReference } from './payments.js';
import { readReceipt } from './receiptReader.js';
import { getSettings, paymentAccount } from './settings.js';
import { isWhatsAppConfigured, whatsappFor } from './whatsapp.js';
import { alertLowStock } from './stock.js';
import { tagVipCustomers } from './vip.js';

const MAX_PROOF_BYTES = 5 * 1024 * 1024;

export async function contextForOrder(order) {
  const customer = await one('select * from customers where id = $1', [order.customer_id]);
  const conversation = order.conversation_id
    ? await one('select * from conversations where id = $1', [order.conversation_id])
    : await one('select * from conversations where customer_id = $1 order by id desc limit 1', [order.customer_id]);
  return { customer, conversation, settings: await getSettings() };
}

const lang = (ctx) => M.messageLanguage(ctx.customer);
const L = (ctx) => M.t(lang(ctx));
const send = (ctx, text, metadata = {}, extra = {}) => sendToCustomer({ conversation: ctx.conversation, customer: ctx.customer, sender: 'system', text, metadata, ...extra });

async function paymentNotConfigured(ctx, order) {
  await notifyAdmin({
    type: 'payment_settings_missing',
    title: 'Payment details are not set',
    body: `Order ${order.order_number} is waiting: add the account title and number in Payment settings.`,
    conversationId: ctx.conversation.id,
  });
  await activateHandover({ conversation: ctx.conversation, customer: ctx.customer, reason: 'Payment details are not configured', category: 'missing_info', triggeredBy: 'system' });
  await send(ctx, ctx.settings.handover_message);
}

/** Step 3: explain advance delivery charge + cash on delivery, with an I AGREE button. */
export async function sendPaymentTerms(ctx, order) {
  const account = paymentAccount(ctx.settings);
  if (!account) {
    await paymentNotConfigured(ctx, order);
    return { sent: false, reason: 'payment_not_configured', handover: true };
  }
  const r = await sendToCustomer({
    conversation: ctx.conversation, customer: ctx.customer, sender: 'system', kind: 'buttons',
    text: M.paymentTermsText(order, account, lang(ctx)), buttons: M.TERMS_BUTTONS(order),
    metadata: { order_number: order.order_number, kind: 'payment_terms' },
  });
  if (r.ok) await markTermsSent(order.id);
  await logActivity({ type: 'terms_sent', conversationId: ctx.conversation.id, customerId: ctx.customer.id, orderId: order.id, ok: r.ok });
  return { sent: r.ok };
}

/** Step 4: the customer agreed; send the payment account (only now). */
export async function acceptPaymentTerms(ctx, order, channel) {
  if (order.status !== 'payment_pending') return { ok: false, reason: `Order ${order.order_number} is not waiting for payment` };
  if (!order.terms_sent_at) {
    const r = await sendPaymentTerms(ctx, order);
    return { ok: false, reason: 'The payment terms were just sent; the customer must agree to them first', terms_sent: r.sent };
  }
  const account = paymentAccount(ctx.settings);
  if (!account) {
    await paymentNotConfigured(ctx, order);
    return { ok: false, reason: 'payment_not_configured', handover: true };
  }
  if (order.payment_details_sent_at && order.terms_accepted_at) {
    await send(ctx, L(ctx).detailsAgain(order.order_number), { order_number: order.order_number });
    return { ok: true, already_sent: true };
  }
  await markTermsAccepted(order.id, channel === 'button' ? 'customer' : 'ai');
  const snapshot = { ...account, amount: Number(order.advance_amount) };
  await ensurePayment(order, snapshot);
  const r = await send(ctx, M.paymentDetailsText(order, snapshot, lang(ctx)), { order_number: order.order_number, kind: 'payment_details' });
  if (r.ok) await markPaymentDetailsSent(order.id);
  await logActivity({ type: 'payment_details_sent', conversationId: ctx.conversation.id, customerId: ctx.customer.id, orderId: order.id, ok: r.ok, detail: { channel } });
  return { ok: r.ok };
}

/** The order (if any) whose payment screenshot this chat is expected to send. */
export async function orderAwaitingProof(conversationId) {
  const o = await one(
    `select id from orders where conversation_id = $1
        and (status = 'payment_verification' or (status = 'payment_pending' and payment_details_sent_at is not null))
      order by (status = 'payment_pending') desc, created_at desc limit 1`,
    [conversationId],
  );
  return o ? getOrder(o.id) : null;
}

const CAPTION_REF = /(?:tid|trx(?:\s*id)?|txn|transaction(?:\s*id)?|ref(?:erence)?)\s*[:#.-]?\s*([A-Za-z0-9-]{6,32})/i;

/**
 * Step 5: an image arrived while an order waits for payment. Store it as the payment screenshot
 * (fingerprinted, never accepted for a second order). Returns true when handled.
 * Images that are clearly not receipts (e.g. a shoe photo) are left for the AI.
 */
export async function handlePaymentImage(ctx, message, { silent = false } = {}) {
  if (message.type !== 'image' || !message.media_id || !(await isWhatsAppConfigured(ctx.customer.account_id))) return false;
  const order = await orderAwaitingProof(ctx.conversation.id);
  if (!order) return false;
  let media;
  try {
    media = await (await whatsappFor(ctx.customer.account_id)).downloadMedia(message.media_id);
  } catch (err) {
    await logger.error('payment.proof_download', err, { order: order.order_number });
    if (!silent) await send(ctx, L(ctx).needProof, { order_number: order.order_number });
    return true;
  }
  if (!String(media.mimeType).startsWith('image/') || media.buffer.length > MAX_PROOF_BYTES) return false;
  const extraction = await readReceipt({ buffer: media.buffer, mimeType: media.mimeType, model: ctx.settings.ai_model || undefined });
  if (extraction && extraction.is_payment_receipt === false && order.status === 'payment_verification') return false;
  if (extraction && extraction.is_payment_receipt === false && !/pay|paid|tid|trx|screenshot|receipt|bhej|send/i.test(message.body || '')) return false;

  const account = paymentAccount(ctx.settings);
  const customerPhones = [ctx.customer.wa_id, order.phone];
  const result = await recordProof({
    order, image: media.buffer, mimeType: media.mimeType, waMediaId: message.media_id, messageId: message.id, extraction, account, customerPhones,
  });
  await logActivity({ type: 'payment_proof', conversationId: ctx.conversation.id, customerId: ctx.customer.id, orderId: order.id, ok: !result.duplicateOf, detail: { duplicate_of: result.duplicateOf || null } });
  if (result.duplicateOf) {
    if (!silent) await send(ctx, L(ctx).duplicate(result.duplicateOf, order.advance_amount, order.order_number), { order_number: order.order_number });
    await notifyAdmin({
      type: 'payment_duplicate',
      title: `Re-used payment blocked: ${order.order_number}`,
      body: `${order.customer_name || ctx.customer.wa_id} sent a screenshot/transaction already used for order ${result.duplicateOf}.`,
      conversationId: ctx.conversation.id,
    });
    return true;
  }
  // A transaction ID typed in the caption.
  let payment = await getPaymentByOrder(order.id);
  const m = CAPTION_REF.exec(message.body || '') || /\b(\d{10,20})\b/.exec(message.body || '');
  if (m && !payment.transaction_ref_norm) {
    try {
      await submitReference({ order, reference: m[1], source: 'customer', actor: 'customer', account, customerPhones });
    } catch (err) {
      if (!(err instanceof OrderError)) throw err;
    }
    payment = await getPaymentByOrder(order.id);
  }
  if (!silent) {
    const text = [L(ctx).proofReceived(order.order_number), payment.transaction_ref_norm ? null : L(ctx).needRef].filter(Boolean).join('\n');
    await send(ctx, text, { order_number: order.order_number, kind: 'proof_received' });
  }
  await notifyAdmin({
    type: 'payment_submitted',
    title: `Payment to verify: ${order.order_number}`,
    body: `${order.customer_name || ctx.customer.wa_id} sent a payment screenshot${extraction?.amount != null ? ` (reads ${extraction.amount})` : ''}${
      payment.transaction_ref_norm ? `, TID ${payment.transaction_ref_norm}` : ', no TID yet'}. Check the account before verifying.`,
    conversationId: ctx.conversation.id,
  });
  return true;
}

/** Step 5 (typed): the customer sent the transaction ID. Returns a result for the AI tool. */
export async function submitCustomerReference(ctx, order, reference) {
  if (!['payment_pending', 'payment_verification'].includes(order.status)) {
    return { error: `Order ${order.order_number} is not waiting for a payment`, code: 'bad_state' };
  }
  if (!order.payment_details_sent_at) return { error: 'The payment details have not been sent for this order yet', code: 'no_payment_request' };
  const account = paymentAccount(ctx.settings);
  try {
    const r = await submitReference({
      order, reference, source: 'customer', actor: 'customer', account, customerPhones: [ctx.customer.wa_id, order.phone],
    });
    const proofs = await one(`select count(*)::int as n from payment_proofs where order_id = $1 and status = 'received'`, [order.id]);
    await send(ctx, [L(ctx).refReceived(r.reference, order.order_number), proofs.n ? null : L(ctx).needProof].filter(Boolean).join('\n'),
      { order_number: order.order_number, kind: 'reference_received' });
    await notifyAdmin({
      type: 'payment_submitted',
      title: `Payment to verify: ${order.order_number}`,
      body: `${order.customer_name || ctx.customer.wa_id} sent transaction ID ${r.reference}${proofs.n ? ' and a screenshot' : ' (no screenshot yet)'}. Check the account before verifying.`,
      conversationId: ctx.conversation.id,
    });
    await logActivity({ type: 'payment_reference', conversationId: ctx.conversation.id, customerId: ctx.customer.id, orderId: order.id });
    return { recorded: true, reference: r.reference, order_status: 'payment_verification', confirmation_sent: true,
      note: 'The customer was told the team will verify. Never say the payment is verified.' };
  } catch (err) {
    if (!(err instanceof OrderError)) throw err;
    if (err.code === 'duplicate_reference') {
      await send(ctx, L(ctx).duplicate(err.usedBy || 'another order', order.advance_amount, order.order_number), { order_number: order.order_number });
      await notifyAdmin({
        type: 'payment_duplicate',
        title: `Re-used payment blocked: ${order.order_number}`,
        body: `Transaction ID ${normalizeReference(reference)} was already used${err.usedBy ? ` for order ${err.usedBy}` : ''}.`,
        conversationId: ctx.conversation.id,
      });
      return { error: err.message, code: err.code, customer_informed: true };
    }
    return { error: err.message, code: err.code };
  }
}

const speaking = (ctx, language) => (language ? { ...ctx, customer: { ...ctx.customer, language } } : ctx);

/** A text that ends with a question and buttons. WhatsApp takes 1024 characters with buttons, so a long text goes ahead of them. */
async function sendWithButtons(ctx, text, ask, buttons, metadata) {
  const whole = `${text}\n${ask}`;
  if (whole.length <= 1024) return sendToCustomer({ ...ctx, sender: 'system', kind: 'buttons', text: whole, buttons, metadata });
  const first = await send(ctx, text, { order_number: metadata.order_number });
  if (!first.ok) return first;
  return sendToCustomer({ ...ctx, sender: 'system', kind: 'buttons', text: ask, buttons, metadata });
}

/** WhatsApp takes no free text 24 hours after the customer's last message: the summary waits for their next one. */
async function waitForCustomer(ctx, order, state) {
  await query('update orders set summary_due = true where id = $1', [order.id]);
  let nudged = null;
  if (ctx.settings.order_update_template_name) {
    nudged = await sendBusinessInitiated({
      ...ctx, sender: 'system', text: '', templateName: ctx.settings.order_update_template_name,
      templateLanguage: ctx.settings.order_update_template_language, templateParams: [order.order_number, state],
      metadata: { order_number: order.order_number },
    });
  }
  return {
    sent: false, queued: true, code: 'window_closed', nudged: nudged?.ok || false,
    reason: 'The customer has not messaged in 24 hours: the summary is sent when they reply',
  };
}

/**
 * Step 7: send the order summary with CONFIRM / CHANGE buttons. Refused unless the advance payment
 * is verified and every detail is complete. Outside the 24-hour window it is sent on the customer's next message.
 */
export async function sendOrderSummary(orderId, { by = 'system', language } = {}) {
  const { order, reason, code } = await summaryBlocker(orderId);
  if (reason) {
    if (code === 'out_of_stock' && order) {
      const ctx = await contextForOrder(order);
      await notifyAdmin({ type: 'order_issue', title: `Cannot send summary for ${order.order_number}`, body: `${reason}. Payment is verified: contact the customer.`, conversationId: ctx.conversation?.id });
    }
    return { sent: false, reason, code };
  }
  const ctx = speaking(await contextForOrder(order), language);
  if (!within24hWindow(ctx.customer)) return waitForCustomer(ctx, order, 'Payment verified');
  const version = Number(order.summary_version || 0) + 1;
  const meta = { order_number: order.order_number, kind: 'order_summary', version, by };
  const r = await sendWithButtons(ctx, M.orderText(order, lang(ctx)), L(ctx).summaryAsk, M.SUMMARY_BUTTONS(order, version), meta);
  await logActivity({ type: 'summary_sent', conversationId: ctx.conversation.id, customerId: ctx.customer.id, orderId: order.id, ok: r.ok, value: version });
  if (!r.ok) return { sent: false, reason: r.error || 'WhatsApp send failed' };
  await markSummarySent(order.id, { waMessageId: r.wa_message_id, version, by });
  return { sent: true, version };
}

const APPROVAL_STATUSES = ['payment_verified', ...SUMMARY_STATUSES];

/** Summaries that waited for the customer to reopen the 24-hour window. */
export async function sendDueSummaries(customerId) {
  // Taken off the waiting list first: two messages arriving together must not bring it twice.
  const rows = await many(
    `update orders set summary_due = false where customer_id = $1 and summary_due and status <> all($2) returning id, status`, [customerId, CLOSED_STATUSES],
  );
  for (const r of rows) {
    const done = APPROVAL_STATUSES.includes(r.status) ? await sendOrderSummary(r.id) : await sendNotice(await getOrder(r.id));
    if (!done.sent) await query('update orders set summary_due = true where id = $1', [r.id]);
  }
  return rows.length;
}

/** The order in words, as it stands now. Before the advance it carries the I AGREE button that leads to the payment details. */
async function sendNotice(order, { by = 'system', language } = {}) {
  const ctx = speaking(await contextForOrder(order), language);
  if (!within24hWindow(ctx.customer)) return waitForCustomer(ctx, order, order.status.replace(/_/g, ' '));
  const text = M.orderText(order, lang(ctx));
  const metadata = { order_number: order.order_number, kind: 'order_notice', by };
  const asks = order.status === 'payment_pending' && !order.terms_accepted_at;
  const payable = asks && Boolean(paymentAccount(ctx.settings));
  const r = payable ? await sendWithButtons(ctx, text, L(ctx).agreeAsk, M.TERMS_BUTTONS(order), metadata) : await send(ctx, text, metadata);
  if (r.ok) {
    await query('update orders set summary_due = false where id = $1', [order.id]);
    if (payable) await markTermsSent(order.id);
  }
  await logActivity({ type: 'order_notice', conversationId: ctx.conversation.id, customerId: ctx.customer.id, orderId: order.id, ok: r.ok });
  return {
    sent: r.ok, ...(!r.ok && { reason: r.error || 'WhatsApp send failed' }),
    ...(asks && !payable && { note: 'Sent without the I AGREE button: the account is missing in Payment settings.' }),
  };
}

const NOTICE_PAUSE = 10; // seconds

/**
 * The team's "Notify customer" button: the summary of the order as it stands now, through the order's own WhatsApp number.
 * Never says "sent" unless WhatsApp took the message.
 */
export async function notifyOrder(orderId, { by, language }) {
  const order = await getOrder(orderId);
  if (!order) throw new HttpError(404, 'Order not found');
  if (!order.items.length) throw new OrderError('This order has no product yet', 'no_items');
  if (!(await contextForOrder(order)).conversation) throw new OrderError('This order has no chat to write to', 'no_chat');
  // Two taps, or two people at once: one message.
  const name = `notify:${order.id}`;
  await query(`delete from job_locks where name like 'notify:%' and locked_until < now()`);
  const mine = await one(
    `insert into job_locks (name, locked_until) values ($1, now() + make_interval(secs => $2)) on conflict (name) do nothing returning name`, [name, NOTICE_PAUSE],
  );
  if (!mine) throw new OrderError('This was sent a moment ago. Wait a few seconds before sending it again.', 'just_sent', 409);
  let r;
  try {
    r = APPROVAL_STATUSES.includes(order.status)
      ? await sendOrderSummary(order.id, { by, language })
      : await sendNotice(order, { by, language });
    return r;
  } finally {
    if (!r?.sent && !r?.queued) await query('delete from job_locks where name = $1', [name]);
  }
}

/** What "Notify customer" would send now, and what became of the last one. */
export async function orderMessage(orderId, { language } = {}) {
  const order = await getOrder(orderId);
  if (!order) throw new HttpError(404, 'Order not found');
  const ctx = speaking(await contextForOrder(order), language);
  const last = ctx.conversation && await one(
    `select status, error, created_at, metadata->>'by' as by from messages
      where conversation_id = $1 and metadata->>'order_number' = $2 and metadata->>'kind' = any($3) order by id desc limit 1`,
    [ctx.conversation.id, order.order_number, ['order_notice', 'order_summary', 'payment_terms']],
  );
  const asks = APPROVAL_STATUSES.includes(order.status) ? M.SUMMARY_BUTTONS(order, 0)
    : order.status === 'payment_pending' && !order.terms_accepted_at && paymentAccount(ctx.settings) ? M.TERMS_BUTTONS(order) : [];
  return {
    text: M.orderText(order, lang(ctx)), language: lang(ctx), buttons: asks.map((b) => b.title), to: ctx.customer.wa_id,
    window_open: within24hWindow(ctx.customer), template: Boolean(ctx.settings.order_update_template_name), waiting: order.summary_due, last: last || null,
  };
}

async function notifyDispatch(ctx, order) {
  const payment = await getPaymentByOrder(order.id);
  const slip = M.dispatchSlipText(order, payment);
  await notifyAdmin({ type: 'order_confirmed', title: `Order ${order.order_number} confirmed – ready for dispatch`, body: slip, conversationId: ctx.conversation?.id });
  const to = normalizePhone(ctx.settings.dispatch_whatsapp_number);
  if (to) {
    try {
      await sendToTeam(to, slip);
    } catch (err) {
      await logger.error('order.dispatch_notify', err, { order: order.order_number });
    }
  }
}

async function afterConfirmed(ctx, confirmed, channel) {
  await addCustomerTags(ctx.customer.id, ['customer']);
  await notifyDispatch(ctx, confirmed);
  await logActivity({ type: 'order_confirmed', conversationId: ctx.conversation?.id, customerId: ctx.customer.id, orderId: confirmed.id, value: Number(confirmed.subtotal) - Number(confirmed.bundle_discount || 0), detail: { channel, order_type: confirmed.order_type } });
  await Promise.all([alertLowStock(), tagVipCustomers()]).catch((err) => logger.error('order.after_confirm', err, { order: confirmed.order_number }));
}

/** An order the team wrote: the customer said yes on the phone. The customer is told only by the Notify button. */
export async function confirmByTeam(orderId, { by, note }) {
  const confirmed = await approveOrder(orderId, { channel: 'admin', by, note });
  await afterConfirmed(await contextForOrder(confirmed), confirmed, 'admin');
  return getOrder(orderId);
}

/** Step 8: the customer approved the summary. Reserves stock, confirms, tells the team to dispatch. */
export async function confirmOrderApproval(ctx, order, { version, channel }) {
  const T = L(ctx);
  try {
    const confirmed = await approveOrder(order.id, { version, channel, by: 'customer' });
    await send(ctx, T.confirmed(confirmed.order_number, confirmed.advance_amount, confirmed.cod_amount), { order_number: confirmed.order_number, kind: 'order_confirmed' });
    await afterConfirmed(ctx, confirmed, channel);
    return { ok: true, order: confirmed };
  } catch (err) {
    if (!(err instanceof OrderError)) throw err;
    if (err.code === 'already_confirmed') await send(ctx, T.already(order.order_number));
    else if (err.code === 'stale_summary') await send(ctx, T.stale(order.order_number));
    else if (err.code === 'out_of_stock') {
      await send(ctx, T.soldOut(err.message.split(' ')[0], order.advance_amount));
      await activateHandover({ conversation: ctx.conversation, customer: ctx.customer, reason: `Sold out at confirmation: ${err.message}`, category: 'order_issue', triggeredBy: 'system' });
    } else await send(ctx, T.notReady(order.order_number));
    return { ok: false, code: err.code, error: err.message };
  }
}

export async function requestOrderChanges(ctx, order, { version }) {
  try {
    await requestChanges(order.id, { version });
    await send(ctx, L(ctx).change(order.order_number), { order_number: order.order_number });
    return { ok: true };
  } catch (err) {
    if (!(err instanceof OrderError)) throw err;
    await send(ctx, err.code === 'stale_summary' ? L(ctx).stale(order.order_number) : L(ctx).already(order.order_number));
    return { ok: false, code: err.code };
  }
}

const parseVersion = (v) => (v && /^v\d+$/.test(v) ? Number(v.slice(1)) : null);

/** Quick-reply buttons of the order workflow. Returns true when the tap was handled. */
export async function handleOrderButton(ctx, replyId) {
  const [action, number, ver] = String(replyId || '').split(':');
  if (!['agree_terms', 'change_order', 'order_confirm', 'order_change', 'confirm_order'].includes(action) || !number) return false;
  const order = await getOrderByNumber(number);
  if (!order || order.customer_id !== ctx.customer.id) return false;
  switch (action) {
    case 'agree_terms':
      await acceptPaymentTerms(ctx, order, 'button');
      return true;
    case 'change_order':
      if (order.status === 'confirmed' || !order.status.match(/^(new_inquiry|product_selected|details_pending|payment_pending)$/)) return false;
      await send(ctx, L(ctx).change(order.order_number), { order_number: order.order_number });
      return true;
    case 'order_confirm':
      await confirmOrderApproval(ctx, order, { version: parseVersion(ver) ?? -1, channel: 'button' });
      return true;
    case 'order_change':
      await requestOrderChanges(ctx, order, { version: parseVersion(ver) ?? -1 });
      return true;
    case 'confirm_order': // button from a summary sent before the advance-payment workflow
      if (SUMMARY_STATUSES.includes(order.status)) await send(ctx, L(ctx).stale(order.order_number));
      else if (order.status === 'confirmed') await send(ctx, L(ctx).already(order.order_number));
      else {
        await send(ctx, L(ctx).notReady(order.order_number));
        await notifyAdmin({ type: 'order_issue', title: `Old confirm button tapped: ${order.order_number}`, body: 'Please check this order with the customer.', conversationId: ctx.conversation.id });
      }
      return true;
    default:
      return false;
  }
}

/** After an admin verified the advance payment: send the summary (step 7). */
export async function afterPaymentVerified(orderId) {
  const order = await getOrder(orderId);
  const ctx = await contextForOrder(order);
  await logActivity({ type: 'payment_verified', conversationId: ctx.conversation?.id, customerId: ctx.customer.id, orderId, value: order.payment?.verified_amount });
  return sendOrderSummary(orderId);
}

export async function afterPaymentRejected(orderId, reason) {
  const order = await getOrder(orderId);
  const ctx = await contextForOrder(order);
  await logActivity({ type: 'payment_rejected', conversationId: ctx.conversation?.id, customerId: ctx.customer.id, orderId, ok: false });
  return sendBusinessInitiated({
    ...ctx, sender: 'system', text: L(ctx).rejected(order.order_number, reason),
    templateName: ctx.settings.order_update_template_name, templateLanguage: ctx.settings.order_update_template_language,
    templateParams: [order.order_number, 'Payment not verified'], metadata: { order_number: order.order_number },
  });
}

/** Status update for the customer after an admin dispatch step (24-hour window or approved template). */
export async function notifyStatusChange(order) {
  const ctx = await contextForOrder(order);
  const text = M.statusUpdateText(order, lang(ctx));
  if (!text || !ctx.settings.order_update_notifications) return { ok: false, reason: 'disabled' };
  return sendBusinessInitiated({
    ...ctx, sender: 'system', text,
    templateName: ctx.settings.order_update_template_name, templateLanguage: ctx.settings.order_update_template_language,
    templateParams: [order.order_number, order.status.replace(/_/g, ' ')], metadata: { order_number: order.order_number },
  });
}
