/** Social autopilot: posts to the Facebook Page and Instagram, answers comments, reports. Meta and the AI are local stand-ins. */
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { APP_SECRET, setupApp } from './helpers.js';

let t;
let api;
let run;
let clock;
let M; // what our stand-in for Meta received and answers

const POSTING = ['pages_show_list', 'pages_read_engagement', 'pages_read_user_content', 'instagram_basic', 'business_management',
  'pages_manage_posts', 'pages_manage_engagement', 'instagram_content_publish', 'instagram_manage_comments', 'instagram_manage_insights'];
const freshMeta = () => ({ calls: [], granted: [...POSTING], pages: 1, published: { facebook: [], instagram: [] }, containers: new Map(), fail: [], comments: { facebook: [], instagram: [] }, replies: [], pictures: [], badPictures: [], n: 0 });
/** 9:05 in the morning in Pakistan. */
const DAY = '2027-01-05';
const at = (time, day = DAY) => new Date(`${day}T${time}:00+05:00`);
const rows = async (sql, params) => (await t.pool.query(sql, params)).rows;

function meta(req, url, raw) {
  if (url.pathname.startsWith('/pics/')) {
    M.pictures.push(decodeURIComponent(url.pathname));
    if (M.badPictures.some((b) => req.url.includes(b))) return { status: 404, json: { error: 'not found' } };
    return { body: Buffer.from('jpeg'), type: url.pathname.includes('/video/') ? 'video/mp4' : 'image/jpeg' };
  }
  if (/\/(messages|media-file)/.test(url.pathname) || req.headers.authorization) return undefined;
  const p = url.pathname.replace(/^\/v[\d.]+\//, '/');
  const q = { ...Object.fromEntries(url.searchParams), ...(req.method === 'POST' ? Object.fromEntries(new URLSearchParams(raw)) : {}) };
  const call = { method: req.method, path: p, q };
  M.calls.push(call);
  const error = (status, code, message, extra = {}) => ({ status, json: { error: { code, message, ...extra } } });
  if (q.access_token && q.appsecret_proof !== crypto.createHmac('sha256', APP_SECRET).update(q.access_token).digest('hex')) return error(400, 100, 'bad appsecret_proof');
  if (p === '/oauth/access_token') return { access_token: 'user-token' };
  if (p === '/me/permissions') return { data: M.granted.map((permission) => ({ permission, status: 'granted' })) };
  if (p === '/me/accounts') {
    return { data: Array.from({ length: M.pages }, (_, i) => ({ id: `PAGE${i + 1}`, name: `Page ${i + 1}`, access_token: `page-token-${i + 1}`, instagram_business_account: { id: `IG${i + 1}`, username: `shop${i + 1}` } })) };
  }
  if (!/^page-token-\d$/.test(q.access_token || '')) return error(401, 190, 'bad page token');
  const f = M.fail.findIndex((x) => p.endsWith(x.path) && (!x.method || x.method === req.method));
  if (f >= 0) {
    const [x] = M.fail.splice(f, 1);
    if (x.publishFirst) publish(p.startsWith('/PAGE') ? 'facebook' : 'instagram', q.message || M.containers.get(q.creation_id)?.caption, q);
    return error(x.status || 500, x.code ?? 2, x.message || 'temporary', x.extra);
  }
  if (p === '/PAGE1/photos') return { id: `ph${++M.n}`, ...(q.published !== 'false' && { post_id: publish('facebook', q.message, q) }) };
  if (p === '/PAGE1/feed' && req.method === 'POST') return { id: publish('facebook', q.message, q) };
  if (p === '/PAGE1/videos') return { id: publish('facebook', q.description, q) };
  if (p === '/PAGE1/posts') return { data: M.published.facebook.map((x) => ({ id: x.id, message: x.caption, created_time: new Date().toISOString(), permalink_url: x.permalink, comments: { data: M.comments.facebook.filter((c) => c.on === x.id) } })) };
  if (p === '/IG1/media' && req.method === 'POST') {
    const id = `C${++M.n}`;
    M.containers.set(id, { ...q, status: 'FINISHED' });
    return { id };
  }
  if (p === '/IG1/media') return { data: M.published.instagram.map((x) => ({ id: x.id, caption: x.caption, permalink: x.permalink, timestamp: new Date().toISOString(), media_type: 'IMAGE', comments: { data: M.comments.instagram.filter((c) => c.on === x.id) } })) };
  if (p === '/IG1/media_publish') {
    M.containers.get(q.creation_id).status = 'PUBLISHED';
    return { id: publish('instagram', M.containers.get(q.creation_id).caption, q) };
  }
  if (/^\/C\d+$/.test(p)) return { status_code: M.containers.get(p.slice(1)).status };
  if (/^\/(PAGE1|IG1)$/.test(p)) return { followers_count: p === '/IG1' ? 1200 : 5000 };
  if (/^\/(FB|IGM)\d+$/.test(p)) return { permalink_url: `https://facebook.example${p}`, permalink: `https://instagram.example${p}`, like_count: 7, comments_count: 2, reactions: { summary: { total_count: 9 } }, comments: { summary: { total_count: 3 } }, shares: { count: 1 } };
  if (/^\/IGM\d+\/insights$/.test(p)) return { data: q.metric.split(',').map((name) => ({ name, values: [{ value: name === 'reach' ? 340 : 5 }] })) };
  if (/\/(replies|comments)$/.test(p) && req.method === 'POST') {
    M.replies.push({ to: p.split('/')[1], text: q.message });
    return { id: `R${++M.n}` };
  }
  return error(404, 100, `mock: ${req.method} ${p}`);
}
function publish(platform, caption, q) {
  const id = `${platform === 'facebook' ? 'FB' : 'IGM'}${++M.n}`;
  M.published[platform].push({ id, caption, q, permalink: `https://${platform}.example/${id}` });
  return id;
}

const hook = (text) => [{ text: JSON.stringify({ text }) }];
const say = (...texts) => t.mocks.gemini.script.push(...texts.map(hook));
const GOOD = 'Comfort aur style dono, bilkul fresh look ke sath 👟\nRoz pehnne ke liye behtareen choice';
const GOOD2 = 'Kaunsa pair aap ka favourite hai? Comment mein batayein 👇';
const GOOD3 = 'Weekend outfit ka final touch, walk aur style dono ke liye';

let photo = 0;
async function shoe(extra = {}) {
  const p = { sku: `T-${++photo}`, name: `Nike Pegasus ${photo}`, brand: 'Nike', model: `Pegasus ${photo}`, sizes: ['EUR 42'], price: 6500, quantity: 1, condition: 'A-grade', active: true, retail: true, photos: 2, ...extra };
  const [row] = await rows(
    `insert into products (sku, name, brand, model, sizes, price, quantity, condition_grade, active, is_retail, is_wholesale, category, gender)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'sneakers', 'men') returning id::int as id, sku`,
    [p.sku, p.name, p.brand, p.model, p.sizes, p.price, p.quantity, p.condition, p.active, p.retail, !p.retail]);
  for (let i = 0; i < p.photos; i++) await t.pool.query('insert into product_images (product_id, url, position) values ($1, $2, $3)', [row.id, `https://lh3.googleusercontent.com/d/${p.sku}-${i}`, i]);
  return { ...p, ...row };
}
async function connect() {
  const c = await api('POST', '/api/social/connect', { posting: true });
  const state = new URL(c.data.url).searchParams.get('state');
  const r = await api.raw('GET', `/api/social/callback?code=ok&state=${encodeURIComponent(state)}`, undefined, {}, { redirect: 'manual' });
  return { url: new URL(c.data.url), location: decodeURIComponent(r.headers.get('location')).replace(/\+/g, ' ') };
}
const on = (extra = {}) => api('PATCH', '/api/autopilot/settings', { enabled: true, ...extra });
const posts = () => rows('select * from autopilot_posts order by publish_at, id');
const targets = () => rows('select * from autopilot_targets order by id');

before(async () => {
  t = await setupApp({ extraEnv: (mocks) => ({
    META_APP_ID: '1234567890', CLOUDINARY_CLOUD_NAME: 'testcloud', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's',
    CLOUDINARY_API_BASE: `${mocks.graphUrl}/cld`, CLOUDINARY_DELIVERY_BASE: `${mocks.graphUrl}/pics`, APP_BASE_URL: 'https://shop.example',
  }) });
  api = await t.login();
  const { runAutopilot } = await import('../src/services/autopilot/index.js');
  ({ clock } = await import('../src/services/autopilot/settings.js'));
  run = ({ now }) => { clock.now = () => now; return runAutopilot(); };
});
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  await t.pool.query('truncate social_accounts, social_posts, autopilot_posts, autopilot_targets, social_comments, social_followers, autopilot_reports restart identity cascade');
  await t.pool.query('delete from social_autopilot; insert into social_autopilot (id) values (1)');
  await t.pool.query(`insert into automation_settings (key, value) values ('public_whatsapp_number', '"923001112233"') on conflict (key) do update set value = excluded.value`);
  (await import('../src/services/settings.js')).invalidateSettings();
  M = freshMeta();
  clock.now = () => at('08:00');
  t.mocks.graph.handler = meta;
});

describe('connection', () => {
  test('posting asks for the extra permissions, the import alone does not; what Facebook really granted is stored', async () => {
    const plain = new URL((await api('POST', '/api/social/connect')).data.url).searchParams.get('scope').split(',');
    assert.ok(!plain.includes('pages_manage_posts') && !plain.includes('instagram_content_publish'));
    M.granted = POSTING.filter((s) => s !== 'instagram_manage_comments');
    const { url, location } = await connect();
    assert.deepEqual(url.searchParams.get('scope').split(',').sort(), [...POSTING].sort());
    assert.match(location, /^\/autopilot\?connected=/);
    const st = (await api('GET', '/api/autopilot')).data;
    assert.deepEqual(st.accounts.map((a) => [a.platform, a.can_post, a.can_reply]), [['facebook', true, true], ['instagram', true, false]]);
    assert.ok(!JSON.stringify(st).includes('token'), 'no token leaves the server');
    // Connecting for posting does not start the import of old posts.
    assert.deepEqual((await rows('select distinct enabled from social_accounts')).map((r) => r.enabled), [false]);
  });

  test('off by default; it can only be switched on when posting is allowed', async () => {
    assert.equal((await api('GET', '/api/autopilot')).data.settings.enabled, false);
    const r = await on();
    assert.equal(r.status, 400);
    assert.match(r.data.error, /Connect Facebook/);
    await connect();
    await shoe();
    assert.equal((await run({ now: at('09:05') })).planned ?? 0, 0);
    assert.equal((await posts()).length, 0);
    assert.equal((await on()).status, 200);
  });

  test('with several Pages the owner must choose one; nothing goes to another', async () => {
    M.pages = 2;
    await connect();
    assert.match((await on()).data.error, /Choose the Page/);
    assert.equal((await on({ page_id: 'PAGE9' })).status, 400);
    assert.equal((await on({ page_id: 'PAGE1' })).status, 200);
    await shoe(); await shoe(); await shoe();
    say(GOOD, GOOD2, GOOD3);
    await run({ now: at('09:05') });
    await run({ now: at('11:00') });
    assert.ok(M.calls.filter((c) => c.method === 'POST').every((c) => /^\/(PAGE1|IG1)\//.test(c.path)));
    assert.equal(M.published.facebook.length, 1);
  });

  test('a member without the marketing permission has no access', async () => {
    assert.equal((await api('POST', '/api/team', { email: 'sales@test.pk', password: 'sales-password-1', name: 'Sana Ali', role: 'agent', permissions: ['customers'] })).status, 201);
    const member = await t.login({ email: 'sales@test.pk', password: 'sales-password-1' });
    assert.equal((await member('GET', '/api/autopilot')).status, 403);
  });
});

describe('the day', () => {
  beforeEach(connect);

  test('at 9 the posts of the day are planned, each once, only with pairs customers can buy', async () => {
    const good = [await shoe(), await shoe({ brand: 'Puma', name: 'Puma Velocity', model: 'Velocity' }), await shoe({ brand: 'Asics', name: 'Asics Kayano', model: 'Kayano' })];
    const bad = [await shoe({ quantity: 0 }), await shoe({ active: false }), await shoe({ retail: false }), await shoe({ price: null }), await shoe({ photos: 0 }), await shoe({ sizes: [] })];
    await on();
    say(GOOD, GOOD2, GOOD3);
    await run({ now: at('08:30') });
    assert.equal((await posts()).length, 0, 'not before 9');
    await run({ now: at('09:05') });
    await run({ now: at('09:35') });
    const list = await posts();
    assert.deepEqual(list.map((p) => [p.kind, p.publish_at.toISOString()]), [['product', at('11:00').toISOString()], ['engagement', at('17:00').toISOString()], ['campaign', at('20:00').toISOString()]]);
    const used = list.flatMap((p) => p.product_ids.map(Number));
    assert.ok(used.length && used.every((id) => good.some((g) => g.id === id) && !bad.some((b) => b.id === id)));
    assert.equal(M.published.facebook.length + M.published.instagram.length, 0, 'planned, not posted');
    assert.equal(t.mocks.gemini.requests.length, 3, 'one AI request per post');
  });

  test('a day that has already begun gets only the posts still ahead', async () => {
    await shoe(); await shoe();
    await on();
    say(GOOD, GOOD2);
    await run({ now: at('16:00') });
    assert.deepEqual((await posts()).map((p) => p.kind), ['engagement', 'campaign']);
  });

  test('at 11 the post goes to both platforms with the real price, size and ID from the inventory', async () => {
    const s = await shoe({ photos: 3 });
    await on({ slots: [{ time: '11:00', kind: 'product' }] });
    say(GOOD);
    await run({ now: at('09:05') });
    // The price changes after planning: the post has the new one.
    await t.pool.query('update products set price = 5900 where id = $1', [s.id]);
    await run({ now: at('11:00') });
    await run({ now: at('11:30') });
    assert.deepEqual([M.published.facebook.length, M.published.instagram.length], [1, 1], 'posted once each');
    const [fb] = M.published.facebook;
    const [ig] = M.published.instagram;
    for (const c of [fb.caption, ig.caption]) {
      assert.ok(c.startsWith(GOOD));
      assert.match(c, /5,900/);
      assert.ok(!c.includes('6,500'));
      assert.match(c, /EUR 42/);
      assert.ok(c.includes(s.sku));
      assert.match(c, /#RevivePK/);
      assert.ok(c.length <= 2200);
    }
    assert.ok(fb.caption.includes(`https://shop.example/shop/#/p/${s.sku}`));
    assert.match(ig.caption, /0300 1112233/); // links do not work in an Instagram caption
    // Instagram takes JPEG photos between 4:5 and 1.91:1. The first photo shows price and size.
    const children = [...M.containers.values()].filter((c) => c.is_carousel_item === 'true');
    assert.equal(children.length, 3);
    for (const c of children) assert.match(c.image_url, /w_1080,h_1350/);
    assert.match(children[0].image_url, /5%252C900/);
    assert.ok(!children[1].image_url.includes('l_text'));
    const [post] = await posts();
    assert.equal(post.status, 'published');
    const tg = await targets();
    assert.ok(tg.every((x) => x.status === 'published' && x.external_id && x.permalink));
    assert.equal(tg.length, 2);
  });

  test('a pair that was sold before its post is replaced', async () => {
    const a = await shoe();
    await on({ slots: [{ time: '11:00', kind: 'product' }] });
    say(GOOD);
    await run({ now: at('09:05') });
    const b = await shoe({ brand: 'Puma', name: 'Puma Velocity', model: 'Velocity' });
    await t.pool.query('update products set quantity = 0 where id = $1', [a.id]);
    say(GOOD3);
    await run({ now: at('11:00') });
    assert.ok(M.published.facebook[0].caption.includes(b.sku));
    assert.ok(!M.published.facebook[0].caption.includes(a.sku));
  });

  test('nothing left to sell: the post is cancelled with the reason, nothing invented', async () => {
    const a = await shoe();
    await on({ slots: [{ time: '11:00', kind: 'product' }] });
    say(GOOD);
    await run({ now: at('09:05') });
    await t.pool.query('update products set quantity = 0 where id = $1', [a.id]);
    await run({ now: at('11:00') });
    assert.equal(M.published.facebook.length, 0);
    const [post] = await posts();
    assert.equal(post.status, 'cancelled');
    assert.match(post.note, /in stock/);
  });

  test('a pair is not shown again before every other pair had its turn', async () => {
    const all = [await shoe(), await shoe(), await shoe()];
    await on({ slots: [{ time: '11:00', kind: 'product' }] });
    const seen = [];
    for (const day of ['2027-01-05', '2027-01-06', '2027-01-07']) {
      say(`${GOOD} ${'abc'.charAt(seen.length)}${'xyz'.charAt(seen.length)} nayi soch, naya andaaz, ${['subah', 'dopahar', 'shaam'][seen.length]} ka saathi`);
      await run({ now: at('09:05', day) });
      await run({ now: at('11:00', day) });
      seen.push(Number((await posts()).at(-1).product_ids[0]));
    }
    assert.deepEqual([...seen].sort(), all.map((s) => s.id).sort());
  });

  test('the evening post is a reel when a real video is there, and each video is used once', async () => {
    const s = await shoe();
    await shoe();
    await t.pool.query(`insert into shop_videos (public_id, url, product_id, duration_sec) values ('v1', $1, $2, 20)`, [`${t.mocks.graphUrl}/pics/video/one.mp4`, s.id]);
    await on({ slots: [{ time: '20:00', kind: 'reel' }] });
    say(GOOD);
    await run({ now: at('09:05') });
    await run({ now: at('20:00') });
    const reel = [...M.containers.values()].find((c) => c.media_type === 'REELS');
    assert.match(reel.video_url, /one\.mp4$/);
    assert.ok(M.calls.some((c) => c.path === '/PAGE1/videos' && /one\.mp4$/.test(c.q.file_url)));
    say(GOOD3);
    await run({ now: at('09:05', '2027-01-06') });
    assert.equal((await posts()).at(-1).kind, 'campaign', 'no second video: photos instead');
  });

  test('switched off: planned posts wait, and old ones are not posted all at once later', async () => {
    await shoe();
    await on({ slots: [{ time: '11:00', kind: 'product' }] });
    say(GOOD);
    await run({ now: at('09:05') });
    await api('PATCH', '/api/autopilot/settings', { enabled: false });
    await run({ now: at('11:00') });
    assert.equal(M.published.facebook.length, 0);
    clock.now = () => at('18:00');
    await on();
    await run({ now: at('18:00') });
    assert.equal(M.published.facebook.length, 0);
    assert.equal((await posts())[0].status, 'cancelled');
  });
});

describe('the AI only writes the text above the facts', () => {
  beforeEach(connect);
  const planned = async (...texts) => {
    await on({ slots: [{ time: '11:00', kind: 'product' }] });
    say(...texts);
    await run({ now: at('09:05') });
    return (await posts()).at(-1);
  };

  for (const [name, text] of [
    ['a price', 'Sirf Rs 2,999 mein, aaj hi lein apna favourite pair'],
    ['a size', 'Size 44 walon ke liye khaas, ab lein apna pair'],
    ['a discount', 'Aaj ke din special discount, apna pair le jayein'],
    ['a delivery promise', 'Free delivery poore mulk mein, apna pair le jayein'],
    ['an authenticity claim', 'Yeh bilkul original pair hai, guarantee ke sath'],
    ['invented scarcity', 'Aakhri pair bacha hai, jaldi karein warna reh jayega'],
    ['new condition', 'Bilkul brand new pair, abhi apna banayein aur chamkein'],
    // Three texts the real model wrote about pre-loved shoes.
    ['"new stock"', 'Running ke shauqeen hazrat ke liye behtareen running shoes ka naya stock agaya hai 👟'],
    ['"new shoes" in Urdu', 'نئے جوتوں کی تلاش ہے جو آپ کا ساتھ نبھائیں؟ آج ہی اپنا بنائیں! 👟'],
    ['hurry in other words', 'Walk on clouds with this cozy grey pair. Grab them before they walk away! 👟'],
    ['two alphabets in one word', 'خubصورت نیلے رنگ کا یہ جوڑا آپ کے انداز کو نکھار دے گا 👟'],
    ['Hindi letters', 'यह जोड़ा आपके हर outfit के साथ perfect लगेगा 👟'],
    ['a link', 'Dekhein www.example.com par aur apna pair le jayein'],
    ['another brand', 'Adidas jaisa comfort, har din ke liye behtareen saathi'],
  ]) {
    test(`text with ${name} is not used`, async () => {
      await shoe();
      if (name === 'another brand') await shoe({ brand: 'Adidas', name: 'Adidas Runfalcon', model: 'Runfalcon', quantity: 0 });
      const post = await planned(text, GOOD);
      assert.equal(post.hook, GOOD);
    });
  }

  test('the numbers of a shoe\'s own name are fine', async () => {
    await shoe({ name: 'New Balance 574', brand: 'New Balance', model: '574' });
    const text = 'New Balance 574, classic look jo kabhi purana nahi hota';
    assert.equal((await planned(text)).hook, text);
  });

  test('the AI is down: a plain text of our own is used, the day goes on', async () => {
    await shoe();
    t.mocks.gemini.failWith = 429;
    const post = await planned();
    assert.ok(post.hook.length > 10);
    assert.equal(post.written_by, 'template');
  });

  test('almost the same text as an earlier post is not used again', async () => {
    await shoe();
    await t.pool.query(`insert into autopilot_posts (kind, status, publish_at, hook, source) values ('product', 'published', $1, $2, 'autopilot')`, [at('11:00', '2027-01-04'), GOOD]);
    assert.equal((await planned(`${GOOD}!`, GOOD3)).hook, GOOD3);
  });

  test('the request to the AI has no price, no cost and no customer data', async () => {
    const s = await shoe({ price: 7321 });
    await t.pool.query('update products set purchase_price = 4177 where id = $1', [s.id]);
    await planned(GOOD);
    const sent = JSON.stringify(t.mocks.gemini.requests.map((r) => r.body));
    assert.ok(!/7,?321|4,?177/.test(sent));
  });
});

describe('failures', () => {
  beforeEach(async () => {
    await connect();
    await shoe();
    await on({ slots: [{ time: '11:00', kind: 'product' }] });
    say(GOOD);
    await run({ now: at('09:05') });
  });

  test('a temporary problem on one platform is tried again; the other platform is not posted twice', async () => {
    M.fail.push({ path: '/media_publish', status: 500, code: 2 });
    await run({ now: at('11:00') });
    assert.deepEqual([M.published.facebook.length, M.published.instagram.length], [1, 0]);
    assert.equal((await posts())[0].status, 'publishing');
    await run({ now: at('11:30') });
    assert.deepEqual([M.published.facebook.length, M.published.instagram.length], [1, 1]);
    assert.equal((await posts())[0].status, 'published');
  });

  test('Meta published it but the answer was lost: found, not posted again', async () => {
    M.fail.push({ path: '/PAGE1/feed', status: 502, code: 2, publishFirst: true });
    await run({ now: at('11:00') });
    await run({ now: at('11:30') });
    assert.equal(M.published.facebook.length, 1);
    assert.equal((await posts())[0].status, 'published');
    assert.equal((await targets()).find((x) => x.platform === 'facebook').external_id, M.published.facebook[0].id);
  });

  test('a process that died in the middle: checked first, then finished', async () => {
    await t.pool.query(`update autopilot_targets set status = 'sending', attempts = 1, started_at = $1 where platform = 'facebook'`, [at('10:30')]);
    await run({ now: at('11:00') });
    assert.equal(M.published.facebook.length, 1);
    assert.equal((await posts())[0].status, 'published');
  });

  test('a missing permission is not tried again; the owner is told once', async () => {
    M.fail.push({ path: '/PAGE1/feed', status: 403, code: 200, message: 'Requires pages_manage_posts' });
    await run({ now: at('11:00') });
    await run({ now: at('11:30') });
    const [post] = await posts();
    assert.equal(post.status, 'partly');
    const fb = (await targets()).find((x) => x.platform === 'facebook');
    assert.deepEqual([fb.status, fb.attempts], ['failed', 1]);
    assert.match(fb.error, /pages_manage_posts/);
    const notes = await rows(`select title, body from admin_notifications where type = 'social_failed'`);
    assert.equal(notes.length, 1);
    assert.match(notes[0].body, /Facebook/);
    // The owner fixes it and presses "Try again".
    await api('POST', `/api/autopilot/posts/${post.id}/retry`);
    await run({ now: at('12:00') });
    assert.equal((await posts())[0].status, 'published');
    assert.deepEqual([M.published.facebook.length, M.published.instagram.length], [1, 1]);
  });

  test('a failed post is not tried again with an old price or a sold pair', async () => {
    M.fail.push({ path: '/PAGE1/feed', status: 403, code: 200, message: 'Requires pages_manage_posts' });
    await run({ now: at('11:00') });
    const [post] = await posts();
    const again = () => api('POST', `/api/autopilot/posts/${post.id}/retry`);
    await t.pool.query('update products set price = price + 500 where id = any($1)', [post.product_ids]);
    let r = await again();
    assert.equal(r.status, 400);
    assert.match(r.data.error, /changed/);
    await t.pool.query('update products set price = price - 500, quantity = 0 where id = any($1)', [post.product_ids]);
    r = await again();
    assert.match(r.data.error, /out of stock/);
    await run({ now: at('12:00') });
    assert.equal(M.published.facebook.length, 0);
    await t.pool.query('update products set quantity = 1 where id = any($1)', [post.product_ids]);
    assert.equal((await again()).status, 200);
  });

  test('a problem that stays is given up after four attempts', async () => {
    for (let i = 0; i < 6; i++) M.fail.push({ path: '/PAGE1/feed', status: 500, code: 1 });
    for (const time of ['11:00', '11:30', '12:00', '12:30', '13:00', '13:30']) await run({ now: at(time) });
    const fb = (await targets()).find((x) => x.platform === 'facebook');
    assert.deepEqual([fb.status, fb.attempts], ['failed', 4]);
    assert.equal((await rows(`select 1 from admin_notifications where type = 'social_failed'`)).length, 1);
  });

  test('a photo that cannot be loaded is left out', async () => {
    M.badPictures.push('-1%3D');
    await run({ now: at('11:00') });
    assert.equal(M.published.facebook.length, 1);
    assert.equal(M.calls.filter((c) => c.path === '/PAGE1/photos').length, 1);
  });

  test('two runs at the same moment post once', async () => {
    await Promise.all([run({ now: at('11:00') }), run({ now: at('11:00') })]);
    assert.deepEqual([M.published.facebook.length, M.published.instagram.length], [1, 1]);
  });

  test('our own posts do not come back as draft products', async () => {
    await run({ now: at('11:00') });
    await t.pool.query('update social_accounts set enabled = true');
    const { runSocialImport } = await import('../src/services/social.js');
    const r = await runSocialImport();
    assert.equal(r.imported, 0);
    assert.equal((await rows('select 1 from products where is_draft')).length, 0);
    // Also when the platform lists it under another id (it does so for videos).
    await t.pool.query('delete from social_posts');
    assert.equal((await runSocialImport()).skipped, 2);
    await t.pool.query('delete from social_posts');
    await t.pool.query(`insert into social_posts (account_id, platform, external_id, status) select account_id, platform, external_id, 'skipped' from autopilot_targets`);
    // A post the owner made by hand shortly before is still imported: ours does not move the "last seen" time.
    assert.equal((await rows('select max(posted_at) as m from social_posts'))[0].m, null);
  });
});

describe('own posts and changes', () => {
  beforeEach(connect);

  test('the owner makes a post now, while the autopilot is off', async () => {
    const s = await shoe();
    say(GOOD);
    const draft = await api('POST', '/api/autopilot/write', { kind: 'product', product_ids: [s.id] });
    assert.equal(draft.data.hook, GOOD);
    assert.match(draft.data.preview.facebook, /6,500/);
    assert.ok(draft.data.pictures.length);
    const r = await api('POST', '/api/autopilot/posts', { kind: 'product', product_ids: [s.id], hook: 'Meri apni line', platforms: ['facebook'] });
    assert.equal(r.status, 201);
    await run({ now: at('08:10') }); // follows the run the button started
    assert.equal(M.published.instagram.length, 0);
    assert.ok(M.published.facebook[0].caption.startsWith('Meri apni line'));
  });

  test('a planned post can be edited or cancelled, a published one cannot', async () => {
    await shoe();
    await on({ slots: [{ time: '11:00', kind: 'product' }, { time: '17:00', kind: 'product' }] });
    say(GOOD, GOOD3);
    await run({ now: at('09:05') });
    const [a, b] = await posts();
    assert.equal((await api('PATCH', `/api/autopilot/posts/${a.id}`, { hook: 'Nayi line yahan' })).status, 200);
    assert.equal((await api('POST', `/api/autopilot/posts/${b.id}/cancel`)).status, 200);
    await run({ now: at('11:00') });
    await run({ now: at('17:00') });
    assert.equal(M.published.facebook.length, 1);
    assert.ok(M.published.facebook[0].caption.startsWith('Nayi line yahan'));
    assert.equal((await api('PATCH', `/api/autopilot/posts/${a.id}`, { hook: 'zu spaet' })).status, 400);
    assert.equal((await api('POST', `/api/autopilot/posts/${a.id}/cancel`)).status, 400);
  });

  test('a sold pair cannot be posted by hand either', async () => {
    const s = await shoe({ quantity: 0 });
    const r = await api('POST', '/api/autopilot/posts', { kind: 'product', product_ids: [s.id], hook: 'Line' });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /out of stock/);
  });
});

describe('comments', () => {
  let s;
  let post;
  const comment = (platform, id, text, from = 'ali') => M.comments[platform].push(platform === 'instagram'
    ? { on: M.published.instagram[0].id, id, text, username: from, from: { id: `u-${from}`, username: from }, timestamp: at('12:00').toISOString() }
    : { on: M.published.facebook[0].id, id, message: text, from: { id: from === 'Page 1' ? 'PAGE1' : `u-${from}`, name: from }, created_time: at('12:00').toISOString() });
  const inbox = async () => Object.fromEntries((await rows('select * from social_comments')).map((c) => [c.external_id, c]));
  beforeEach(async () => {
    await connect();
    s = await shoe();
    await on({ auto_reply: true, slots: [{ time: '11:00', kind: 'product' }] });
    await t.pool.query('update social_autopilot set reply_since = $1', [at('08:00')]);
    say(GOOD);
    await run({ now: at('09:05') });
    await run({ now: at('11:00') });
    [post] = await posts();
  });

  test('price, size and availability are answered from the inventory, in the language of the comment', async () => {
    comment('instagram', 'c1', 'price kya hai bhai?');
    comment('instagram', 'c2', 'What is the size please?', 'john');
    comment('facebook', 'c3', 'قیمت کیا ہے؟', 'sana');
    comment('facebook', 'c4', '43 size hai?', 'umar');
    await run({ now: at('12:30') });
    const said = Object.fromEntries(M.replies.map((r) => [r.to, r.text]));
    assert.match(said.c1, /6,500/);
    assert.match(said.c1, /hai|hain/);
    assert.match(said.c2, /EUR 42/);
    assert.doesNotMatch(said.c2, /\bhai\b/);
    assert.match(said.c3, /6,500/);
    assert.match(said.c3, /[؀-ۿ]/);
    assert.match(said.c4, /EUR 42/, 'says which size it really is');
    assert.equal(t.mocks.gemini.requests.length, 1, 'clear questions need no AI');
    const box = await inbox();
    assert.deepEqual([box.c1.status, box.c1.intent, Number(box.c1.product_id)], ['replied', 'price', s.id]);
  });

  test('every comment is answered once', async () => {
    comment('instagram', 'c1', 'price?');
    await run({ now: at('12:30') });
    await run({ now: at('13:00') });
    assert.equal(M.replies.length, 1);
  });

  test('a sold pair is not offered', async () => {
    await t.pool.query('update products set quantity = 0 where id = $1', [s.id]);
    comment('instagram', 'c1', 'available hai?');
    await run({ now: at('12:30') });
    assert.match(M.replies[0].text, /bik/i);
    assert.doesNotMatch(M.replies[0].text, /6,500/);
  });

  test('complaints, refunds and doubts about authenticity go to the team, without an answer', async () => {
    comment('facebook', 'c1', 'Mera order nahi mila, fraud hai yeh page', 'a');
    comment('facebook', 'c2', 'mujhe refund chahiye, price bhi zyada tha', 'b');
    comment('instagram', 'c3', 'original hai ya copy?', 'c');
    await run({ now: at('12:30') });
    assert.equal(M.replies.length, 0);
    const box = await inbox();
    assert.ok(['c1', 'c2', 'c3'].every((c) => box[c].status === 'review'));
    const notes = await rows(`select title, body from admin_notifications where type = 'social_comment'`);
    assert.equal(notes.length, 1, 'one alert per run');
  });

  test('an unclear comment is sorted by the AI; what it is not sure about goes to the team', async () => {
    comment('instagram', 'c1', 'mje ye pasand aya kesy mily ga', 'a');
    comment('instagram', 'c2', 'hmm wo wala scene phir', 'b');
    t.mocks.gemini.script.push([{ text: JSON.stringify({ comments: [{ n: 1, intent: 'order', sure: true }, { n: 2, intent: 'other', sure: false }] }) }]);
    await run({ now: at('12:30') });
    assert.equal(M.replies.length, 1);
    assert.match(M.replies[0].text, /WhatsApp/);
    assert.equal((await inbox()).c2.status, 'review');
  });

  test('own comments, tagged friends and links get no answer', async () => {
    comment('facebook', 'c1', 'price 6500 hai', 'Page 1');
    comment('instagram', 'c2', '@bilal @hamza', 'x');
    comment('instagram', 'c3', 'Earn money http://spam.example price', 'y');
    await run({ now: at('12:30') });
    assert.equal(M.replies.length, 0);
    const box = await inbox();
    assert.equal(box.c1, undefined);
    assert.deepEqual([box.c2.status, box.c3.status], ['ignored', 'ignored']);
  });

  test('switched off: comments are collected, the owner answers by hand', async () => {
    await api('PATCH', '/api/autopilot/settings', { auto_reply: false });
    comment('instagram', 'c1', 'price?');
    await run({ now: at('12:30') });
    assert.equal(M.replies.length, 0);
    const list = (await api('GET', '/api/autopilot/comments')).data;
    assert.equal(list.items.length, 1);
    assert.match(list.items[0].suggested, /6,500/);
    const r = await api('POST', `/api/autopilot/comments/${list.items[0].id}/reply`, { text: 'Jee WhatsApp karein' });
    assert.equal(r.status, 200);
    assert.deepEqual(M.replies, [{ to: 'c1', text: 'Jee WhatsApp karein' }]);
    assert.equal((await api('POST', `/api/autopilot/comments/${list.items[0].id}/reply`, { text: 'again' })).status, 400);
  });

  test('comments from before the switch was turned on get no late automatic answer', async () => {
    await t.pool.query('update social_autopilot set reply_since = $1', [at('12:15')]);
    comment('instagram', 'c1', 'price?');
    await run({ now: at('12:30') });
    assert.equal(M.replies.length, 0);
    assert.equal((await inbox()).c1.status, 'review');
  });

  test('a reply Meta refuses is shown to the owner, not repeated', async () => {
    comment('instagram', 'c1', 'price?');
    M.fail.push({ path: '/replies', status: 403, code: 10, message: 'needs instagram_manage_comments' });
    await run({ now: at('12:30') });
    await run({ now: at('13:00') });
    assert.equal(M.replies.length, 0);
    const box = await inbox();
    assert.equal(box.c1.status, 'review');
    assert.match(box.c1.note, /instagram_manage_comments/);
  });
});

describe('report', () => {
  beforeEach(connect);

  test('at 10 in the evening one report with real numbers; what Meta does not give stays unknown', async () => {
    await shoe();
    await on({ slots: [{ time: '11:00', kind: 'product' }] });
    say(GOOD);
    await run({ now: at('09:05') });
    await run({ now: at('11:00') });
    await run({ now: at('22:00') });
    await run({ now: at('22:30') });
    const reports = await rows('select * from autopilot_reports');
    assert.equal(reports.length, 1);
    const r = reports[0].body;
    assert.equal(r.published, 1);
    assert.equal(r.failed, 0);
    assert.deepEqual(r.followers, { facebook: { now: 5000, change: null }, instagram: { now: 1200, change: null } });
    const tg = Object.fromEntries((await targets()).map((x) => [x.platform, x]));
    assert.deepEqual([tg.instagram.reach, tg.instagram.likes], [340, 7]);
    assert.deepEqual([tg.facebook.reach, tg.facebook.likes, tg.facebook.comments, tg.facebook.shares], [null, 9, 3, 1]);
    assert.match(r.advice, /Not enough/);
    assert.equal((await rows(`select 1 from admin_notifications where type = 'social_report'`)).length, 1);
    const st = (await api('GET', '/api/autopilot')).data;
    assert.equal(st.report.body.published, 1);
  });

  test('what worked best is shown first and leads the choice of the next pairs', async () => {
    const make = async (brand, likes, i) => {
      const s = await shoe({ brand, name: `${brand} ${i}`, model: `M${i}` });
      const [p] = await rows(`insert into autopilot_posts (kind, status, publish_at, hook, source, product_ids) values ('product', 'published', $1, 'x', 'autopilot', $2) returning id`, [at('11:00', `2026-12-2${i}`), [s.id]]);
      await t.pool.query(`insert into autopilot_targets (post_id, platform, account_id, status, likes, comments, published_at) select $1, 'instagram', id, 'published', $2, 0, $3 from social_accounts where platform = 'instagram'`, [p.id, likes, at('11:00', `2026-12-2${i}`)]);
    };
    for (let i = 0; i < 4; i++) await make('Nike', 4, i);
    for (let i = 4; i < 8; i++) await make('Puma', 40, i);
    const nike = await shoe({ brand: 'Nike', name: 'Nike Fresh', model: 'Fresh' });
    const puma = await shoe({ brand: 'Puma', name: 'Puma Fresh', model: 'Fresh' });
    await t.pool.query(`update products set created_at = now() + interval '1 day' where id = $1`, [nike.id]);
    await on({ slots: [{ time: '11:00', kind: 'product' }] });
    say(GOOD);
    await run({ now: at('09:05') });
    assert.equal(Number((await rows(`select product_ids from autopilot_posts where status = 'planned'`))[0].product_ids[0]), puma.id);
    await run({ now: at('22:00') });
    const [{ body }] = await rows('select body from autopilot_reports');
    assert.match(body.advice, /Puma/);
  });
});

test('the schedule starts the autopilot also while the other jobs are switched off', async () => {
  const { createServer } = await import('node:http');
  const seen = [];
  const site = createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; }).on('end', () => { seen.push(req.method === 'POST' ? JSON.parse(b).name : req.url); res.statusCode = 202; res.end(); });
  });
  await new Promise((r) => site.listen(0, r));
  const was = { url: process.env.URL, on: process.env.ENABLE_SCHEDULER };
  Object.assign(process.env, { URL: `http://localhost:${site.address().port}`, ENABLE_SCHEDULER: 'false' });
  try {
    const { default: cron } = await import('../../netlify/functions/cron.mjs');
    await cron();
    assert.deepEqual(seen, ['autopilot']);
  } finally {
    for (const [k, v] of [['URL', was.url], ['ENABLE_SCHEDULER', was.on]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    site.close();
  }
});
