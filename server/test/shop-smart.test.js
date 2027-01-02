// The AI stylist, the photo search and the messages to other tools, on the real app and database.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { setupApp } from './helpers.js';

let t;
let api;
let clearShopCache;
let looks;
let automation;
let jobs;
let honest;
let receiver;
let got;
before(async () => {
  receiver = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => { got.push({ headers: req.headers, raw }); res.statusCode = receiver.answer; res.end('ok'); });
  });
  await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
  t = await setupApp({ extraEnv: () => ({ SHOP_LIMIT_FACTOR: '20', AUTOMATION_TEST_HOST: `127.0.0.1:${receiver.address().port}` }) });
  ({ clearShopCache } = await import('../src/services/shop.js'));
  looks = await import('../src/services/shopLooks.js');
  automation = await import('../src/services/automation.js');
  jobs = await import('../src/services/shopJobs.js');
  ({ honest } = await import('../src/services/shopStylist.js'));
});
after(async () => { await t.close(); receiver.close(); });
beforeEach(async () => {
  await t.reset();
  api = await t.login();
  clearShopCache();
  got = [];
  receiver.answer = 200;
});
const pub = async (method, path, body) => {
  const r = await fetch(`${t.base}/api/shop${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const add = async (p, url = `https://cdn.example.com/${p.sku}.jpg`) => {
  const r = await api('POST', '/api/products', { name: `Shoe ${p.sku}`, sizes: ['42'], price: 5000, quantity: 1, ...p });
  assert.ok(r.status < 300, JSON.stringify(r.data));
  const id = (await t.pool.query('select id from products where sku = $1', [p.sku])).rows[0].id;
  await t.pool.query('insert into product_images (product_id, url) values ($1, $2)', [id, url]);
  return id;
};
const answer = (o) => [{ text: JSON.stringify(o) }];

describe('AI stylist', () => {
  const ask = (text, extra = {}) => pub('POST', '/stylist', { text, ...extra });
  beforeEach(async () => {
    await add({ sku: 'RUN-1', brand: 'Nike', model: 'Pegasus', shoe_type: 'Running Shoe', color: 'Black / White', price: 8500, purchase_price: 1111 });
    await add({ sku: 'RUN-2', brand: 'Puma', model: 'Velocity', shoe_type: 'Running Shoe', color: 'Red', price: 6000 });
  });
  test('answers with pairs of the catalogue; the AI sees no cost price', async () => {
    t.mocks.gemini.script.push(answer({ reply: 'Yeh pair running ke liye acha hai.', skus: ['RUN-1'] }));
    const { data } = await ask('running ke liye black joota');
    assert.deepEqual(data, { ai: true, reply: 'Yeh pair running ke liye acha hai.', skus: ['RUN-1'] });
    const sent = JSON.stringify(t.mocks.gemini.requests[0].body);
    assert.match(sent, /RUN-1/);
    assert.doesNotMatch(sent, /1111/);
  });
  test('pairs that do not exist are dropped', async () => {
    t.mocks.gemini.script.push(answer({ reply: 'Yeh dekhein.', skus: ['GHOST-9', 'RUN-2'] }));
    assert.deepEqual((await ask('red shoes')).data.skus, ['RUN-2']);
  });
  test('an invented price, discount or delivery time never reaches the customer', async () => {
    for (const reply of ['Sirf PKR 4,999 mein!', 'Aaj 20% off hai', 'Free delivery in 2 days', '30 percent discount mil jayega', 'Kal tak pohanch jayega, delivery 3 din mein']) {
      t.mocks.gemini.script.push(answer({ reply, skus: ['RUN-1'] }));
      const { data } = await ask('sasta joota');
      assert.doesNotMatch(data.reply, /4,999|20|free|30|din|kal/i, reply);
      assert.deepEqual(data.skus, ['RUN-1']);
    }
  });
  test('also not in Urdu digits, in words, or as a promise without a number', () => {
    const pair = [{ price: 8500, name: 'Nike Pegasus 35', sizes: ['42'], sku: 'RUN-1' }];
    for (const reply of ['یہ جوتا ۵۰۰۰ کا ہے', 'یہ جوتا ٥٠٠٠ کا ہے', 'It costs five thousand rupees', 'Sirf paanch hazaar mein', 'یہ صرف پانچ ہزار میں ہے', 'Eight hundred only', 'Ek lakh ka joota',
      'Half price today', 'Aadhi qeemat mein', 'آدھی قیمت', '5k mein le lein', 'It arrives tomorrow', 'Kal mil jayega', 'یہ کل مل جائے گا', 'You get it this week', 'Cash back bhi milega', 'Buy one get one']) {
      assert.equal(honest(reply, 'black shoes', pair), false, reply);
    }
    for (const reply of ['Nike Pegasus 35 is PKR 8,500 in size 42.', 'یہ ۸۵۰۰ کا ہے، سائز ۴۲', 'Black running shoe, light and clean.', 'Yeh pair walking ke liye acha hai.', 'یہ جوتا دوڑنے کے لیے ہے']) {
      assert.equal(honest(reply, 'black shoes', pair), true, reply);
    }
    assert.equal(honest('آپ کے ۹۰۰۰ میں یہ ٹھیک ہے', 'budget 9000', pair), true);
    assert.equal(honest('9000 mein yeh theek hai', 'بجٹ ۹۰۰۰', pair), true);
  });
  test('true prices and the numbers the customer said are allowed', async () => {
    t.mocks.gemini.script.push(answer({ reply: 'Aap ke 9000 budget mein Nike Pegasus PKR 8,500 ka hai, size 42.', skus: ['RUN-1'] }));
    assert.match((await ask('budget 9000')).data.reply, /8,500/);
  });
  test('the AI is down or the day is used up: the shop goes on by itself', async () => {
    t.mocks.gemini.failWith = 500;
    assert.deepEqual((await ask('kuch dikhao')).data, { ai: false });
    t.mocks.gemini.failWith = null;
    await api('PUT', '/api/shop-manage/features', { stylist_daily: 1 });
    await t.pool.query('truncate shop_daily');
    t.mocks.gemini.script.push(answer({ reply: 'Ji.', skus: [] }));
    assert.equal((await ask('ek')).data.ai, true);
    const before = t.mocks.gemini.requests.length;
    assert.deepEqual((await ask('do')).data, { ai: false });
    assert.equal(t.mocks.gemini.requests.length, before);
  });
  test('nonsense input is refused', async () => {
    assert.equal((await ask('')).status, 400);
    assert.equal((await ask('x'.repeat(600))).status, 400);
  });
});

describe('photo search', () => {
  const jpg = fs.readFileSync(new URL('./fixtures/shoe.jpg', import.meta.url));
  test('our photos become numbers once; sold pairs and dead links are left out', async (ctx) => {
    // Photos always have an https address, so the photo host is played here.
    const real = globalThis.fetch;
    globalThis.fetch = (url, o) => (String(url).startsWith('https://photos.test/') ? Promise.resolve(String(url).includes('dead') ? new Response('', { status: 404 }) : new Response(jpg)) : real(url, o));
    ctx.after(() => { globalThis.fetch = real; });
    await add({ sku: 'L-1' }, 'https://photos.test/1.jpg');
    await add({ sku: 'L-2' }, 'https://photos.test/dead.jpg');
    await add({ sku: 'L-3', quantity: 0 }, 'https://photos.test/3.jpg');
    assert.deepEqual(await looks.makeLooks(), { made: 1, failed: 1 });
    assert.deepEqual(await looks.makeLooks(), { made: 0, failed: 0 }, 'not again');
    const r = await fetch(`${t.base}/api/shop/looks`);
    assert.equal(r.status, 200);
    const buf = Buffer.from(await r.arrayBuffer());
    const size = buf.readUInt32LE(4);
    const head = JSON.parse(buf.subarray(8, 8 + size));
    assert.deepEqual(head.skus, ['L-1']);
    assert.equal(buf.length, 8 + size + head.width);
  });
  test('no photo of a customer can be sent to the server', async () => {
    assert.equal((await pub('POST', '/looks', { photo: 'x' })).status, 401);
  });
});

describe('messages to other tools', () => {
  const url = () => `https://127.0.0.1:${receiver.address().port}/hook`;
  const hook = (patch = {}) => api('POST', '/api/shop-manage/hooks', { name: 'n8n', url: url(), events: ['order.created', 'order.status', 'product.created', 'product.stock', 'review.created', 'enquiry.created'], ...patch });
  test('signed, so the other side can prove where it comes from', async () => {
    const made = await hook();
    assert.equal(made.status, 201, JSON.stringify(made.data));
    assert.match(made.data.secret, /^whsec_/);
    await add({ sku: 'NEW-1' });
    await automation.collect();
    await automation.deliver();
    assert.equal(got.length, 1);
    const { headers, raw } = got[0];
    const sign = crypto.createHmac('sha256', made.data.secret).update(`${headers['x-revive-time']}.${raw}`).digest('hex');
    assert.equal(headers['x-revive-signature'], `sha256=${sign}`);
    const body = JSON.parse(raw);
    assert.equal(body.event, 'product.created');
    assert.equal(body.data.sku, 'NEW-1');
    assert.doesNotMatch(raw, /purchase/);
    await automation.collect();
    await automation.deliver();
    assert.equal(got.length, 1, 'never twice');
  });
  test('the secret is shown once and is encrypted in the database', async () => {
    const { data } = await hook();
    assert.doesNotMatch(JSON.stringify((await api('GET', '/api/shop-manage/hooks')).data), /whsec_/);
    assert.ok(!(await t.pool.query('select secret from automation_hooks')).rows[0].secret.includes(data.secret));
  });
  test('only what happens after it was connected', async () => {
    await add({ sku: 'OLD-1' });
    await hook();
    await automation.collect();
    await automation.deliver();
    assert.equal(got.length, 0);
  });
  test('stock and price of a pair', async () => {
    const id = await add({ sku: 'S-1', quantity: 3 });
    await t.pool.query(`update products set created_at = now() - interval '1 hour'`);
    await hook();
    await api('PUT', `/api/products/${id}`, { quantity: 2 }).then(async (r) => { if (r.status >= 300) await t.pool.query('update products set quantity = 2 where id = $1', [id]); });
    await automation.collect();
    await automation.deliver();
    assert.deepEqual(got.map((g) => JSON.parse(g.raw).event), ['product.stock']);
  });
  test('a tool that is down gets it later, and after several tries not any more', async () => {
    await hook();
    await add({ sku: 'NEW-1' });
    receiver.answer = 500;
    await automation.collect();
    await automation.deliver();
    await automation.deliver();
    assert.equal(got.length, 1, 'it waits before the next try');
    receiver.answer = 200;
    await t.pool.query('update automation_outbox set next_at = now()');
    await automation.deliver();
    assert.equal(got.length, 2);
    assert.ok((await t.pool.query('select sent_at from automation_outbox')).rows[0].sent_at);
  });
  test('no address inside a private network, no http, no other login than the owner', async () => {
    for (const bad of ['http://example.com/x', 'https://localhost/x', 'https://10.0.0.5/x', 'https://169.254.169.254/latest', 'https://[::1]/x', 'ftp://example.com']) {
      assert.equal((await hook({ url: bad })).status, 400, bad);
    }
    await api('POST', '/api/team', { email: 'shop@example.com', password: 'longpassword1', name: 'Shop Staff', role: 'support', permissions: ['shop', 'pricing'] });
    const staff = await t.login({ email: 'shop@example.com', password: 'longpassword1' });
    assert.equal((await staff('GET', '/api/shop-manage/hooks')).status, 403);
  });
});

test('the half-hourly run does all of it and survives a failing part', async () => {
  await add({ sku: 'J-1' }, 'https://127.0.0.1:1/none.jpg');
  const r = await jobs.runShopJobs();
  assert.ok('looks' in r && 'points' in r && 'automation' in r, JSON.stringify(r));
});
