// The public catalogue endpoint of the shop app, on the real app and database.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { connectAll, mockFive, NUMBERS } from './accounts.js';
import { setupApp } from './helpers.js';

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

const add = async (p, photo = true) => {
  const r = await api('POST', '/api/products', { name: `Shoe ${p.sku}`, sizes: ['42'], price: 5000, quantity: 1, purchase_price: 1234, wholesale_price: 2345, ...p });
  assert.ok(r.status < 300, JSON.stringify(r.data));
  const id = (await t.pool.query('select id from products where sku = $1', [p.sku])).rows[0].id;
  if (photo) await t.pool.query('insert into product_images (product_id, url) values ($1, $2)', [id, `https://cdn.example.com/${p.sku}.jpg`]);
};

describe('GET /api/shop/catalog', () => {
  test('lists only pairs a retail customer can buy, without login', async () => {
    await add({ sku: 'SHOW-1' });
    await add({ sku: 'SOLD-1', quantity: 0 });
    await add({ sku: 'WHOLE-1', is_retail: false, is_wholesale: true });
    await add({ sku: 'HIDDEN-1', active: false });
    await add({ sku: 'NOPHOTO-1' }, false);
    const r = await fetch(`${t.base}/api/shop/catalog`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('netlify-cdn-cache-control'), /max-age=60/);
    const d = await r.json();
    assert.deepEqual(d.products.map((p) => p.sku), ['SHOW-1']);
    assert.equal(d.products[0].price, 5000);
  });
  test('never shows cost price, wholesale price, stock count or the payment account', async () => {
    await add({ sku: 'SHOW-2', is_wholesale: true, quantity: 7 });
    const body = await (await fetch(`${t.base}/api/shop/catalog`)).text();
    assert.doesNotMatch(body, /purchase|1234|2345|"quantity"|account/i);
  });
  test('orders go to the connected number that customers are writing to, not simply to account 1', async () => {
    mockFive(t);
    await connectAll(api);
    const number = async () => {
      clearShopCache();
      return (await (await fetch(`${t.base}/api/shop/catalog`)).json()).terms.whatsapp;
    };
    const write = (slot, who) => t.sendWebhook(t.inbound(who, { type: 'text', text: { body: 'salam' } }, { phoneId: NUMBERS[slot].phoneId }));
    await write(1, '923005550001');
    await t.pool.query(`update customers set last_inbound_at = now() - interval '4 days'`);
    await write(2, '923005550002');
    assert.equal(await number(), NUMBERS[2].display.replace(/\D/g, ''));
    // The owner's own choice wins.
    assert.equal((await api('PATCH', '/api/settings', { public_whatsapp_number: '923009998887' })).status, 200);
    assert.equal(await number(), '923009998887');
  });
  test('the rest of the API still needs a login', async () => {
    assert.equal((await fetch(`${t.base}/api/products`)).status, 401);
    assert.equal((await fetch(`${t.base}/api/shop/catalog`, { method: 'POST' })).status, 401);
  });
});
