// Battles, login with WhatsApp, a customer's own orders, points, rewards and reviews, on the real app and database.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { say, setupApp } from './helpers.js';

let t;
let api;
let clearShopCache;
let club;
before(async () => {
  t = await setupApp({ extraEnv: (m) => ({ CLOUDINARY_CLOUD_NAME: 'testcloud', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's3cret-cld', CLOUDINARY_API_BASE: `${m.graphUrl}/cld`, CLOUDINARY_FOLDER: 'revive-pk/products', SHOP_LIMIT_FACTOR: '20' }) });
  ({ clearShopCache } = await import('../src/services/shop.js'));
  club = await import('../src/services/shopClub.js');
});
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  api = await t.login();
  clearShopCache();
});

/** token: the login cookie, which a real browser keeps where no script can read it. */
const pub = async (method, path, body, token, headers = { 'x-revive-shop': '1' }) => {
  const form = body instanceof FormData;
  const r = await fetch(`${t.base}/api/shop${path}`, { method, headers: { ...headers, ...(form ? {} : { 'content-type': 'application/json' }), ...(token ? { cookie: `__Host-revive_shop=${token}` } : {}) }, body: form ? body : body && JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null), cookie: r.headers.get('set-cookie') };
};
const add = async (p) => {
  const r = await api('POST', '/api/products', { name: `Shoe ${p.sku}`, sizes: ['42'], price: 5000, quantity: 1, ...p });
  assert.ok(r.status < 300, JSON.stringify(r.data));
  const id = (await t.pool.query('select id from products where sku = $1', [p.sku])).rows[0].id;
  await t.pool.query('insert into product_images (product_id, url) values ($1, $2)', [id, `https://cdn.example.com/${p.sku}.jpg`]);
  return id;
};
const features = async (patch) => { const r = await api('PUT', '/api/shop-manage/features', patch); assert.equal(r.status, 200, JSON.stringify(r.data)); };
const write = (who, body) => t.sendWebhook(t.inbound(who, { type: 'text', text: { body } }));
const codeIn = (text) => /\*(\d{6})\*/.exec(text)?.[1];
async function login(who, extra = {}) {
  const { data: start } = await pub('POST', '/login/start', {});
  await write(who, start.text);
  const code = codeIn(t.mocks.graph.sent.at(-1).text.body);
  const r = await pub('POST', '/login/finish', { request: start.request, code, ...extra });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return /^__Host-revive_shop=([\w-]{43});/.exec(r.cookie)[1];
}
const order = async (who, { sku = 'A-1', amount = 9000, status = 'delivered', days = 0, size = '42' } = {}) => {
  await t.pool.query(`insert into customers (account_id, wa_id) values (1, $1) on conflict (account_id, wa_id) do nothing`, [who]);
  const { rows: [o] } = await t.pool.query(
    `insert into orders (account_id, customer_id, status, payment_method, subtotal, total, advance_amount, cod_amount, delivered_at, confirmed_at, created_by)
     select 1, id, $2, 'cod', $3::numeric, $3::numeric + 520, 520, $3, case when $2 in ('delivered', 'returned') then now() - make_interval(days => $4) end, now(), 'admin' from customers where wa_id = $1 returning id, order_number`, [who, status, amount, days]);
  await t.pool.query(`insert into order_items (order_id, sku, product_name, size, quantity, unit_price, line_total) values ($1, $2, $3, $4, 1, $5, $5)`, [o.id, sku, `Shoe ${sku}`, size, amount]);
  return o;
};
const ALI = '923001112233';
const SARA = '923004445566';

describe('sneaker battles', () => {
  const stock = async (n = 8) => { for (let i = 1; i <= n; i++) await add({ sku: `B-${i}`, brand: i % 2 ? 'Nike' : 'Puma', price: 5000 + i * 100 }); };
  test('a new set every day from pairs in stock, each pair once, without showing votes', async () => {
    await stock();
    const { data } = await pub('GET', '/battles');
    assert.ok(data.battles.length >= 3);
    const skus = data.battles.flatMap((b) => [b.a.sku, b.b.sku]);
    assert.equal(new Set(skus).size, skus.length);
    assert.doesNotMatch(JSON.stringify(data.battles), /votes/);
    assert.deepEqual((await pub('GET', '/battles')).data.battles, data.battles, 'the same for everybody');
  });
  test('one vote for each phone; the result is the real count', async () => {
    await stock();
    const b = (await pub('GET', '/battles')).data.battles[0];
    const vote = (voter, choice) => pub('POST', '/battles/vote', { battle: b.id, choice, voter });
    assert.deepEqual((await vote('phone-aaaaaaaa', 'a')).data, { a: 1, b: 0, choice: 'a' });
    assert.deepEqual((await vote('phone-aaaaaaaa', 'b')).data, { a: 1, b: 0, choice: 'a' }, 'a second vote changes nothing');
    assert.deepEqual((await vote('phone-bbbbbbbb', 'b')).data, { a: 1, b: 1, choice: 'b' });
    assert.equal((await pub('POST', '/battles/vote', { battle: 99999, choice: 'a', voter: 'phone-cccccccc' })).status, 404);
  });
  test('many votes from one connection stop counting, and no address is stored', async () => {
    await stock();
    const b = (await pub('GET', '/battles')).data.battles[0];
    let last;
    for (let i = 0; i < 24; i++) last = await pub('POST', '/battles/vote', { battle: b.id, choice: 'a', voter: `phone-number-${i}` });
    assert.equal(last.status, 429);
    assert.equal((await t.pool.query('select votes_a from shop_battles where id = $1', [b.id])).rows[0].votes_a, 20);
    const { rows } = await t.pool.query('select voter, net from shop_votes limit 1');
    assert.doesNotMatch(`${rows[0].voter} ${rows[0].net}`, /phone|127\.0|::1/);
  });
  test('yesterday shows its result; the ranking waits for ten votes', async () => {
    await stock();
    await pub('GET', '/battles');
    await t.pool.query(`update shop_battles set day = day - 1, votes_a = 9, votes_b = 3 where place = 1`);
    await t.pool.query(`update shop_battles set day = day - 1, votes_a = 2, votes_b = 1 where place = 2`);
    const { data } = await pub('GET', '/battles');
    assert.equal(data.past.length, 2);
    assert.equal(data.past[0].votes_a, 9);
    assert.deepEqual(data.ranking.map((r) => r.share), [75, 25]);
  });
  test('the owner hides a battle and takes false votes away', async () => {
    await stock();
    const b = (await pub('GET', '/battles')).data.battles[0];
    await pub('POST', '/battles/vote', { battle: b.id, choice: 'a', voter: 'phone-aaaaaaaa' });
    assert.equal((await api('PATCH', `/api/shop-manage/battles/${b.id}`, { reset: true })).status, 200);
    assert.equal((await t.pool.query('select votes_a from shop_battles where id = $1', [b.id])).rows[0].votes_a, 0);
    await api('PATCH', `/api/shop-manage/battles/${b.id}`, { hidden: true });
    assert.ok(!(await pub('GET', '/battles')).data.battles.some((x) => x.id === b.id));
  });
  test('switched off: gone', async () => {
    await features({ battle: false });
    assert.equal((await pub('GET', '/battles')).status, 404);
  });
});

describe('login with WhatsApp', () => {
  test('the customer writes first, gets a code in the chat and is in; the AI stays out of it', async () => {
    const token = await login(ALI);
    const me = (await pub('GET', '/me', null, token)).data;
    assert.equal(me.phone, '0300 •••• 233');
    assert.equal(t.mocks.gemini.requests.length, 0);
    assert.equal(t.mocks.graph.sent.length, 1);
  });
  test('the code is not readable in the dashboard or the database', async () => {
    const { data: start } = await pub('POST', '/login/start', {});
    await write(ALI, start.text);
    const code = codeIn(t.mocks.graph.sent[0].text.body);
    const all = JSON.stringify((await t.pool.query('select body, metadata from messages')).rows) + JSON.stringify((await t.pool.query('select * from shop_logins')).rows);
    assert.ok(code && !all.includes(code));
  });
  test('wrong codes: five tries, then the right one is refused too', async () => {
    const { data: start } = await pub('POST', '/login/start', {});
    await write(ALI, start.text);
    const code = codeIn(t.mocks.graph.sent[0].text.body);
    const wrong = code === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i++) assert.equal((await pub('POST', '/login/finish', { request: start.request, code: wrong })).status, 400);
    assert.equal((await pub('POST', '/login/finish', { request: start.request, code })).status, 400);
  });
  test('a code works once, only with its own request, and not after its time', async () => {
    const { data: a } = await pub('POST', '/login/start', {});
    const { data: b } = await pub('POST', '/login/start', {});
    await write(ALI, a.text);
    const code = codeIn(t.mocks.graph.sent[0].text.body);
    assert.equal((await pub('POST', '/login/finish', { request: b.request, code })).status, 400);
    assert.equal((await pub('POST', '/login/finish', { request: a.request, code })).status, 200);
    assert.equal((await pub('POST', '/login/finish', { request: a.request, code })).status, 400);
    await write(SARA, b.text);
    await t.pool.query(`update shop_logins set expires_at = now() - interval '1 second'`);
    assert.equal((await pub('POST', '/login/finish', { request: b.request, code: codeIn(t.mocks.graph.sent[1].text.body) })).status, 400);
  });
  test('the same request from another number gets nothing', async () => {
    const { data: a } = await pub('POST', '/login/start', {});
    await write(ALI, a.text);
    await write(SARA, a.text);
    assert.equal(codeIn(t.mocks.graph.sent.at(-1).text.body), undefined);
  });
  test('also while a person of the team is in the chat', async () => {
    t.mocks.gemini.script.push(say('hello'));
    await write(ALI, 'hello');
    await t.pool.query(`update conversations set mode = 'human'`);
    await login(ALI);
  });
  test('the login is a cookie that no script and no other site can use', async () => {
    const { data: start } = await pub('POST', '/login/start', {});
    await write(ALI, start.text);
    const r = await pub('POST', '/login/finish', { request: start.request, code: codeIn(t.mocks.graph.sent[0].text.body) });
    for (const part of [/HttpOnly/i, /Secure/i, /SameSite=Strict/i, /Path=\//i]) assert.match(r.cookie, part);
    assert.doesNotMatch(r.cookie, /Domain=/i);
    assert.deepEqual(r.data, { ok: true }); // the key itself is not in the answer
    const key = /=([\w-]{43});/.exec(r.cookie)[1];
    assert.equal((await pub('DELETE', '/me', null, key, {})).status, 403); // a form of another site cannot send our header
    assert.equal((await pub('GET', '/me', null, key, {})).status, 200);
    assert.equal((await fetch(`${t.base}/api/shop/me`, { headers: { authorization: `Bearer ${key}` } })).status, 401);
    assert.match((await pub('POST', '/logout', {}, key)).cookie, /__Host-revive_shop=;.*Expires=Thu, 01 Jan 1970/);
  });
  test('log out and delete the account', async () => {
    const token = await login(ALI);
    const other = await login(ALI);
    await pub('POST', '/logout', {}, token);
    assert.equal((await pub('GET', '/me', null, token)).status, 401);
    assert.equal((await pub('DELETE', '/me', null, other)).status, 200);
    assert.equal((await t.pool.query('select count(*)::int as n from shop_members')).rows[0].n, 0);
    assert.equal((await pub('GET', '/me', null, other)).status, 401);
  });
});

describe('my orders', () => {
  test('only one\'s own, with the true state: a request is not a confirmed order', async () => {
    await add({ sku: 'A-1' });
    await order(ALI, { status: 'payment_pending' });
    const sent = await order(ALI, { status: 'dispatched', sku: 'A-2' });
    await t.pool.query(`update orders set courier = 'TCS', tracking_number = '12345' where id = $1`, [sent.id]);
    await order(SARA);
    const { data } = await pub('GET', '/orders', null, await login(ALI));
    assert.deepEqual(data.orders.map((o) => [o.step, o.confirmed]), [['On the way', true], ['Waiting for the delivery charge', false]]);
    assert.equal(data.orders[0].tracking, '12345');
    assert.doesNotMatch(JSON.stringify(data), /purchase|unit_cost|notes|address/);
    assert.equal((await pub('GET', '/orders')).status, 401);
  });
});

describe('points', () => {
  const on = (extra) => features({ club: true, points_per_1000: 10, referral_points: 50, ...extra });
  const balance = async (token) => (await pub('GET', '/me', null, token)).data.club;
  test('only for delivered orders, once, and taken back when the pair comes back', async () => {
    await on();
    const token = await login(ALI);
    await order(ALI, { status: 'confirmed', amount: 50000 });
    const o = await order(ALI, { amount: 9999 });
    for (let i = 0; i < 2; i++) assert.equal((await balance(token)).points, 99);
    await t.pool.query(`update orders set status = 'returned' where id = $1`, [o.id]);
    for (let i = 0; i < 2; i++) assert.equal((await balance(token)).points, 0);
  });
  test('club off: no points, and the rest of the login works', async () => {
    const token = await login(ALI);
    await order(ALI);
    assert.equal(await balance(token), null);
    assert.equal((await t.pool.query('select count(*)::int as n from shop_points')).rows[0].n, 0);
  });
  test('deleting the account and joining again does not bring the points of old orders back', async () => {
    await on();
    await order(ALI, { amount: 10000 });
    const first = await login(ALI);
    assert.equal((await balance(first)).points, 100);
    await pub('DELETE', '/me', null, first);
    const again = await login(ALI);
    assert.equal((await balance(again)).points, 0);
    await order(ALI, { amount: 5000, sku: 'A-9' });
    assert.equal((await balance(again)).points, 50, 'a new order counts as always');
  });
  test('inviting: only after the friend received a first pair, never for oneself or an old customer', async () => {
    await on();
    const ali = await login(ALI);
    const code = (await balance(ali)).referral_code;
    const sara = await login(SARA, { referral: code });
    assert.equal((await balance(ali)).points, 0);
    await order(SARA, { amount: 5000 });
    await balance(sara);
    assert.equal((await balance(ali)).points, 50);
    await order(SARA, { amount: 5000, sku: 'A-9' });
    await balance(sara);
    assert.equal((await balance(ali)).points, 50, 'once for each friend');
    // Somebody who had bought before is no new customer.
    await order('923007778899', { days: 60 });
    await login('923007778899', { referral: code });
    assert.equal((await t.pool.query(`select count(*)::int as n from shop_members where referred_by is not null`)).rows[0].n, 1);
  });
  test('a reward: enough points are needed, they are gone at once, the code works once', async () => {
    await on();
    const token = await login(ALI);
    await order(ALI, { amount: 20000 });
    const { data: reward } = await api('POST', '/api/shop-manage/rewards', { title: 'PKR 300 off', points: 150, discount: 300 });
    const first = await pub('POST', '/redeem', { reward: reward.id }, token);
    assert.equal(first.status, 200, JSON.stringify(first.data));
    assert.match(first.data.code, /^RVC-[A-Z2-9]{6}$/);
    assert.equal((await pub('POST', '/redeem', { reward: reward.id }, token)).status, 400);
    assert.equal((await balance(token)).points, 50);
    const list = (await api('GET', '/api/shop-manage/club')).data.redemptions;
    assert.equal((await api('POST', `/api/shop-manage/redemptions/${list[0].id}`, { action: 'used' })).status, 200);
    assert.equal((await api('POST', `/api/shop-manage/redemptions/${list[0].id}`, { action: 'cancelled' })).status, 409);
  });
  test('two taps at the same moment spend the points once', async () => {
    await on();
    const token = await login(ALI);
    await order(ALI, { amount: 20000 });
    await balance(token);
    const { data: reward } = await api('POST', '/api/shop-manage/rewards', { title: 'PKR 300 off', points: 150, discount: 300 });
    const r = await Promise.all([1, 2, 3].map(() => pub('POST', '/redeem', { reward: reward.id }, token)));
    assert.equal(r.filter((x) => x.status === 200).length, 1);
  });
  test('a cancelled code gives the points back', async () => {
    await on();
    const token = await login(ALI);
    await order(ALI, { amount: 20000 });
    const { data: reward } = await api('POST', '/api/shop-manage/rewards', { title: 'PKR 300 off', points: 150, discount: 300 });
    await pub('POST', '/redeem', { reward: reward.id }, token);
    const { id } = (await api('GET', '/api/shop-manage/club')).data.redemptions[0];
    await api('POST', `/api/shop-manage/redemptions/${id}`, { action: 'cancelled' });
    assert.equal((await balance(token)).points, 200);
  });
  test('a customer who sends a reward code in the chat: the team hears what it is worth', async () => {
    await on();
    const token = await login(ALI);
    await order(ALI, { amount: 20000 });
    const { data: reward } = await api('POST', '/api/shop-manage/rewards', { title: 'PKR 300 off', points: 150, discount: 300 });
    const { code } = (await pub('POST', '/redeem', { reward: reward.id }, token)).data;
    t.mocks.gemini.script.push(say('Team check kar rahi hai.'));
    await write(ALI, `Mera code ${code} hai`);
    const { rows } = await t.pool.query(`select title, body from admin_notifications where type = 'reward_code'`);
    assert.equal(rows.length, 1);
    assert.match(rows[0].body, /PKR 300 off.*valid/is);
  });
  test('the arithmetic: oldest points are spent first, the rest expires, a debt is paid later', () => {
    const d = (n) => new Date(Date.UTC(2027, 0, n));
    const row = (id, points, day, extra = {}) => ({ id, points, kind: points > 0 ? 'purchase' : 'reward', ref: `x:${id}`, created_at: d(day), expires_at: null, ...extra });
    const a = club.account([row(1, 100, 1, { expires_at: d(10) }), row(2, 50, 2, { expires_at: d(30) }), row(3, -60, 3)], d(5));
    assert.equal(a.balance, 90);
    const b = club.account([row(1, 100, 1, { expires_at: d(10) }), row(2, 50, 2, { expires_at: d(30) }), row(3, -60, 3)], d(12));
    assert.deepEqual([b.balance, b.due], [50, [{ id: 1, points: 40 }]]);
    const c = club.account([row(1, 100, 1), row(2, -100, 2), row(3, -100, 3, { kind: 'reversal', ref: 'order-back:9', lot: 'x:1' }), row(4, 30, 4)], d(5));
    assert.equal(c.balance, 0);
    assert.equal(c.earned, 30);
  });
  test('levels come from points earned, not from points left', async () => {
    await on();
    const token = await login(ALI);
    await order(ALI, { amount: 35000 });
    const c = await balance(token);
    assert.equal(c.level, 'Insider');
    assert.deepEqual(c.next, { name: 'REVIVE Elite', missing: 350 });
  });
  test('a team member without the permission for prices cannot give money away', async () => {
    const made = await api('POST', '/api/team', { email: 'shop@example.com', password: 'longpassword1', name: 'Shop Staff', role: 'support', permissions: ['shop'] });
    assert.ok(made.status < 300, JSON.stringify(made.data));
    const staff = await t.login({ email: 'shop@example.com', password: 'longpassword1' });
    assert.equal((await staff('GET', '/api/shop-manage/features')).status, 200);
    assert.equal((await staff('PUT', '/api/shop-manage/features', { battle: false })).status, 200);
    assert.equal((await staff('PUT', '/api/shop-manage/features', { club: true })).status, 403);
    assert.equal((await staff('POST', '/api/shop-manage/rewards', { title: 'Free', points: 1, discount: 99999 })).status, 403);
  });
});

describe('reviews', () => {
  const review = (token, patch = {}) => pub('POST', '/reviews', { sku: 'A-1', rating: 5, body: 'Bohat acha pair hai', display_name: 'Ali', ...patch }, token);
  test('only for a pair that was delivered to this customer, and only once', async () => {
    await order(ALI, { sku: 'A-1' });
    await order(ALI, { sku: 'A-2', status: 'confirmed' });
    const token = await login(ALI);
    assert.equal((await review(token, { sku: 'A-2' })).status, 403);
    assert.equal((await review(token, { sku: 'NOPE' })).status, 403);
    assert.equal((await review(token)).status, 201);
    assert.equal((await review(token)).status, 409);
    assert.equal((await review(null)).status, 401);
  });
  test('nobody sees it before the team has read it; the buyer keeps the label', async () => {
    await order(ALI, { sku: 'A-1' });
    await review(await login(ALI));
    assert.deepEqual((await pub('GET', '/reviews')).data.reviews, []);
    const { reviews } = (await api('GET', '/api/shop-manage/reviews')).data;
    assert.equal(reviews.length, 1);
    assert.equal((await api('PATCH', `/api/shop-manage/reviews/${reviews[0].id}`, { status: 'approved', reply: 'Shukriya!' })).status, 200);
    const { data } = await pub('GET', '/reviews');
    assert.equal(data.reviews[0].verified, true);
    assert.equal(data.reviews[0].reply, 'Shukriya!');
    assert.deepEqual(data.summary, { count: 1, average: 5 });
    assert.doesNotMatch(JSON.stringify(data), /92300|member|order/);
  });
  test('a photo needs a yes from the customer, and leaves with a rejected review', async () => {
    await order(ALI, { sku: 'A-1' });
    const token = await login(ALI);
    const form = (ok) => { const f = new FormData(); for (const [k, v] of Object.entries({ sku: 'A-1', rating: '4', body: 'Nice pair thanks', display_name: 'Ali', ...(ok ? { photo_ok: 'true' } : {}) })) f.append(k, v); f.append('photo', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: 'image/jpeg' }), 'a.jpg'); return f; };
    assert.equal((await pub('POST', '/reviews', form(false), token)).status, 400);
    assert.equal((await pub('POST', '/reviews', form(true), token)).status, 201);
    const { reviews } = (await api('GET', '/api/shop-manage/reviews')).data;
    assert.match(reviews[0].photo_url, /^https:\/\/res\.cloudinary\.com\//);
    await api('PATCH', `/api/shop-manage/reviews/${reviews[0].id}`, { status: 'rejected' });
    assert.ok(t.mocks.graph.cloudinary.some((c) => c.url.endsWith('/image/destroy')));
    assert.equal((await t.pool.query('select photo_url from shop_reviews')).rows[0].photo_url, null);
  });
  test('reported by three people: back to the team', async () => {
    await order(ALI, { sku: 'A-1' });
    await review(await login(ALI));
    await t.pool.query(`update shop_reviews set status = 'approved', reports = 2`);
    const id = (await t.pool.query('select id from shop_reviews')).rows[0].id;
    assert.equal((await pub('POST', `/reviews/${id}/report`, {})).status, 200);
    assert.equal((await t.pool.query('select status from shop_reviews')).rows[0].status, 'pending');
  });
});
