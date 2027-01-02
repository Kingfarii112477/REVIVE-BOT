// The upgraded shop on the real app and database: switches, counts, the check of the bag, real earlier prices.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { say, setupApp } from './helpers.js';

let t;
let api;
let clearShopCache;
before(async () => {
  t = await setupApp();
  ({ clearShopCache } = await import('../src/services/shop.js'));
});
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  api = await t.login();
  clearShopCache();
});

const pub = async (method, path, body, headers = {}) => {
  const r = await fetch(`${t.base}/api/shop${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: r.status, headers: r.headers, data: await r.json().catch(() => null) };
};
const catalog = async () => { clearShopCache(); return (await pub('GET', '/catalog')).data; };
const add = async (p) => {
  const r = await api('POST', '/api/products', { name: `Shoe ${p.sku}`, sizes: ['42'], price: 5000, quantity: 1, ...p });
  assert.ok(r.status < 300, JSON.stringify(r.data));
  const id = (await t.pool.query('select id from products where sku = $1', [p.sku])).rows[0].id;
  await t.pool.query('insert into product_images (product_id, url) values ($1, $2)', [id, `https://cdn.example.com/${p.sku}.jpg`]);
  return id;
};
const daily = async () => Object.fromEntries((await t.pool.query('select event, sku, n from shop_daily')).rows.map((r) => [`${r.event}${r.sku ? `:${r.sku}` : ''}`, r.n]));

describe('feature switches', () => {
  test('standard: everything free is on, the club waits for the owner', async () => {
    const { features } = await catalog();
    assert.equal(features.battle, true);
    assert.equal(features.stylist, true);
    assert.equal(features.club, null);
    assert.doesNotMatch(JSON.stringify(features), /daily|valid/, 'inner settings stay inside');
  });
  test('the owner switches a part off and the shop is told; another visitor cannot', async () => {
    const now = (await api('GET', '/api/shop-manage/features')).data;
    const r = await api('PUT', '/api/shop-manage/features', { ...now, battle: false, club: true });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const { features } = await catalog();
    assert.equal(features.battle, false);
    assert.equal(features.club.levels.length, 4);
    assert.equal((await fetch(`${t.base}/api/shop-manage/features`)).status, 401);
    assert.equal((await api('PUT', '/api/shop-manage/features', { ...now, points_per_1000: -5 })).status, 400);
  });
});

describe('counting what customers look at', () => {
  test('counts per day, never per person, and only for pairs that exist', async () => {
    await add({ sku: 'A-1' });
    await catalog();
    const r = await pub('POST', '/events', { events: [{ e: 'visit' }, { e: 'product', sku: 'A-1', n: 2 }, { e: 'product', sku: 'NOT-HERE' }, { e: 'made_up', sku: 'A-1' }] });
    assert.equal(r.status, 200);
    await pub('POST', '/events', { events: [{ e: 'product', sku: 'A-1' }, { e: 'bag', sku: 'A-1' }] });
    assert.deepEqual(await daily(), { visit: 1, 'product:A-1': 3, 'bag:A-1': 1 });
  });
  test('one visitor cannot push a number up in one go', async () => {
    await add({ sku: 'A-1' });
    await catalog();
    await pub('POST', '/events', { events: Array.from({ length: 40 }, () => ({ e: 'product', sku: 'A-1', n: 999 })) });
    assert.equal((await daily())['product:A-1'], 5);
  });
  test('robots are not customers', async () => {
    await pub('POST', '/events', { events: [{ e: 'visit' }] }, { 'user-agent': 'Googlebot/2.1' });
    assert.deepEqual(await daily(), {});
  });
  test('search words without phone numbers, and whether something was found', async () => {
    await pub('POST', '/events', { events: [], searches: [{ term: ' Nike  44 ', found: 0 }, { term: '03001234567', found: 0 }] });
    assert.deepEqual((await t.pool.query('select term, n, empty from shop_searches')).rows, [{ term: 'nike 44', n: 1, empty: 1 }]);
  });
  test('"popular" stays empty until there are enough real views', async () => {
    for (const sku of ['A-1', 'A-2', 'A-3', 'A-4', 'A-5']) await add({ sku });
    await catalog();
    await pub('POST', '/events', { events: [{ e: 'product', sku: 'A-1' }] });
    assert.deepEqual((await catalog()).popular, []);
    await t.pool.query(`insert into shop_daily (day, event, sku, n) select current_date - 2, 'product', 'A-' || g, g * 10 from generate_series(2, 5) g`);
    const { popular } = await catalog();
    assert.deepEqual(popular.slice(0, 2), ['A-5', 'A-4']);
  });
});

describe('the bag is checked before WhatsApp opens', () => {
  const check = (items) => pub('POST', '/order-check', { items }).then((r) => r.data);
  test('right sizes and prices: the total comes from the server', async () => {
    await add({ sku: 'A-1', price: 5000 });
    await add({ sku: 'A-2', price: 7000, sizes: ['43', '44'], quantity: 3 });
    const r = await check([{ sku: 'A-1', size: '42', price: 5000 }, { sku: 'A-2', size: '44', price: 7000, qty: 2 }]);
    assert.equal(r.ok, true);
    assert.deepEqual(r.totals, { pairs: 3, shoes: 19000, delivery: 3 * r.per_pair });
  });
  test('sold, other price, size not there, more than there are', async () => {
    await add({ sku: 'SOLD', quantity: 0 });
    await add({ sku: 'DEAR', price: 6000 });
    await add({ sku: 'SIZE' });
    await add({ sku: 'ONE' });
    await add({ sku: 'BULK', is_retail: false, is_wholesale: true });
    const r = await check([{ sku: 'SOLD', price: 5000 }, { sku: 'DEAR', size: '42', price: 1 }, { sku: 'SIZE', size: '39', price: 5000 },
      { sku: 'ONE', size: '42', price: 5000, qty: 2 }, { sku: 'BULK', price: 5000 }, { sku: 'NEVER', price: 1 }]);
    assert.equal(r.ok, false);
    assert.deepEqual(r.items.map((i) => [i.sku, i.state]), [['SOLD', 'sold'], ['DEAR', 'price'], ['SIZE', 'size'], ['ONE', 'less'], ['BULK', 'sold'], ['NEVER', 'sold']]);
    assert.equal(r.items[1].price, 6000);
  });
  test('the same pair twice counts together; empty and huge bags are refused', async () => {
    await add({ sku: 'ONE' });
    assert.equal((await check([{ sku: 'ONE', size: '42', price: 5000 }, { sku: 'ONE', size: '42', price: 5000 }])).ok, false);
    assert.equal((await pub('POST', '/order-check', { items: [] })).status, 400);
    assert.equal((await pub('POST', '/order-check', { items: Array.from({ length: 31 }, () => ({ sku: 'ONE' })) })).status, 400);
  });
  test('it reserves nothing and makes no order', async () => {
    await add({ sku: 'ONE' });
    await check([{ sku: 'ONE', size: '42', price: 5000 }]);
    assert.equal((await t.pool.query('select count(*)::int as n from orders')).rows[0].n, 0);
    assert.equal((await t.pool.query(`select quantity from products where sku = 'ONE'`)).rows[0].quantity, 1);
  });
});

describe('earlier prices are real or not shown', () => {
  const was = async (sku) => (await catalog()).products.find((p) => p.sku === sku).was;
  test('a pair that cost more for at least a week shows the earlier price', async () => {
    const id = await add({ sku: 'A-1', price: 9000 });
    await t.pool.query(`update products set created_at = now() - interval '20 days' where id = $1`, [id]);
    await t.pool.query('update products set price = 7500 where id = $1', [id]);
    assert.equal(await was('A-1'), 9000);
  });
  test('raised for a moment and lowered again: no discount is shown', async () => {
    const id = await add({ sku: 'A-1', price: 7500 });
    await t.pool.query(`update products set created_at = now() - interval '20 days' where id = $1`, [id]);
    await t.pool.query('update products set price = 12000 where id = $1', [id]);
    await t.pool.query('update products set price = 7500 where id = $1', [id]);
    assert.equal(await was('A-1'), null);
  });
  test('an old reduction is not news any more, and a higher price is no offer', async () => {
    const id = await add({ sku: 'A-1', price: 9000 });
    await t.pool.query(`update products set created_at = now() - interval '90 days' where id = $1`, [id]);
    await t.pool.query('update products set price = 7500 where id = $1', [id]);
    await t.pool.query(`update product_price_changes set changed_at = now() - interval '40 days'`);
    assert.equal(await was('A-1'), null);
  });
});

test('a pair of which there are several says so, without the number', async () => {
  await add({ sku: 'MANY', quantity: 7 });
  await add({ sku: 'ONE' });
  const d = await catalog();
  assert.deepEqual(Object.fromEntries(d.products.map((p) => [p.sku, p.several])), { MANY: true, ONE: false });
  assert.doesNotMatch(JSON.stringify(d.products), /quantity|:7[,}]/);
});

describe('numbers for the dashboard', () => {
  test('counts come from the phones, orders and money only from the order records', async () => {
    const api = await t.login();
    await t.pool.query(`insert into products (sku, name, price, quantity) values ('I-1', 'Insight Shoe', 5000, 1)`);
    const day = `(now() + interval '5 hours')::date`;
    await t.pool.query(`insert into shop_daily (day, event, sku, n) values (${day}, 'visit', '', 40), (${day}, 'product', 'I-1', 12), (${day}, 'bag', 'I-1', 3), (${day} - 30, 'visit', '', 20)`);
    await t.pool.query(`insert into shop_searches (day, term, n, empty) values (${day}, 'jordan', 4, 4)`);
    t.mocks.gemini.script.push(say('Ji'), say('Ji'));
    // Two chats with an order: one came from the shop, one did not.
    await t.sendWebhook(t.text('923001112233', 'Assalam o Alaikum! Mujhe yeh pair order karna hai:\nI-1 - Insight Shoe'));
    await t.sendWebhook(t.text('923004445566', 'price?'));
    await t.pool.query(`update messages set created_at = now() - interval '1 hour'`);
    await t.pool.query(`insert into orders (account_id, customer_id, conversation_id, status, payment_method, subtotal, total, confirmed_at, delivered_at)
      select 1, customer_id, id, 'delivered', 'cod', 5000, 5000, now(), now() from conversations`);
    const { data } = await api('GET', '/api/shop-manage/insights?days=30');
    assert.equal(data.now.visit, 40);
    assert.equal(data.before.visit, 20);
    assert.equal(data.daily.length, 30);
    assert.equal(data.daily.at(-1).visits, 40);
    assert.deepEqual([data.pairs[0].sku, data.pairs[0].views, data.pairs[0].bag], ['I-1', 12, 3]);
    assert.deepEqual(data.searches[0], { term: 'jordan', n: 4, empty: 4 });
    assert.deepEqual(data.orders, { made: 1, confirmed: 1, delivered: 1, lost: 0, revenue: 5000 });
  });
  test('a team member without the permission for numbers sees no money', async () => {
    const api = await t.login();
    await api('POST', '/api/team', { email: 'shop2@example.com', password: 'longpassword1', name: 'Shop Staff', role: 'support', permissions: ['shop'] });
    const staff = await t.login({ email: 'shop2@example.com', password: 'longpassword1' });
    assert.equal((await staff('GET', '/api/shop-manage/insights')).data.orders.revenue, null);
  });
});

describe('news for the app: saved pairs and searches', () => {
  const ask = async (body) => { clearShopCache(); return pub('POST', '/news', body); };
  const nike = { name: 'Nike, EUR 42', params: { brand: 'Nike', size: '42' }, seen: ['N-1'] };
  test('a saved pair that got cheaper, with the two real prices', async () => {
    await add({ sku: 'N-1', name: 'Pegasus 40', price: 9000 });
    const { data } = await ask({ wish: { 'N-1': 9900 }, searches: [] });
    assert.equal(data.title, 'Pegasus 40 is cheaper now');
    assert.equal(data.text, 'PKR 9,000 instead of PKR 9,900');
    assert.equal((await ask({ wish: { 'N-1': 9000 } })).data.title, null, 'the same price is no news');
    assert.equal((await ask({ wish: { 'N-1': 8000 } })).data.title, null, 'a higher price is no news');
  });
  test('a new pair for a saved search, not the ones already seen', async () => {
    await add({ sku: 'N-1', brand: 'Nike', model: 'Pegasus', sizes: ['42'] });
    assert.equal((await ask({ searches: [nike] })).data.title, null);
    await add({ sku: 'N-2', brand: 'Nike', model: 'Vomero', sizes: ['42'] });
    await add({ sku: 'N-3', brand: 'Nike', model: 'Winflo', sizes: ['44'] });
    const { data } = await ask({ searches: [nike] });
    assert.equal(data.title, 'New pair for you');
    assert.equal(data.text, 'Nike Vomero fits your search "Nike, EUR 42"');
  });
  test('the same news has the same key, so the phone tells it once', async () => {
    await add({ sku: 'N-1', price: 9000 });
    const first = (await ask({ wish: { 'N-1': 9900 } })).data.key;
    assert.ok(first);
    assert.equal((await ask({ wish: { 'N-1': 9900 } })).data.key, first);
    await t.pool.query(`update products set price = 8500 where sku = 'N-1'`);
    assert.notEqual((await ask({ wish: { 'N-1': 9900 } })).data.key, first);
  });
  test('switched off or a strange request: nothing', async () => {
    assert.equal((await ask({ searches: [{ name: 'x', params: { brand: { $ne: 1 } }, seen: [] }] })).status, 400);
    assert.equal((await ask({ wish: 'all' })).status, 400);
    await api('PUT', '/api/shop-manage/features', { alerts: false });
    assert.equal((await ask({ wish: {} })).status, 404);
  });
});
