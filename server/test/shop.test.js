// The public catalogue endpoint of the shop app, on the real app and database.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { connectAll, mockFive, NUMBERS } from './accounts.js';
import { PHONE_ID, setupApp } from './helpers.js';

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
  test('pairs with studio photos are marked, so their cards do not cut the logo', async () => {
    await add({ sku: 'STUDIO-1' });
    await add({ sku: 'PHONE-1' });
    await t.pool.query(`update products set source = '{"platform":"studio"}' where sku = 'STUDIO-1'`);
    clearShopCache();
    const d = await (await fetch(`${t.base}/api/shop/catalog`)).json();
    assert.deepEqual(Object.fromEntries(d.products.map((p) => [p.sku, p.studio])), { 'STUDIO-1': true, 'PHONE-1': false });
  });

  test('lists only pairs a retail customer can buy, without login', async () => {
    await add({ sku: 'SHOW-1' });
    await add({ sku: 'SOLD-1', quantity: 0 });
    await add({ sku: 'WHOLE-1', is_retail: false, is_wholesale: true });
    await add({ sku: 'HIDDEN-1', active: false });
    await add({ sku: 'NOPHOTO-1' }, false);
    const r = await fetch(`${t.base}/api/shop/catalog`);
    assert.match(r.headers.get('netlify-cdn-cache-control'), /stale-while-revalidate=86400/);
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
    assert.deepEqual((await shop()).home.sections.map((s) => s.id), ['trust', 'discover', 'sizes', 'brands', 'kinds', 'videos', 'arrivals', 'popular', 'foryou', 'recent', 'reviews', 'wholesale']);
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
    assert.deepEqual(d.home.sections.map((s) => s.id), ['s-1', 's-2', 'discover', 'sizes', 'brands', 'kinds', 'videos', 'arrivals', 'popular', 'foryou', 'recent', 'reviews', 'wholesale']);
    assert.doesNotMatch(JSON.stringify(d), /owner@test|updated_by/, 'who saved it stays private');
  });
  test('a page saved before newer sections existed gets them at their place; the order of the owner stays', async () => {
    const { home } = await load();
    const old = { ...home, sections: ['wholesale', 'trust', 'sizes', 'brands', 'arrivals'].map((id) => home.sections.find((x) => x.id === id)) };
    await t.pool.query('insert into shop_home (content) values ($1)', [JSON.stringify(old)]);
    const now = await load();
    assert.deepEqual(now.home.sections.map((x) => x.id), ['wholesale', 'trust', 'discover', 'sizes', 'brands', 'kinds', 'videos', 'arrivals', 'popular', 'foryou', 'recent', 'reviews']);
    assert.equal((await save(now.home, now.version)).status, 200);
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

describe('video feed and WhatsApp channel', () => {
  const TEAM = '923001112223';
  const shop = async () => { clearShopCache(); return (await fetch(`${t.base}/api/shop/catalog`)).json(); };
  const sent = () => t.mocks.graph.sent.map((m) => m.text?.body).filter(Boolean);
  const allow = (senders = ['0300 1112223']) => api('PUT', '/api/shop-admin/feed/settings', { channel_url: 'https://whatsapp.com/channel/0029Test', senders });
  /** Cloudinary answers for a video, WhatsApp hands out the file. */
  const media = (bytes = 2000) => {
    t.mocks.graph.media = { 'vid-1': { mimeType: 'video/mp4', buffer: Buffer.alloc(bytes, 1) } };
    let n = 0;
    t.mocks.graph.handler = (req, url) => (url.pathname.endsWith('/video/upload') ? (t.mocks.graph.cloudinary.push({ url: req.url }), { json: { public_id: `revive-pk/products/shop/f${++n}`, width: 720, height: 1280, duration: 21.4 } }) : undefined);
  };
  const video = (from, extra = {}) => t.inbound(from, { type: 'video', video: { id: 'vid-1', mime_type: 'video/mp4', sha256: 'hash-1', ...extra } });
  const uploads = () => t.mocks.graph.cloudinary.filter((c) => c.url.endsWith('/video/upload')).length;

  test('a video forwarded from an allowed phone plays in the shop, linked to the pair in its caption, without the AI', async () => {
    await add({ sku: 'RVC-028' });
    assert.equal((await allow()).status, 200);
    media();
    await t.sendWebhook(video(TEAM, { caption: 'New Kayano rvc-028 size 42' }));
    const d = await shop();
    assert.equal(d.channel, 'https://whatsapp.com/channel/0029Test');
    assert.equal(d.feed.length, 1);
    assert.equal(d.feed[0].sku, 'RVC-028');
    assert.match(d.feed[0].url, /^https:\/\/res\.cloudinary\.com\/testcloud\/video\/upload\/.+\/revive-pk\/products\/shop\/f1\.mp4$/);
    assert.match(d.feed[0].poster, /\/so_0,[^/]*,f_jpg\/.+f1\.jpg$/, 'a picture, not the whole video');
    assert.equal(t.mocks.gemini.requests.length, 0);
    assert.equal(sent().length, 1);
    assert.match(sent()[0], /feed mein lag gayi[\s\S]*RVC-028/);
    assert.doesNotMatch(JSON.stringify(d), /3001112223|owner@test/, 'team phones stay private');
    await t.sendWebhook(video(TEAM));
    assert.equal(uploads(), 1, 'the same video is not stored twice');
    assert.match(sent().at(-1), /pehle se/);
  });
  test("a customer's video never reaches the feed", async () => {
    await allow();
    media();
    t.mocks.gemini.script.push([{ text: 'Ji, dekh liya.' }]);
    await t.sendWebhook(video('923009990001'));
    assert.deepEqual((await shop()).feed, []);
    assert.equal(uploads(), 0);
  });
  test('a video sent from the phone of the number itself to an allowed phone counts too; to a customer it does not', async () => {
    await allow();
    media();
    const echo = (to, hash) => ({ object: 'whatsapp_business_account', entry: [{ id: '999', changes: [{ field: 'smb_message_echoes', value: {
      metadata: { phone_number_id: PHONE_ID }, message_echoes: [{ from: '923000000000', to, id: `wamid.E${hash}`, type: 'video', video: { id: 'vid-1', sha256: hash } }] } }] }] });
    await t.sendWebhook(echo('923009990002', 'a'));
    assert.equal((await shop()).feed.length, 0);
    await t.sendWebhook(echo(TEAM, 'b'));
    assert.equal((await shop()).feed.length, 1);
    const paused = await t.pool.query(`select c.wa_id from human_handover h join customers c on c.id = h.customer_id where h.status = 'active'`);
    assert.deepEqual(paused.rows.map((r) => r.wa_id), ['923009990002'], 'only the customer chat is paused');
  });
  test('the team phone hears when a video could not be stored or read', async () => {
    await allow();
    t.mocks.graph.media = { 'vid-1': { mimeType: 'video/mp4', buffer: Buffer.alloc(10) } };
    t.mocks.graph.handler = (_req, url) => (url.pathname.endsWith('/video/upload') ? { status: 500, json: { error: { message: 'down' } } } : undefined);
    await t.sendWebhook(video(TEAM));
    assert.match(sent().at(-1), /nahi lag saki/);
    await t.sendWebhook(t.inbound(TEAM, { type: 'unsupported', errors: [{ code: 131051 }] }));
    assert.match(sent().at(-1), /gallery se/);
    const n = sent().length;
    await t.sendWebhook(t.inbound('923009990003', { type: 'unsupported', errors: [{ code: 131051 }] }));
    assert.equal(sent().length, n, 'customers get no answer to those, as before');
    assert.deepEqual((await shop()).feed, []);
  });
  test('upload, caption, pair, hide and delete in the dashboard', async () => {
    await add({ sku: 'RVC-1' });
    const sig = await api('POST', '/api/shop-admin/feed/videos/sign');
    assert.equal(sig.data.params.folder, 'revive-pk/products/shop');
    assert.equal((await api('POST', '/api/shop-admin/feed/videos', { public_id: 'someone/else' })).status, 400);
    const v = (await api('POST', '/api/shop-admin/feed/videos', { public_id: 'revive-pk/products/shop/up1', width: 720, height: 1280, duration: 12 })).data;
    const patch = (b) => api('PATCH', `/api/shop-admin/feed/videos/${v.id}`, b);
    assert.equal((await patch({ caption: 'Fresh stock', sku: 'RVC-1' })).data.sku, 'RVC-1');
    assert.equal((await patch({ sku: 'NOPE-1' })).status, 400);
    assert.equal((await shop()).feed[0].caption, 'Fresh stock');
    await t.pool.query(`update products set quantity = 0 where sku = 'RVC-1'`);
    let [f] = (await shop()).feed;
    assert.deepEqual([f.sku, f.sold], [null, true], 'a sold pair is said to be sold');
    assert.equal((await patch({ sku: null })).data.sku, null);
    [f] = (await shop()).feed;
    assert.deepEqual([f.sku, f.sold, f.caption], [null, false, 'Fresh stock']);
    await patch({ hidden: true });
    assert.deepEqual((await shop()).feed, []);
    assert.equal((await api('DELETE', `/api/shop-admin/feed/videos/${v.id}`)).status, 200);
    assert.match(t.mocks.graph.cloudinary.at(-1).url, /video\/destroy$/);
    assert.equal((await patch({ hidden: false })).status, 404);
  });
  test('videos of pairs in stock are in the feed by themselves', async () => {
    await add({ sku: 'RVC-2' });
    await t.pool.query(`insert into product_videos (product_id, url) select id, 'https://cdn.example.com/v.mp4' from products where sku = 'RVC-2'`);
    const { feed } = await shop();
    assert.deepEqual(feed.map((f) => [f.id, f.sku]), [['p-RVC-2', 'RVC-2']]);
  });
  test('only a channel link and real phone numbers can be saved, only with the "shop" permission', async () => {
    const put = (b) => api('PUT', '/api/shop-admin/feed/settings', b);
    assert.equal((await put({ channel_url: 'https://evil.example/channel/1', senders: [] })).status, 400);
    assert.equal((await put({ channel_url: '', senders: ['12'] })).status, 400);
    assert.deepEqual((await put({ channel_url: '', senders: ['03001112223', '+92 300 1112223'] })).data, { channel_url: '', senders: [TEAM] });
    assert.equal((await shop()).channel, null);
    assert.equal((await fetch(`${t.base}/api/shop-admin/feed`)).status, 401);
  });
});
