// Orders the team writes itself in the dashboard, the order summary, and the "Notify customer" button.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { call, say, setupApp } from './helpers.js';
import { connectAll, mockFive } from './accounts.js';
import { button, configurePayment, PASSWORD, placeOrder, verify } from './flow.js';

let t;
let api;
before(async () => { t = await setupApp(); });
after(async () => { await t.close(); });

const C = '923009998877';
const rows = async (sql, params) => (await t.pool.query(sql, params)).rows;
const sent = () => t.mocks.graph.sent;
const bodyOf = (m) => m?.text?.body || m?.interactive?.body?.text || '';

beforeEach(async () => {
  await t.reset();
  await again();
  await rows(`insert into products (sku, name, brand, model, sizes, price, quantity, purchase_price)
              values ('RV-9', 'Nike Pegasus 40', 'Nike', 'Pegasus 40', '{42}', 4000, 1, 1000),
                     ('RV-10', 'Adidas Samba', 'Adidas', 'Samba', '{41,42}', 6500, 3, 1500),
                     ('RV-11', 'Puma Suede', 'Puma', 'Suede', '{43}', null, 2, null)`);
  api = await t.login();
  await configurePayment(api);
});

const input = (extra = {}) => ({
  account_id: 1, whatsapp_number: '0300 9998877', customer_name: 'Zain Ahmed', address: 'House 5, Block C, Johar Town', city: 'lahore',
  items: [{ sku: 'RV-10', size: '42', quantity: 1 }], ...extra,
});
const create = async (extra) => {
  const r = await api('POST', '/api/orders', input(extra));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const notify = (o, lang = 'en') => api('POST', `/api/orders/${o.id}/notify`, { lang });
/** The customer wrote within the last 24 hours. */
const openWindow = () => t.sendWebhook(t.text(C, 'STOP')); // answered by the system, not by the AI
const again = () => rows(`delete from job_locks where name like 'notify:%'`);

describe('an order written by the team', () => {
  test('is saved with stock prices, the advance per pair and a ready customer record, and nothing is sent', async () => {
    const o = await create({ items: [{ sku: 'RV-10', size: '42', quantity: 2 }], notes: 'Call before delivery' });
    assert.equal(o.order_number, 'ORD-1001');
    assert.equal(o.status, 'payment_pending');
    assert.equal(o.created_by, 'admin');
    assert.equal(o.payment_method, 'cod_advance');
    assert.deepEqual([o.subtotal, o.advance_amount, o.cod_amount, o.total].map(Number), [13000, 1040, 13000, 14040]);
    assert.deepEqual([o.phone, o.whatsapp_number, o.city, o.province, o.notes], [C, C, 'Lahore', 'Punjab', 'Call before delivery']);
    assert.equal(o.history[0].changed_by, 'owner@test.pk');
    const [c] = await rows('select * from customers');
    assert.deepEqual([c.wa_id, c.name, c.city, c.account_id], [C, 'Zain Ahmed', 'Lahore', 1]);
    assert.equal(sent().length, 0, 'no message goes by itself');
    const [p] = await rows(`select quantity from products where sku = 'RV-10'`);
    assert.equal(p.quantity, 3, 'stock is taken when the order is confirmed');
    const log = await rows(`select action, target from audit_log where action = 'order_created'`);
    assert.deepEqual(log, [{ action: 'order_created', target: 'ORD-1001' }]);
  });

  test('the team may change a price, also for a pair without one', async () => {
    const o = await create({ items: [{ sku: 'RV-10', size: '41', quantity: 1, unit_price: 6000 }, { sku: 'RV-11', quantity: 1, unit_price: 5000 }] });
    assert.deepEqual(o.items.map((i) => [i.sku, i.size, Number(i.unit_price)]), [['RV-10', '41', 6000], ['RV-11', '43', 5000]]);
    assert.equal(Number(o.cod_amount), 11000);
  });

  test('gets the bundle offer at stock prices, but not on top of a price the team agreed', async () => {
    await api('PATCH', '/api/settings', { bundle_enabled: true });
    const two = [{ sku: 'RV-10', size: '42', quantity: 2 }];
    const q = await api('POST', '/api/orders/quote', { items: two });
    assert.deepEqual([q.data.subtotal, q.data.bundle_discount, q.data.advance_amount, q.data.cod_amount, q.data.total], [13000, 650, 1040, 12350, 13390]);
    const o = await create({ items: two });
    assert.deepEqual([o.bundle_discount, o.cod_amount, o.total].map(Number), [650, 12350, 13390]);
    const agreed = await api('POST', '/api/orders/quote', { items: [{ ...two[0], unit_price: 6000 }] });
    assert.deepEqual([agreed.data.bundle_discount, agreed.data.cod_amount], [0, 12000]);
  });

  test('is refused with a clear reason when stock, size, price or an address is wrong', async () => {
    const bad = async (extra, re) => {
      const r = await api('POST', '/api/orders', input(extra));
      assert.equal(r.status, 422, JSON.stringify(r.data));
      assert.match(r.data.error, re);
    };
    await bad({ items: [{ sku: 'RV-9', quantity: 2 }] }, /Only 1 of RV-9/);
    await bad({ items: [{ sku: 'RV-9', quantity: 1 }, { sku: 'RV-9', quantity: 1 }] }, /Only 1 of RV-9/);
    await bad({ items: [{ sku: 'RV-10', size: '45', quantity: 1 }] }, /Size 45 is not available/);
    await bad({ items: [{ sku: 'RV-11', quantity: 1 }] }, /Price for RV-11 is not set/);
    await bad({ address: 'Lahore' }, /complete address/);
    await bad({ city: 'Chak 5' }, /city/);
    await bad({ city: 'Someplace' }, /province/i);
    assert.equal((await api('POST', '/api/orders', input({ items: [] }))).status, 400);
    assert.deepEqual(await rows('select id from orders'), []);
    assert.deepEqual(await rows('select id from customers'), [], 'a refused order leaves no customer behind');
  });

  test('a customer has one open order at a time: a double tap makes no second order', async () => {
    const both = await Promise.all([api('POST', '/api/orders', input()), api('POST', '/api/orders', input())]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
    const r = await api('POST', '/api/orders', input());
    assert.equal(r.status, 409);
    assert.match(r.data.error, /ORD-1001/);
    assert.equal((await rows('select id from orders')).length, 1);
  });

  test('finds the details of a customer who is known already', async () => {
    await create();
    const r = await api('GET', '/api/orders/customer?phone=0300-9998877');
    assert.equal(r.data.items.length, 1);
    const [c] = r.data.items;
    assert.deepEqual([c.account_id, c.name, c.city, c.address, c.window_open, c.open_order], [1, 'Zain Ahmed', 'Lahore', 'House 5, Block C, Johar Town', false, 'ORD-1001']);
    assert.deepEqual((await api('GET', '/api/orders/customer?phone=03001111111')).data.items, []);
  });

  test('a price the team agreed stays when the AI changes the order in the chat', async () => {
    await openWindow();
    const o = await create({ items: [{ sku: 'RV-10', size: '42', quantity: 1, unit_price: 6000 }] });
    t.mocks.gemini.script.push(call('update_order', { items: [{ product_id: 'RV-10', size: '41', quantity: 1 }] }), say('Theek hai.'));
    await t.sendWebhook(t.text(C, 'size 41 kar dein'));
    const [i] = await rows('select size, unit_price from order_items where order_id = $1', [o.id]);
    assert.deepEqual([i.size, Number(i.unit_price)], ['41', 6000]);
  });

  test('is not cancelled by itself when it stays unpaid', async () => {
    const { cancelAbandonedOrders } = await import('../src/services/orders.js');
    await create();
    await rows(`update orders set created_at = now() - interval '9 days', status_changed_at = now() - interval '9 days'`);
    assert.equal(await cancelAbandonedOrders(3), 0);
  });

  test('needs the permission to manage orders, and access to that WhatsApp number', async () => {
    const add = (email, permissions, account_ids) => api('POST', '/api/team', { email, name: 'Team', password: PASSWORD, role: 'agent', permissions, account_ids });
    assert.equal((await add('pack@test.pk', ['dispatch'])).status, 201);
    const packer = await t.login({ email: 'pack@test.pk', password: PASSWORD });
    assert.equal((await packer('POST', '/api/orders', input())).status, 403);
    assert.equal((await add('two@test.pk', ['orders'], [2])).status, 201);
    const second = await t.login({ email: 'two@test.pk', password: PASSWORD });
    assert.equal((await second('POST', '/api/orders', input())).status, 403);
    const o = await create();
    assert.equal((await second('POST', `/api/orders/${o.id}/notify`, {})).status, 404);
    assert.deepEqual((await second('GET', `/api/orders/customer?phone=${C}`)).data.items, []);
  });
});

describe('order summary', () => {
  test('shows items, amounts and address, and says honestly that the advance is still open', async () => {
    const o = await create({ items: [{ sku: 'RV-10', size: '42', quantity: 2 }] });
    const { data } = await api('GET', `/api/orders/${o.id}/message?lang=en`);
    for (const part of ['Order ID: *ORD-1001*', 'Adidas Samba', 'SKU: RV-10', 'Size: 42', 'Quantity: 2', 'PKR 13,000', 'PKR 1,040', 'Name: Zain Ahmed',
      '+92 300 9998877', 'House 5, Block C, Johar Town, Lahore, Punjab']) assert.ok(data.text.includes(part), `has ${part}\n${data.text}`);
    assert.doesNotMatch(data.text, /VERIFIED|✅/, 'nothing is called paid before it is');
    assert.doesNotMatch(data.text, /Tap|03450000001/, 'the copy text names no buttons and no account');
    assert.equal(data.window_open, false);
    assert.equal(data.last, null);
    const ur = await api('GET', `/api/orders/${o.id}/message?lang=roman_urdu`);
    assert.match(ur.data.text, /Naam: Zain Ahmed/);
  });

  test('works for an order from WhatsApp too', async () => {
    const o = await placeOrder(t);
    const { data } = await api('GET', `/api/orders/${o.id}/message?lang=en`);
    assert.match(data.text, /Nike Pegasus 40[\s\S]*PKR 4,000/);
    assert.equal(data.window_open, true);
  });

  test('keeps the phone number readable in Urdu, which runs from right to left', async () => {
    const o = await create();
    const { text } = (await api('GET', `/api/orders/${o.id}/message?lang=ur`)).data;
    assert.match(text, /: \u200E\+92 300 9998877$/m);
  });

  test('leaves out what is not known yet', async () => {
    const o = await create();
    await rows(`update orders set status = 'details_pending', address = null, customer_name = null, phone = null`);
    const { data } = await api('GET', `/api/orders/${o.id}/message?lang=en`);
    assert.doesNotMatch(data.text, /null|undefined|Name:|Phone:/);
  });
});

describe('Notify customer', () => {
  test('sends the summary with I AGREE, and the tap goes on to the payment account', async () => {
    await openWindow();
    const o = await create();
    sent().length = 0;
    const r = await notify(o);
    assert.deepEqual([r.status, r.data.sent], [200, true], JSON.stringify(r.data));
    assert.equal(sent().length, 1);
    assert.equal(sent()[0].to, C);
    assert.match(bodyOf(sent()[0]), /ORDER SUMMARY[\s\S]*Adidas Samba[\s\S]*I AGREE/);
    assert.deepEqual(sent()[0].interactive.action.buttons.map((b) => b.reply.id), ['agree_terms:ORD-1001', 'change_order:ORD-1001']);
    await t.sendWebhook(button(t, C, 'agree_terms:ORD-1001', '✅ I AGREE'));
    assert.match(bodyOf(sent().at(-1)), /03450000001/);
    const { data } = await api('GET', `/api/orders/${o.id}/message`);
    assert.equal(data.last.status, 'sent');
  });

  test('a second tap within seconds sends nothing twice', async () => {
    await openWindow();
    const o = await create();
    sent().length = 0;
    await notify(o);
    const r = await notify(o);
    assert.equal(r.status, 409);
    assert.equal(sent().length, 1);
    await again();
    assert.equal((await notify(o)).data.sent, true);
  });

  test('outside the 24 hours nothing is called sent; it goes out when the customer writes', async () => {
    const o = await create();
    const r = await notify(o);
    assert.deepEqual([r.status, r.data.sent, r.data.queued, r.data.code], [200, false, true, 'window_closed']);
    assert.equal(sent().length, 0);
    assert.equal((await rows('select id from messages')).length, 0);
    t.mocks.gemini.script.push(say('Ji, order ki tafseel upar hai.'));
    await t.sendWebhook(t.text(C, 'Salam'));
    assert.match(bodyOf(sent()[0]), /ORDER SUMMARY[\s\S]*ORD-1001/);
    assert.equal(sent().filter((m) => /ORDER SUMMARY/.test(bodyOf(m))).length, 1);
    t.mocks.gemini.script.push(say('Ji.'));
    await t.sendWebhook(t.text(C, 'ok'));
    assert.equal(sent().filter((m) => /ORDER SUMMARY/.test(bodyOf(m))).length, 1, 'only once');
  });

  test('two messages at once bring the waiting summary only once', async () => {
    const o = await create();
    await notify(o);
    await rows('update customers set last_inbound_at = now()');
    const { sendDueSummaries } = await import('../src/services/orderFlow.js');
    await Promise.all([sendDueSummaries(o.customer_id), sendDueSummaries(o.customer_id)]);
    assert.equal(sent().filter((m) => bodyOf(m).includes(o.order_number)).length, 1);
  });

  test('uses the approved template outside the 24 hours when there is one', async () => {
    await api('PATCH', '/api/settings', { order_update_template_name: 'order_update', order_update_template_language: 'en' });
    const o = await create();
    const r = await notify(o);
    assert.deepEqual([r.data.sent, r.data.queued, r.data.nudged], [false, true, true]);
    assert.equal(sent()[0].template.name, 'order_update');
  });

  test('a refusal by WhatsApp is shown as a failure', async () => {
    await openWindow();
    const o = await create();
    t.mocks.graph.failNext = 1;
    const r = await notify(o);
    assert.equal(r.data.sent, false);
    assert.match(r.data.reason, /Re-engagement/);
    const { data } = await api('GET', `/api/orders/${o.id}/message`);
    assert.equal(data.last.status, 'failed');
    assert.equal((await rows('select terms_sent_at from orders'))[0].terms_sent_at, null);
  });

  test('without payment details the summary goes out as plain text, without a button that leads nowhere', async () => {
    await rows(`delete from automation_settings where key like 'payment_account%'`);
    (await import('../src/services/settings.js')).invalidateSettings();
    await openWindow();
    const o = await create();
    const r = await notify(o);
    assert.equal(r.data.sent, true);
    assert.equal(sent().at(-1).type, 'text');
    assert.match(r.data.note, /Payment settings/);
  });

  test('goes out through the WhatsApp number of the order', async () => {
    const wa = mockFive(t);
    await connectAll(api);
    const o = await create({ account_id: 2 });
    await rows('update customers set last_inbound_at = now()');
    assert.equal((await notify(o)).data.sent, true);
    assert.deepEqual(wa.sent.map((m) => [m.slot, m.to]), [[2, C]]);
  });
});

describe('advance and confirmation of an order written by the team', () => {
  test('the team records an advance it received, then confirms what the customer agreed on the phone', async () => {
    const o = await create({ items: [{ sku: 'RV-9', quantity: 1 }] });
    const early = await api('POST', `/api/orders/${o.id}/confirm`, { note: 'agreed on the phone' });
    assert.equal(early.status, 422, 'not before the advance');
    const v = await verify(api, o, { ref: '0451234567', amount: 520 });
    assert.equal(v.order.status, 'payment_verified');
    assert.equal(v.summary.sent, false);
    assert.ok(!v.order.payment_events.some((e) => e.event === 'payment_requested'), 'the account was never sent, so it does not say so');
    const text = (await api('GET', `/api/orders/${o.id}/message?lang=en`)).data.text;
    assert.match(text, /VERIFIED/);
    const r = await api('POST', `/api/orders/${o.id}/confirm`, { note: 'agreed on the phone' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual([r.data.status, r.data.approval_channel, r.data.stock_deducted], ['confirmed', 'admin', true]);
    assert.ok(r.data.history.some((h) => h.changed_by === 'owner@test.pk' && /agreed on the phone/.test(h.note)));
    assert.equal((await rows(`select quantity from products where sku = 'RV-9'`))[0].quantity, 0);
    assert.equal(sent().length, 0, 'the customer hears it from the Notify button');
    assert.equal((await api('POST', `/api/orders/${o.id}/confirm`, { note: 'agreed on the phone' })).status, 422);
  });

  test('an order from the chat still needs the customer', async () => {
    const o = await placeOrder(t);
    await rows(`update orders set payment_details_sent_at = now()`);
    const { ensurePayment } = await import('../src/services/payments.js');
    await ensurePayment(o, { method: 'Easypaisa', amount: 520 });
    await verify(api, o);
    const r = await api('POST', `/api/orders/${o.id}/confirm`, { note: 'agreed on the phone' });
    assert.equal(r.status, 422);
    assert.match(r.data.error, /customer/i);
  });
});
