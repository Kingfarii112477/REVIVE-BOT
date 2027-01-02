import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setupApp } from './helpers.js';
import { confirmedOrder, configurePayment } from './flow.js';

let t;
before(async () => { t = await setupApp(); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

describe('admin API security', () => {
  test('requires authentication', async () => {
    const r = await fetch(`${t.base}/api/products`);
    assert.equal(r.status, 401);
  });
  test('rejects wrong passwords', async () => {
    const r = await fetch(`${t.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@test.pk', password: 'wrong-password' }) });
    assert.equal(r.status, 401);
  });
  test('state-changing requests need the CSRF header', async () => {
    const api = await t.login();
    const login = await fetch(`${t.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@test.pk', password: 'correct-horse-battery' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const r = await fetch(`${t.base}/api/products`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 403);
    assert.equal((await api('GET', '/api/products')).status, 200);
  });
  test('session cookie is httpOnly', async () => {
    const r = await fetch(`${t.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@test.pk', password: 'correct-horse-battery' }) });
    assert.match(r.headers.get('set-cookie'), /HttpOnly/i);
  });
  test('cron endpoint requires the secret', async () => {
    assert.equal((await fetch(`${t.base}/api/cron/run`, { method: 'POST' })).status, 401);
    const ok = await fetch(`${t.base}/api/cron/run`, { method: 'POST', headers: { 'x-cron-secret': 'cron-secret-123' } });
    assert.equal(ok.status, 200);
  });
});

describe('products', () => {
  test('CRUD, validation, search and image by URL', async () => {
    const api = await t.login();
    const bad = await api('POST', '/api/products', { sku: 'bad sku!', name: 'x' });
    assert.equal(bad.status, 400);
    const created = await api('POST', '/api/products', {
      sku: 'rv-500', name: 'Puma Suede Classic', brand: 'Puma', category: 'sneakers', sizes: ['41', '42'], price: 4800, quantity: 2,
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.sku, 'RV-500');
    assert.equal(created.data.stock_status, 'low_stock');
    const dup = await api('POST', '/api/products', { sku: 'RV-500', name: 'Dup' });
    assert.equal(dup.status, 409);
    const img = await api('POST', `/api/products/${created.data.id}/images`, { url: 'https://example.com/puma.jpg' });
    assert.equal(img.status, 201);
    assert.equal(img.data.product.images.length, 1);
    const search = await api('GET', '/api/products?q=puma%20suede&size=42');
    assert.equal(search.data.total, 1);
    const none = await api('GET', '/api/products?size=45');
    assert.equal(none.data.total, 0);
    const upd = await api('PATCH', `/api/products/${created.data.id}`, { quantity: 0 });
    assert.equal(upd.data.stock_status, 'out_of_stock');
    const up = await fetch(`${t.base}/api/products/${created.data.id}/images`, { method: 'POST' });
    assert.equal(up.status, 401);
    const del = await api('DELETE', `/api/products/${created.data.id}`);
    assert.equal(del.data.deleted, true);
  });
});

describe('orders', () => {
  async function makeConfirmedOrder(api) {
    await t.pool.query(`insert into products (sku, name, sizes, price, quantity) values ('RV-9', 'Shoe', '{42}', 4000, 5)`);
    await configurePayment(api);
    const order = await confirmedOrder(t, api, { quantity: 2 });
    const { rows: [conversation] } = await t.pool.query('select * from conversations');
    return { order, conversation };
  }

  test('status transitions are enforced and customers are notified', async () => {
    const api = await t.login();
    const { order } = await makeConfirmedOrder(api);
    let { rows: [p] } = await t.pool.query(`select quantity from products where sku = 'RV-9'`);
    assert.equal(p.quantity, 3, 'stock reserved on approval');

    const illegal = await api('POST', `/api/orders/${order.id}/status`, { status: 'payment_pending' });
    assert.equal(illegal.status, 422);
    const noCourier = await api('POST', `/api/orders/${order.id}/status`, { status: 'dispatched' });
    assert.equal(noCourier.status, 400, 'tracking comes from the team: courier required');

    const disp = await api('POST', `/api/orders/${order.id}/status`, { status: 'dispatched', courier: 'TCS', tracking_number: 'TCS123' });
    assert.equal(disp.status, 200);
    assert.equal(disp.data.order.status, 'dispatched');
    assert.equal(disp.data.notification.ok, true);
    assert.match(t.mocks.graph.sent.at(-1).text.body, /dispatched via TCS[\s\S]*TCS123[\s\S]*PKR 8,000/);

    const transit = await api('POST', `/api/orders/${order.id}/status`, { status: 'in_transit' });
    assert.equal(transit.data.order.status, 'in_transit');
    const delivered = await api('POST', `/api/orders/${order.id}/status`, { status: 'delivered' });
    assert.equal(delivered.data.order.status, 'delivered');
    const after = await api('POST', `/api/orders/${order.id}/status`, { status: 'cancelled' });
    assert.equal(after.status, 422, 'delivered orders cannot be cancelled');
    const detail = await api('GET', `/api/orders/${order.id}`);
    const path = detail.data.history.map((h) => h.to_status);
    assert.equal(path[0], 'new_inquiry');
    assert.ok(path.includes('payment_verification') && path.includes('payment_verified') && path.includes('summary_sent'));
    assert.deepEqual(path.slice(-4), ['confirmed', 'dispatched', 'in_transit', 'delivered']);
    assert.deepEqual(detail.data.transitions, ['returned']);
  });

  test('cancelling a confirmed order restores stock', async () => {
    const api = await t.login();
    const { order } = await makeConfirmedOrder(api);
    const noReason = await api('POST', `/api/orders/${order.id}/status`, { status: 'cancelled', notify_customer: false });
    assert.equal(noReason.status, 400, 'a paid order needs the reason and refund plan');
    const r = await api('POST', `/api/orders/${order.id}/status`, { status: 'cancelled', notify_customer: false, note: 'Out of stock after damage check; refunding PKR 520' });
    assert.equal(r.status, 200);
    const { rows: [p] } = await t.pool.query(`select quantity from products where sku = 'RV-9'`);
    assert.equal(p.quantity, 5);
  });

  test('payments are verified only by an admin, with the transaction ID, and recorded', async () => {
    const api = await t.login();
    const { order } = await makeConfirmedOrder(api);
    const { setPaymentStatus } = await import('../src/services/orders.js');
    await assert.rejects(() => setPaymentStatus(order.id, 'paid', { by: 'ai' }), /Only an admin/);
    // The database itself refuses a "paid" order without the verifying admin.
    await assert.rejects(() => t.pool.query('update orders set paid_verified_by = null where id = $1', [order.id]), /check constraint/);
    const manual = await api('POST', `/api/orders/${order.id}/payment`, { payment_status: 'paid' });
    assert.equal(manual.status, 422, 'advance payments use the verification panel');
    const { rows: [pay] } = await t.pool.query('select * from payments where order_id = $1', [order.id]);
    assert.equal(pay.status, 'verified');
    assert.equal(Number(pay.verified_by), 1);
    assert.equal(pay.transaction_ref_norm, '0451234567');
    const refund = await api('POST', `/api/orders/${order.id}/payment`, { payment_status: 'refunded' });
    assert.equal(refund.data.payment_status, 'refunded');
  });

  test('admin free-form messages are blocked outside the 24h window', async () => {
    const api = await t.login();
    const { conversation } = await makeConfirmedOrder(api);
    await t.pool.query(`update customers set last_inbound_at = now() - interval '25 hours'`);
    const r = await api('POST', `/api/conversations/${conversation.id}/messages`, { text: 'Hello' });
    assert.equal(r.status, 409);
    const tpl = await api('POST', `/api/conversations/${conversation.id}/messages`, { template_name: 'order_update', template_params: ['Zain'] });
    assert.equal(tpl.status, 201);
    assert.equal(t.mocks.graph.sent.at(-1).type, 'template');
  });

  test('dashboard overview and analytics reflect recorded orders only', async () => {
    const api = await t.login();
    await makeConfirmedOrder(api);
    const ov = await api('GET', '/api/overview');
    assert.equal(Number(ov.data.orders.confirmed), 1);
    assert.equal(Number(ov.data.orders.revenue), 8000, 'product sales, delivery charge excluded');
    assert.equal(Number(ov.data.orders.revenue_paid), 1040, 'verified advance payments: PKR 520 for each of the two pairs');
    assert.equal(Number(ov.data.customers.total), 1);
    // The period chosen on the dashboard moves only the period figures.
    await t.pool.query("update orders set confirmed_at = now() - interval '20 days'");
    await t.pool.query("update customers set created_at = now() - interval '20 days'");
    for (const [days, revenue, customers] of [['7', 0, 0], ['30', 8000, 1], ['', 8000, 1], ['x', 8000, 1]]) {
      const { data } = await api('GET', `/api/overview?days=${days}`);
      assert.deepEqual([Number(data.orders.revenue_period), Number(data.customers.new_period), Number(data.orders.revenue)], [revenue, customers, 8000], `days=${days}`);
    }
    await t.pool.query('update orders set confirmed_at = now()');
    await t.pool.query('update customers set created_at = now()');
    const an = await api('GET', '/api/analytics?days=7');
    assert.equal(an.data.daily.length, 7);
    assert.equal(Number(an.data.topProducts[0].units), 2);
    assert.equal(Number(an.data.funnel.orders_started), 1);
    assert.equal(Number(an.data.funnel.payment_verified), 1);
    assert.equal(Number(an.data.funnel.confirmed), 1);
    assert.equal(Number(an.data.payments.verified), 1);
    assert.equal(Number(an.data.channels.retail_orders), 1);
  });
});

describe('settings & integrations', () => {
  test('validates settings and lists WhatsApp templates', async () => {
    const api = await t.login();
    assert.equal((await api('PATCH', '/api/settings', { followup_delay_hours: 30 })).status, 400);
    assert.equal((await api('PATCH', '/api/settings', { nope: 1 })).status, 400);
    const ok = await api('PATCH', '/api/settings', { followup_delay_hours: 4, ai_enabled: false });
    assert.equal(ok.data.settings.followup_delay_hours, 4);
    const tpl = await api('GET', '/api/accounts/1/templates');
    assert.equal(tpl.data.templates[0].name, 'followup_v1');
    const test1 = await api('POST', '/api/accounts/1/check');
    assert.equal(test1.data.phone.verified_name, 'REVIVE PK');
    const list = await api('GET', '/api/accounts');
    assert.equal(list.data.accounts[0].source, 'environment');
    assert.equal(JSON.stringify(list.data).includes('test-wa-token'), false, 'the token never reaches the browser');
  });

  test('AI extra instructions allow up to 20000 characters; other texts stay at 4000', async () => {
    const api = await t.login();
    const long = 'ردّ ہمیشہ مختصر رکھیں۔ Keep replies short. '.repeat(500).slice(0, 20000);
    assert.equal(long.length, 20000);
    const ok = await api('PATCH', '/api/settings', { ai_extra_instructions: long });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.settings.ai_extra_instructions, long, 'saved in full, Urdu included');
    const tooLong = await api('PATCH', '/api/settings', { ai_extra_instructions: `${long}x` });
    assert.equal(tooLong.status, 400);
    assert.match(JSON.stringify(tooLong.data), /max 20000 chars/);
    assert.equal((await api('PATCH', '/api/settings', { business_info: 'x'.repeat(4001) })).status, 400);
    await api('PATCH', '/api/settings', { ai_extra_instructions: '' });
  });

  test('the retired bank-details box is ignored, so an older dashboard can still save', async () => {
    const api = await t.login();
    const before = await api('GET', '/api/settings');
    const r = await api('PATCH', '/api/settings', { bank_details: 'Bank: X', delivery_info: 'Courier delivery only.' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal('bank_details' in r.data.settings, false);
    assert.equal(r.data.settings.delivery_info, 'Courier delivery only.');
    const { defaults } = before.data;
    assert.equal('bank_details' in defaults, false);
    assert.doesNotMatch(defaults.business_info, /bank transfer|original/i, 'no payment method or authenticity claim the workflow does not support');
    assert.match(defaults.delivery_info, /paid in advance.*cash .*on delivery/i);
    await api('PATCH', '/api/settings', { delivery_info: before.data.settings.delivery_info });
  });
});

describe('public privacy policy', () => {
  test('serves the privacy page without login, with security headers', async () => {
    const r = await fetch(`${t.base}/privacy`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.ok(r.headers.get('content-security-policy'));
    const html = await r.text();
    assert.match(html, /Privacy Policy/);
    assert.match(html, /id="data-deletion"/);
    assert.match(html, /DELETE MY DATA/);
    assert.doesNotMatch(html, /bank transfer/i, 'describes the advance payment that is actually used');
    assert.match(html, /advance delivery-charge payment/);
    assert.match(html, /voice notes/);
    assert.match(html, /compared on your own phone/);
    assert.match(html, /Delete your shop account/);
    assert.match(html, /id="review-rules"/);
  });
  test('data deletion URL redirects to the deletion section', async () => {
    const r = await fetch(`${t.base}/data-deletion`, { redirect: 'manual' });
    assert.equal(r.status, 301);
    assert.equal(r.headers.get('location'), '/privacy#data-deletion');
  });
});
