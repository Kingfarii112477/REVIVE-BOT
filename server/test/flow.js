// Drives an order through the real advance-payment workflow (webhooks, services and admin API),
// so tests of later steps start from a genuinely verified/confirmed order.
import assert from 'node:assert/strict';
import { say } from './helpers.js';

export const PASSWORD = 'correct-horse-battery';
// Test values only: the real account is configured in the dashboard / environment, never in the repository.
export const PAYMENT = {
  payment_method_name: 'Easypaisa', payment_bank_name: 'EASYPAISA', payment_account_title: 'TEST ACCOUNT HOLDER',
  payment_account_number: '03450000001',
};

export async function configurePayment(api, extra = {}) {
  const r = await api('PATCH', '/api/settings', { ...PAYMENT, ...extra, confirm_password: PASSWORD });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.settings;
}

export const button = (t, wa, id, title = 'button') => t.inbound(wa, {
  type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } },
});

export async function customerRows(t, wa) {
  const { rows: [customer] } = await t.pool.query('select * from customers where wa_id = $1', [wa]);
  const { rows: [conversation] } = await t.pool.query('select * from conversations where customer_id = $1', [customer.id]);
  return { customer, conversation };
}

/** Product + details saved as the AI tool would, then the payment terms sent. Returns the order. */
export async function placeOrder(t, { wa = '923009998877', sku = 'RV-9', size = '42', quantity = 1, details = {} } = {}) {
  const { rows } = await t.pool.query('select 1 from customers where wa_id = $1', [wa]);
  if (!rows.length) await t.sendWebhook(t.text(wa, 'hi'));
  const { saveOrderDraft, getOrder } = await import('../src/services/orders.js');
  const { sendPaymentTerms } = await import('../src/services/orderFlow.js');
  const { getSettings } = await import('../src/services/settings.js');
  const { customer, conversation } = await customerRows(t, wa);
  const settings = await getSettings({ fresh: true });
  const r = await saveOrderDraft({
    customer, conversation, settings, createdBy: 'ai',
    input: {
      items: [{ product_id: sku, size, quantity }], customer_name: 'Zain Ahmed', phone: `0${wa.slice(2)}`,
      address: 'House 5, Block C, Johar Town', city: 'Lahore', new_order: true, ...details,
    },
  });
  assert.deepEqual(r.problems, []);
  assert.equal(r.order.status, 'payment_pending');
  const terms = await sendPaymentTerms({ customer, conversation, settings }, await getOrder(r.order.id));
  assert.equal(terms.sent, true);
  return getOrder(r.order.id);
}

/** Customer taps I AGREE, pays and sends a screenshot with the TID in the caption. */
export async function payAdvance(t, order, { wa = '923009998877', ref = 'TID 0451234567', screenshot = 'receipt-1', amount = Number(order.advance_amount) } = {}) {
  await t.sendWebhook(button(t, wa, `agree_terms:${order.order_number}`, '✅ I AGREE'));
  const mediaId = `shot-${screenshot}`;
  t.mocks.graph.media[mediaId] = { mimeType: 'image/jpeg', buffer: Buffer.from(`jpeg:${screenshot}`) };
  t.mocks.gemini.script.push(say(JSON.stringify({
    is_payment_receipt: true, app: 'Easypaisa', status_text: 'Successful', amount, transaction_id: ref.replace(/\D/g, ''),
    receiver_name: PAYMENT.payment_account_title, receiver_account: PAYMENT.payment_account_number, sender_name: 'Zain',
    date_time: '2026-12-20 14:00', looks_edited: false, notes: '',
  })));
  await t.sendWebhook(t.inbound(wa, { type: 'image', image: { id: mediaId, mime_type: 'image/jpeg', caption: ref } }));
}

export async function verify(api, order, { ref = '0451234567', amount = Number(order.advance_amount) } = {}) {
  const r = await api('POST', `/api/orders/${order.id}/payment/verify`, { transaction_ref: ref, amount });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}

/** All the way to CONFIRMED by the customer's button tap. */
export async function confirmedOrder(t, api, opts = {}) {
  const wa = opts.wa || '923009998877';
  const order = await placeOrder(t, { ...opts, wa });
  await payAdvance(t, order, { wa, ...(opts.pay || {}) });
  const v = await verify(api, order, opts.pay ? { ref: opts.pay.ref?.replace(/\D/g, ''), amount: opts.pay.amount } : {});
  assert.equal(v.summary.sent, true, JSON.stringify(v.summary));
  await t.sendWebhook(button(t, wa, `order_confirm:${order.order_number}:v${v.summary.version}`, '✅ CONFIRM ORDER'));
  const { getOrder } = await import('../src/services/orders.js');
  const done = await getOrder(order.id);
  assert.equal(done.status, 'confirmed');
  return done;
}
