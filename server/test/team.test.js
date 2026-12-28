// Team accounts and permissions: the owner decides who manages inventory, pricing, payments, voice, orders and dispatch.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setupApp } from './helpers.js';
import { configurePayment, payAdvance, placeOrder } from './flow.js';

let t;
before(async () => { t = await setupApp(); });
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  await t.pool.query(`insert into products (sku, name, sizes, price, quantity) values ('RV-9', 'Shoe', '{42}', 4000, 3)`);
});

async function addMember(owner, body) {
  const r = await owner('POST', '/api/team', { password: 'team-member-pass-1', ...body });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}

describe('team and permissions', () => {
  test('a chat agent can handle customers and orders but not payments, prices, settings or the team', async () => {
    const owner = await t.login();
    const member = await addMember(owner, { email: 'agent@test.pk', name: 'Chat Agent', role: 'agent', permissions: ['customers', 'orders'] });
    assert.deepEqual(member.permissions, ['customers', 'orders']);
    const agent = await t.login({ email: 'agent@test.pk', password: 'team-member-pass-1' });
    const me = await agent('GET', '/api/auth/me');
    assert.deepEqual(me.data.admin.permissions, ['customers', 'orders']);

    await configurePayment(owner);
    const order = await placeOrder(t, {});
    await payAdvance(t, order, {});
    assert.equal((await agent('GET', '/api/orders')).status, 200);
    assert.equal((await agent('GET', '/api/conversations')).status, 200);
    assert.equal((await agent('GET', '/api/products')).status, 200, 'everyone can look up stock');
    const verify = await agent('POST', `/api/orders/${order.id}/payment/verify`, { transaction_ref: '0451234567', amount: 520 });
    assert.equal(verify.status, 403);
    assert.match(verify.data.error, /approve payments/);
    assert.equal((await agent('GET', '/api/orders/payment-queue')).status, 403);
    assert.equal((await agent('PATCH', '/api/settings', { payment_account_number: '03111111111', confirm_password: 'team-member-pass-1' })).status, 403);
    assert.equal((await agent('PATCH', '/api/settings', { voice_enabled: true })).status, 403);
    assert.equal((await agent('PATCH', '/api/settings', { ai_temperature: 0.2 })).status, 403);
    assert.equal((await agent('PATCH', '/api/products/1', { price: 100 })).status, 403);
    assert.equal((await agent('PATCH', '/api/products/1', { name: 'Renamed' })).status, 403);
    assert.equal((await agent('POST', '/api/inventory/bulk', { action: 'update', ids: [1], patch: { quantity: 9 } })).status, 403);
    assert.equal((await agent('GET', '/api/analytics')).status, 403);
    assert.equal((await agent('GET', '/api/team')).status, 403);
    assert.equal((await agent('POST', '/api/voice/test', { language: 'en' })).status, 403);
    assert.equal((await agent('POST', '/api/settings/payment-preview', { amount: 520 })).status, 403);
    const cancel = await agent('POST', `/api/orders/${order.id}/status`, { status: 'cancelled' });
    assert.equal(cancel.status, 403, 'a paid order is a refund decision');
    assert.match(cancel.data.error, /refund decision/);
    const ownerCancel = await owner('POST', `/api/orders/${order.id}/status`, { status: 'cancelled' });
    assert.equal(ownerCancel.status, 400, 'reason required');
    assert.equal((await owner('POST', `/api/orders/${order.id}/status`, { status: 'cancelled', note: 'Customer asked; refund 520 by Easypaisa', notify_customer: false })).status, 200);
    const { rows: [p] } = await t.pool.query('select price, name from products where id = 1');
    assert.deepEqual([Number(p.price), p.name], [4000, 'Shoe']);
  });

  test('payment approvers verify payments; dispatch staff move confirmed orders; pricing is separate from inventory', async () => {
    const owner = await t.login();
    await addMember(owner, { email: 'cashier@test.pk', name: 'Cashier', role: 'admin', permissions: ['approve_payments'] });
    await addMember(owner, { email: 'stock@test.pk', name: 'Stock Keeper', role: 'admin', permissions: ['inventory'] });
    const cashier = await t.login({ email: 'cashier@test.pk', password: 'team-member-pass-1' });
    const stock = await t.login({ email: 'stock@test.pk', password: 'team-member-pass-1' });
    await configurePayment(owner);
    const order = await placeOrder(t, {});
    await payAdvance(t, order, {});
    const v = await cashier('POST', `/api/orders/${order.id}/payment/verify`, { transaction_ref: '0451234567', amount: 520 });
    assert.equal(v.status, 200);
    assert.equal(v.data.order.payment.verified_by_name, 'Cashier');
    assert.equal((await cashier('POST', `/api/orders/${order.id}/status`, { status: 'cancelled' })).status, 403);

    assert.equal((await stock('PATCH', '/api/products/1', { name: 'Shoe (black)' })).status, 200);
    assert.equal((await stock('PATCH', '/api/products/1', { price: 3500 })).status, 403);
    assert.equal((await stock('POST', '/api/inventory/bulk', { action: 'update', ids: [1], patch: { price: 1 } })).status, 403);
    assert.equal((await stock('POST', '/api/inventory/bulk', { action: 'update', ids: [1], patch: { quantity: 4 } })).status, 200);
  });

  test('the owner can disable a member at once, change permissions, and cannot be edited', async () => {
    const owner = await t.login();
    const m = await addMember(owner, { email: 'temp@test.pk', name: 'Temp', role: 'agent', permissions: ['customers'] });
    const temp = await t.login({ email: 'temp@test.pk', password: 'team-member-pass-1' });
    assert.equal((await temp('GET', '/api/conversations')).status, 200);
    assert.equal((await temp('GET', '/api/orders')).status, 403);
    const up = await owner('PATCH', `/api/team/${m.id}`, { permissions: ['customers', 'dispatch'] });
    assert.deepEqual(up.data.permissions, ['customers', 'dispatch']);
    assert.equal((await temp('GET', '/api/orders')).status, 200, 'takes effect on the next request');

    await owner('PATCH', `/api/team/${m.id}`, { active: false });
    assert.equal((await temp('GET', '/api/conversations')).status, 401, 'an open session stops working');
    await assert.rejects(() => t.login({ email: 'temp@test.pk', password: 'team-member-pass-1' }), /401/);

    const list = await owner('GET', '/api/team');
    assert.deepEqual(list.data.members.map((x) => [x.email, x.role, x.active]), [['owner@test.pk', 'owner', true], ['temp@test.pk', 'agent', false]]);
    assert.ok(list.data.permissions.approve_payments);
    assert.equal((await owner('PATCH', '/api/team/1', { active: false })).status, 400, 'the owner account is protected');
    assert.equal((await owner('POST', '/api/team', { email: 'temp@test.pk', name: 'Again', role: 'agent', permissions: ['customers'], password: 'team-member-pass-1' })).status, 409);
    assert.equal((await owner('POST', '/api/team', { email: 'x@test.pk', name: 'No perms', role: 'agent', permissions: [], password: 'team-member-pass-1' })).status, 400);
    assert.equal((await owner('POST', '/api/team', { email: 'y@test.pk', name: 'Weak', role: 'agent', permissions: ['customers'], password: 'short' })).status, 400);
    assert.equal((await owner('POST', '/api/team', { email: 'z@test.pk', name: 'Boss', role: 'owner', permissions: ['customers'], password: 'team-member-pass-1' })).status, 400);
    const { rows: [row] } = await t.pool.query(`select password_hash from admin_users where email = 'temp@test.pk'`);
    assert.match(row.password_hash, /^\$2[aby]\$12\$/, 'passwords are bcrypt-hashed');
  });
});
