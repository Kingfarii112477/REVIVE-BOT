import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { APP_SECRET, setupApp } from './helpers.js';

let t;
let api;
before(async () => {
  t = await setupApp({
    extraEnv: (mocks) => ({
      META_APP_ID: '1234567890',
      CLOUDINARY_CLOUD_NAME: 'testcloud',
      CLOUDINARY_API_KEY: 'cld-key',
      CLOUDINARY_API_SECRET: 'cld-secret',
      CLOUDINARY_API_BASE: `${mocks.graphUrl}/cld`,
      CLOUDINARY_FOLDER: 'revive-pk/products',
    }),
  });
  await t.reset();
  api = await t.login();
});
after(async () => { await t.close(); });

const json = (obj) => [{ text: JSON.stringify(obj) }];
const proof = (token) => crypto.createHmac('sha256', APP_SECRET).update(token).digest('hex');
const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
const SHOE = (title, extra = {}) => ({
  is_footwear: true, title, brand: { value: 'Nike', confidence: 'high', evidence: 'logo' }, model: { value: 'Air Force 1', confidence: 'high', evidence: 'sole' },
  shoe_type: 'low-top sneaker', category: 'sneakers', gender_suggestion: 'unisex', primary_color: 'Black', colors: ['Black'],
  material: { value: 'leather', confidence: 'low', note: '' }, design_features: [], style: 'streetwear',
  condition: { summary: 'Light creasing', suggested_grade: 'A-grade', defects: ['light creasing'], confidence: 'medium' },
  selling_points: ['Classic look'], audience: ['students'], description: 'Clean pre-loved pair.', short_description: 'AF1 black.',
  marketing_description: 'Classic.', retail_copy: 'Get it.', wholesale_copy: 'Stock it.', tags: ['nike'], keywords: ['af1'], uncertain_notes: [],
  ...extra,
});

const CAPTION = 'Nike Air Force 1 black 🔥\nSize 42 | Price 6,500\n#sneakers #revivepk';
const calls = [];
let postsFail = false;
let base;
/** Facebook / Instagram Graph API stand-in. Every token-bearing call must carry the right appsecret_proof. */
function graphHandler(req, url) {
  const p = url.pathname.replace(/^\/v[\d.]+\//, '/');
  const q = Object.fromEntries(url.searchParams);
  if (p.startsWith('/cdn/')) return { body: Buffer.from(`jpeg-${p}`), type: 'image/jpeg' };
  if (!['/oauth/access_token', '/me/accounts', '/PAGE1/posts', '/IG1/media'].includes(p) && !/^\/(ph\d|IGM\d)$/.test(p)) return undefined;
  calls.push({ path: p, q });
  if (q.access_token && q.appsecret_proof !== proof(q.access_token)) return { status: 400, json: { error: { message: 'bad appsecret_proof' } } };
  if (p === '/oauth/access_token') {
    if (q.client_secret !== APP_SECRET || q.client_id !== '1234567890') return { status: 400, json: { error: { message: 'bad client' } } };
    if (q.code === 'good-code') return { access_token: 'short-user-token' };
    if (q.fb_exchange_token === 'short-user-token') return { access_token: 'long-user-token', expires_in: 5184000 };
    return { status: 400, json: { error: { message: 'Invalid verification code format.' } } };
  }
  if (p === '/me/accounts') {
    return { data: [{ id: 'PAGE1', name: 'Revive PK', access_token: 'page-token-1', instagram_business_account: { id: 'IG1', username: 'revive.pk' } }] };
  }
  if (q.access_token !== 'page-token-1') return { status: 401, json: { error: { message: 'bad page token' } } };
  if (p === '/PAGE1/posts') {
    if (postsFail) return { status: 400, json: { error: { message: 'Error validating access token: the session was invalidated' } } };
    return { data: [
      { id: 'PAGE1_1', message: CAPTION, created_time: ago(48), permalink_url: 'https://facebook.com/p/1',
        attachments: { data: [{ type: 'album', subattachments: { data: [
          { media_type: 'photo', media: { image: { src: `${base}/cdn/fb1-small.jpg` } }, target: { id: 'ph1' } },
          { media_type: 'photo', media: { image: { src: `${base}/cdn/fb2-small.jpg` } }, target: { id: 'ph2' } },
        ] } }] } },
      { id: 'PAGE1_2', message: 'Shop open on Sunday 11 to 8!', created_time: ago(6), permalink_url: 'https://facebook.com/p/2' },
      { id: 'PAGE1_OLD', message: 'Old post', created_time: ago(24 * 40),
        attachments: { data: [{ media_type: 'photo', media: { image: { src: `${base}/cdn/old.jpg` } }, target: { id: 'ph9' } }] } },
    ] };
  }
  if (/^\/ph\d$/.test(p)) return { images: [{ width: 320, source: `${base}/cdn/${p.slice(1)}-small.jpg` }, { width: 1080, source: `${base}/cdn/${p.slice(1)}-big.jpg` }] };
  if (p === '/IG1/media') {
    return { data: [
      { id: 'IGM3', caption: 'Our cat says hi', media_type: 'IMAGE', media_url: `${base}/cdn/cat.jpg`, permalink: 'https://instagram.com/p/3', timestamp: ago(12) },
      { id: 'IGM2', caption: 'Jordan 1 mid UK 8 - Rs 9000/-', media_type: 'VIDEO', media_url: `${base}/cdn/reel.mp4`, thumbnail_url: `${base}/cdn/reel-cover.jpg`, permalink: 'https://instagram.com/p/2', timestamp: ago(24) },
      { id: 'IGM1', caption: 'Nike Air Force 1 black 🔥 Size 42 | Price 6,500 #revive', media_type: 'CAROUSEL_ALBUM', permalink: 'https://instagram.com/p/1', timestamp: ago(47.8),
        children: { data: [{ id: 'IGC1', media_type: 'IMAGE', media_url: `${base}/cdn/ig1.jpg` }] } },
    ] };
  }
  if (p === '/IGM2') return { media_type: 'VIDEO', media_url: `${base}/cdn/reel.mp4`, thumbnail_url: `${base}/cdn/reel-cover.jpg` };
  if (p === '/IGM3') return { media_type: 'IMAGE', media_url: `${base}/cdn/cat.jpg` };
  return undefined;
}

describe('social media import', () => {
  test('connect: Facebook Login link, signed state, Page + Instagram stored with an encrypted token', async () => {
    base = t.mocks.graphUrl;
    t.mocks.graph.handler = graphHandler;
    const st = await api('GET', '/api/social/status');
    assert.equal(st.status, 200);
    assert.equal(st.data.configured, true);
    assert.equal(st.data.redirect_uri, `${t.base}/api/social/callback`);

    const c = await api('POST', '/api/social/connect');
    const url = new URL(c.data.url);
    assert.equal(url.origin + url.pathname.replace(/v[\d.]+/, 'V'), 'https://www.facebook.com/V/dialog/oauth');
    assert.equal(url.searchParams.get('client_id'), '1234567890');
    assert.equal(url.searchParams.get('redirect_uri'), `${t.base}/api/social/callback`);
    assert.match(url.searchParams.get('scope'), /pages_read_user_content.*instagram_basic/);
    const state = url.searchParams.get('state');

    // A forged state is refused.
    let r = await api.raw('GET', `/api/social/callback?code=good-code&state=forged`, undefined, {}, { redirect: 'manual' });
    assert.equal(r.status, 302);
    assert.match(decodeURIComponent(r.headers.get('location')).replace(/\+/g, ' '), /^\/social\?error=The connection link expired/);
    // The owner declined in Facebook.
    r = await api.raw('GET', `/api/social/callback?error=access_denied&error_description=Permissions+error`, undefined, {}, { redirect: 'manual' });
    assert.match(decodeURIComponent(r.headers.get('location')), /error=Permissions(\+| )error/);

    r = await api.raw('GET', `/api/social/callback?code=good-code&state=${encodeURIComponent(state)}`, undefined, {}, { redirect: 'manual' });
    assert.equal(r.status, 302);
    assert.equal(decodeURIComponent(r.headers.get('location')).replace(/\+/g, ' '), '/social?connected=Revive PK, @revive.pk');

    const { rows } = await t.pool.query('select platform, external_id, page_id, enabled, token_encrypted, import_since from social_accounts order by platform');
    assert.deepEqual(rows.map((x) => [x.platform, x.external_id, x.page_id, x.enabled]), [['facebook', 'PAGE1', 'PAGE1', true], ['instagram', 'IG1', 'PAGE1', true]]);
    for (const x of rows) {
      assert.ok(!x.token_encrypted.includes('page-token'), 'token is not stored in plain text');
      assert.ok(Math.abs(Date.now() - 30 * 86400000 - new Date(x.import_since).getTime()) < 60000, 'imports the last 30 days');
    }
    const st2 = await api('GET', '/api/social/status');
    assert.ok(!JSON.stringify(st2.data).includes('token'), 'the API never returns tokens');
    assert.equal(st2.data.accounts.length, 2);
  });

  test('sync: posts become draft products, cross-posts merge, non-shoe posts are skipped, old posts ignored', async () => {
    t.mocks.gemini.script.push(json(SHOE('Nike Air Force 1 Low Black')), json(SHOE('Jordan 1 Mid', { brand: { value: 'Jordan', confidence: 'high', evidence: 'logo' } })), json({ ...SHOE('A cat'), is_footwear: false }));
    const r = await api('POST', '/api/social/sync');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.fetched, 5, 'the 40-day-old post is not imported');
    assert.deepEqual([r.data.imported, r.data.merged, r.data.skipped], [2, 1, 1]);
    assert.equal(r.data.pending, 1);

    const posts = (await t.pool.query('select external_id, status, product_id, error from social_posts order by posted_at')).rows;
    const by = Object.fromEntries(posts.map((p) => [p.external_id, p]));
    assert.equal(by.PAGE1_1.status, 'imported');
    assert.equal(by.IGM1.status, 'merged');
    assert.equal(by.IGM1.product_id, by.PAGE1_1.product_id, 'the same post on Instagram joins the Facebook draft');
    assert.equal(by.IGM3.status, 'skipped');
    assert.match(by.IGM3.error, /no footwear/);
    assert.equal(by.PAGE1_2.status, 'pending');

    const af1 = (await api('GET', `/api/products/${by.PAGE1_1.product_id}`)).data;
    assert.equal(af1.is_draft, true);
    assert.equal(af1.active, false);
    assert.equal(af1.name, 'Nike Air Force 1 Low Black');
    assert.equal(Number(af1.price), 6500, 'price from the caption');
    assert.deepEqual(af1.sizes, ['42'], 'size from the caption');
    assert.equal(af1.quantity, 1);
    assert.equal(af1.images.length, 2, 'both album photos saved');
    assert.deepEqual(af1.source.from_caption, { price: true, sizes: true });
    assert.equal(af1.source.permalink, 'https://facebook.com/p/1');
    // The largest version of each Facebook photo is downloaded and sent to the AI.
    const geminiImgs = t.mocks.gemini.requests[0].body.contents[0].parts.filter((x) => x.inlineData);
    assert.deepEqual(geminiImgs.map((x) => Buffer.from(x.inlineData.data, 'base64').toString()), ['jpeg-/cdn/ph1-big.jpg', 'jpeg-/cdn/ph2-big.jpg']);
    assert.match(JSON.stringify(t.mocks.gemini.requests[0].body.contents[0].parts), /Post caption: Nike Air Force 1/);

    const jordan = (await api('GET', `/api/products/${by.IGM2.product_id}`)).data;
    assert.equal(jordan.is_draft, true);
    assert.equal(Number(jordan.price), 9000);
    assert.deepEqual(jordan.sizes, ['UK 8']);
    assert.equal(jordan.images.length, 1, 'the reel cover is the photo');
    assert.equal(jordan.videos.length, 1, 'the reel is saved as a product video');
    const videoUpload = t.mocks.graph.cloudinary.find((c) => c.url.endsWith('/video/upload'));
    assert.ok(videoUpload && videoUpload.raw.includes(`${base}/cdn/reel.mp4`), 'Cloudinary fetches the reel itself');

    // Drafts stay away from customers and the AI.
    const live = await api('GET', '/api/products');
    assert.equal(live.data.items.length, 0);
    const drafts = await api('GET', '/api/products?view=drafts');
    assert.equal(drafts.data.items.length, 2);
    const archived = await api('GET', '/api/products?view=archived');
    assert.equal(archived.data.items.length, 0, 'drafts are not listed as archived');
    const stats = await api('GET', '/api/inventory/stats');
    assert.equal(stats.data.drafts, 2);
    const { searchProducts } = await import('../src/services/products.js');
    assert.equal((await searchProducts({})).items.length, 0);

    // Next run: the post without photos is skipped, nothing is imported twice.
    const r2 = await api('POST', '/api/social/sync');
    assert.equal(r2.data.fetched, 0);
    assert.equal(r2.data.skipped, 1);
    assert.equal((await t.pool.query(`select status, error from social_posts where external_id = 'PAGE1_2'`)).rows[0].error, 'No photo or video in this post');
    assert.equal((await t.pool.query('select count(*)::int as n from products')).rows[0].n, 2);
  });

  test('publish: a draft needs price, size, stock and a photo; other ways to go live are blocked', async () => {
    const { rows } = await t.pool.query(`select id, name from products order by id`);
    const [af1, jordan] = rows;
    // Make the Jordan draft incomplete.
    await t.pool.query(`update products set price = null, sizes = '{}' where id = $1`, [jordan.id]);
    let r = await api('POST', `/api/products/${jordan.id}/publish`);
    assert.equal(r.status, 400);
    assert.match(r.data.error, /Add the price, size before publishing/);

    r = await api('PATCH', `/api/products/${jordan.id}`, { active: true });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /use Publish/);
    r = await api('POST', '/api/inventory/bulk', { action: 'update', ids: [Number(jordan.id)], patch: { active: true } });
    assert.equal((await t.pool.query('select active from products where id = $1', [jordan.id])).rows[0].active, false);

    r = await api('POST', `/api/products/${af1.id}/publish`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.is_draft, false);
    assert.equal(r.data.active, true);
    const { searchProducts } = await import('../src/services/products.js');
    assert.deepEqual((await searchProducts({})).items.map((p) => p.name), ['Nike Air Force 1 Low Black']);
    r = await api('POST', `/api/products/${af1.id}/publish`);
    assert.match(r.data.error, /not a draft/);
  });

  test('a broken token is shown on the account; retry, pause and disconnect work; only inventory staff can use it', async () => {
    postsFail = true;
    const r = await api('POST', '/api/social/sync');
    assert.equal(r.status, 200);
    let st = await api('GET', '/api/social/status');
    const fb = st.data.accounts.find((a) => a.platform === 'facebook');
    assert.match(fb.last_error, /session was invalidated/);
    postsFail = false;

    const skipped = (await t.pool.query(`select id from social_posts where external_id = 'IGM3'`)).rows[0];
    t.mocks.gemini.script.push(json({ ...SHOE('A cat'), is_footwear: false }));
    assert.equal((await api('POST', `/api/social/posts/${skipped.id}/retry`)).status, 200);
    const imported = (await t.pool.query(`select id from social_posts where external_id = 'PAGE1_1'`)).rows[0];
    assert.equal((await api('POST', `/api/social/posts/${imported.id}/retry`)).status, 400);

    assert.equal((await api('PATCH', `/api/social/accounts/${fb.id}`, { enabled: false })).status, 200);
    const list = await api('GET', '/api/social/posts?status=skipped');
    assert.ok(list.data.every((p) => p.status === 'skipped'));

    const hash = await bcrypt.hash('agent-password-123', 10);
    await t.pool.query(`insert into admin_users (email, name, password_hash, role, permissions) values ('agent@test.pk', 'Agent', $1, 'agent', '{customers}')`, [hash]);
    const agent = await t.login({ email: 'agent@test.pk', password: 'agent-password-123' });
    assert.equal((await agent('GET', '/api/social/status')).status, 403);

    assert.equal((await api('DELETE', `/api/social/accounts/${fb.id}`)).status, 200);
    st = await api('GET', '/api/social/status');
    assert.deepEqual(st.data.accounts.map((a) => a.platform), ['instagram']);
    assert.equal((await t.pool.query('select count(*)::int as n from products')).rows[0].n, 2, 'drafts and products stay');
  });
});
