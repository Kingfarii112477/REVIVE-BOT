import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setupApp } from './helpers.js';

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
  async function makeConfirmedOrder() {
    await t.pool.query(`insert into products (sku, name, sizes, price, quantity) values ('RV-9', 'Shoe', '{42}', 4000, 5)`);
    await t.sendWebhook(t.text('923009998877', 'hi'));
    const { createOrderDraft, changeOrderStatus } = await import('../src/services/orders.js');
    const { rows: [customer] } = await t.pool.query('select * from customers');
    const { rows: [conversation] } = await t.pool.query('select * from conversations');
    const o = await createOrderDraft({ customer, conversation, createdBy: 'admin', input: {
      items: [{ product_id: 'RV-9', size: '42', quantity: 2 }], customer_name: 'Zain', phone: '03009998877',
      address: 'Block C, Johar Town', city: 'Lahore', payment_method: 'cod' } });
    return { order: await changeOrderStatus(o.id, 'confirmed', { by: 'test' }), conversation };
  }

  test('status transitions are enforced and customers are notified', async () => {
    const api = await t.login();
    const { order } = await makeConfirmedOrder();
    let { rows: [p] } = await t.pool.query(`select quantity from products where sku = 'RV-9'`);
    assert.equal(p.quantity, 3);

    const illegal = await api('POST', `/api/orders/${order.id}/status`, { status: 'pending_confirmation' });
    assert.equal(illegal.status, 422);

    const disp = await api('POST', `/api/orders/${order.id}/status`, { status: 'dispatched', courier: 'TCS', tracking_number: 'TCS123' });
    assert.equal(disp.status, 200);
    assert.equal(disp.data.order.status, 'dispatched');
    assert.equal(disp.data.notification.ok, true);
    assert.match(t.mocks.graph.sent.at(-1).text.body, /dispatched via TCS[\s\S]*TCS123/);

    const deliveredToPending = await api('POST', `/api/orders/${order.id}/status`, { status: 'delivered' });
    assert.equal(deliveredToPending.data.order.status, 'delivered');
    const after = await api('POST', `/api/orders/${order.id}/status`, { status: 'cancelled' });
    assert.equal(after.status, 422, 'delivered orders cannot be cancelled');
    const detail = await api('GET', `/api/orders/${order.id}`);
    assert.deepEqual(detail.data.history.map((h) => h.to_status), ['pending_confirmation', 'confirmed', 'dispatched', 'delivered']);
  });

  test('cancelling a confirmed order restores stock', async () => {
    const api = await t.login();
    const { order } = await makeConfirmedOrder();
    await api('POST', `/api/orders/${order.id}/status`, { status: 'cancelled', notify_customer: false });
    const { rows: [p] } = await t.pool.query(`select quantity from products where sku = 'RV-9'`);
    assert.equal(p.quantity, 5);
  });

  test('payment can only be marked paid by an admin (recorded verifier)', async () => {
    const api = await t.login();
    const { order } = await makeConfirmedOrder();
    const { setPaymentStatus } = await import('../src/services/orders.js');
    await assert.rejects(() => setPaymentStatus(order.id, 'paid', { by: 'ai' }), /Only an admin/);
    await assert.rejects(() => t.pool.query(`update orders set payment_status = 'paid' where id = $1`, [order.id]), /check constraint/);
    const r = await api('POST', `/api/orders/${order.id}/payment`, { payment_status: 'paid' });
    assert.equal(r.data.payment_status, 'paid');
    assert.equal(r.data.paid_verified_by, 1);
  });

  test('admin free-form messages are blocked outside the 24h window', async () => {
    const api = await t.login();
    const { conversation } = await makeConfirmedOrder();
    await t.pool.query(`update customers set last_inbound_at = now() - interval '25 hours'`);
    const r = await api('POST', `/api/conversations/${conversation.id}/messages`, { text: 'Hello' });
    assert.equal(r.status, 409);
    const tpl = await api('POST', `/api/conversations/${conversation.id}/messages`, { template_name: 'order_update', template_params: ['Zain'] });
    assert.equal(tpl.status, 201);
    assert.equal(t.mocks.graph.sent.at(-1).type, 'template');
  });

  test('dashboard overview and analytics reflect recorded orders only', async () => {
    const api = await t.login();
    await makeConfirmedOrder();
    const ov = await api('GET', '/api/overview');
    assert.equal(ov.data.orders.confirmed, 1);
    assert.equal(ov.data.orders.revenue, 8000);
    assert.equal(ov.data.customers.total, 1);
    const an = await api('GET', '/api/analytics?days=7');
    assert.equal(an.data.daily.length, 7);
    assert.equal(an.data.topProducts[0].units, 2);
  });
});

describe('settings & integrations', () => {
  test('validates settings and lists WhatsApp templates', async () => {
    const api = await t.login();
    assert.equal((await api('PATCH', '/api/settings', { followup_delay_hours: 30 })).status, 400);
    assert.equal((await api('PATCH', '/api/settings', { nope: 1 })).status, 400);
    const ok = await api('PATCH', '/api/settings', { followup_delay_hours: 4, ai_enabled: false });
    assert.equal(ok.data.settings.followup_delay_hours, 4);
    const tpl = await api('GET', '/api/integrations/whatsapp/templates');
    assert.equal(tpl.data.templates[0].name, 'followup_v1');
    const test1 = await api('POST', '/api/integrations/whatsapp/test');
    assert.equal(test1.data.phone.verified_name, 'REVIVE PK');
    const integ = await api('GET', '/api/integrations');
    assert.equal(integ.data.whatsapp.accessToken.includes('test-wa-token'), false, 'token is masked');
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
  });
  test('data deletion URL redirects to the deletion section', async () => {
    const r = await fetch(`${t.base}/data-deletion`, { redirect: 'manual' });
    assert.equal(r.status, 301);
    assert.equal(r.headers.get('location'), '/privacy#data-deletion');
  });
});
