// The public catalogue endpoint of the shop app, on the real app and database.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { connectAll, mockFive, NUMBERS } from './accounts.js';
import { setupApp } from './helpers.js';

let t;
let api;
let clearShopCache;
before(async () => {
  t = await setupApp({ extraEnv: (m) => ({ CLOUDINARY_CLOUD_NAME: 'testcloud', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's3cret-cld', CLOUDINARY_API_BASE: `${m.graphUrl}/cld`, CLOUDINARY_FOLDER: 'revive-pk/products' }) });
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

describe('shop home page in the dashboard', () => {
  const shop = async () => { clearShopCache(); return (await fetch(`${t.base}/api/shop/catalog`)).json(); };
  const load = async () => (await api('GET', '/api/shop-admin/home')).data;
  const save = (home, version) => api('PUT', '/api/shop-admin/home', { home, version });
  const cld = 'https://res.cloudinary.com/testcloud/image/upload/v1/revive-pk/products/shop/a.jpg';
  const products = (extra) => ({ id: 's-1', type: 'products', title: 'Under 5,000', source: 'filter', max: 5000, limit: 8, ...extra });

  test('the standard page until something is saved; then hero, order and new sections reach the shop, hidden ones do not', async () => {
    const before = await load();
    assert.equal(before.version, 0);
    assert.deepEqual((await shop()).home.sections.map((s) => s.id), ['trust', 'sizes', 'brands', 'arrivals', 'wholesale']);
    const home = structuredClone(before.home);
    home.hero = { ...home.hero, title: 'Eid Sale', media: { type: 'image', url: cld, width: 1200, height: 900 } };
    home.sections[0].hidden = true;
    home.sections.splice(1, 0, products(), { id: 's-2', type: 'banner', title: 'Sale', button: 'See', link: '#/shop?max=5000' });
    const r = await save(home, 0);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.version, 1);
    const d = await shop();
    assert.equal(d.home.hero.title, 'Eid Sale');
    assert.equal(d.home.hero.media.url, cld);
    assert.deepEqual(d.home.sections.map((s) => s.id), ['s-1', 's-2', 'sizes', 'brands', 'arrivals', 'wholesale']);
    assert.doesNotMatch(JSON.stringify(d), /owner@test|updated_by/, 'who saved it stays private');
  });
  test('a change by someone else is never overwritten', async () => {
    const { home } = await load();
    assert.equal((await save(home, 0)).status, 200);
    assert.equal((await save(home, 0)).status, 409);
    assert.equal((await save(home, 1)).status, 200);
    assert.equal((await save(home, 1)).status, 409);
  });
  test('refuses foreign media, unsafe links, unknown sections and lost built-in sections', async () => {
    const { home } = await load();
    const bad = async (change) => {
      const h = structuredClone(home);
      change(h);
      assert.equal((await save(h, 0)).status, 400, String(change));
    };
    await bad((h) => { h.hero.media = { type: 'image', url: 'https://evil.example/a.jpg' }; });
    await bad((h) => { h.hero.media = { type: 'image', url: `${cld}" onerror="x` }; });
    await bad((h) => { h.hero.link = 'javascript:alert(1)'; });
    await bad((h) => { h.hero.link = 'http://plain.example'; });
    await bad((h) => { h.hero.title = ' '; });
    await bad((h) => { h.sections.push({ id: 'x', type: 'script' }); });
    await bad((h) => { h.sections.push(products({ id: 'sizes' })); });
    await bad((h) => { h.sections.push({ id: 'x', type: 'sizes', title: 'Twice' }); });
    await bad((h) => { h.sections.pop(); });
    assert.equal((await load()).version, 0, 'nothing was saved');
  });
  test('photo upload, and a video that is signed for the shop folder only', async () => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('jpeg')], { type: 'image/jpeg' }), 'hero.jpg');
    const img = await api('POST', '/api/shop-admin/images', form);
    assert.equal(img.status, 201, JSON.stringify(img.data));
    assert.equal(img.data.type, 'image');
    assert.match(t.mocks.graph.cloudinary.at(-1).raw, /revive-pk\/products\/shop/);
    const text = new FormData();
    text.append('file', new Blob(['<svg/>'], { type: 'image/svg+xml' }), 'x.svg');
    assert.equal((await api('POST', '/api/shop-admin/images', text)).status, 400);

    const sig = await api('POST', '/api/shop-admin/videos/hero/sign');
    assert.equal(sig.data.params.folder, 'revive-pk/products/shop');
    assert.match(sig.data.params.eager, /ac_none/, 'the hero video has no sound');
    assert.doesNotMatch(JSON.stringify(sig.data), /s3cret-cld/);
    const v = await api('POST', '/api/shop-admin/videos/hero', { public_id: 'revive-pk/products/shop/v1', format: 'mp4', width: 720, height: 1280 });
    assert.equal(v.data.url, `https://res.cloudinary.com/testcloud/video/upload/${sig.data.params.eager.replace('/mp4', '')}/revive-pk/products/shop/v1.mp4`, 'the prepared copy is the one that plays');
    assert.equal((await api('POST', '/api/shop-admin/videos/hero', { public_id: 'someone/else' })).status, 400);
    assert.equal((await api('POST', '/api/shop-admin/videos/other/sign')).status, 400);
    const { home } = await load();
    home.hero.media = v.data;
    assert.equal((await save(home, 0)).status, 200, 'an uploaded video can be saved');
  });
  test('needs a login with the "shop" permission', async () => {
    assert.equal((await fetch(`${t.base}/api/shop-admin/home`)).status, 401);
    const add = (email, permissions) => api('POST', '/api/team', { name: 'Member', email, role: 'inventory', permissions, password: 'long-enough-password' });
    assert.equal((await add('stock@test.pk', ['inventory'])).status, 201);
    assert.equal((await add('shop@test.pk', ['shop'])).status, 201);
    const stock = await t.login({ email: 'stock@test.pk', password: 'long-enough-password' });
    const keeper = await t.login({ email: 'shop@test.pk', password: 'long-enough-password' });
    assert.equal((await stock('GET', '/api/shop-admin/home')).status, 403);
    const { data } = await keeper('GET', '/api/shop-admin/home');
    assert.equal((await keeper('PUT', '/api/shop-admin/home', { home: data.home, version: 0 })).status, 200);
    assert.equal((await keeper('GET', '/api/team')).status, 403, 'and nothing more');
  });
});
