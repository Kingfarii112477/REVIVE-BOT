import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setupApp } from './helpers.js';

// Loaded after the test settings are in place.
let normalizeGroups;

describe('photos sorted into pairs', () => {
  const p = (index, angle = 'side', problem = 'none') => ({ index, angle, problem });

  test('every photo ends up in one product or in the left-over list, never lost and never twice', () => {
    const g = normalizeGroups({
      products: [
        { sure: true, photos: [p(3, 'sole'), p(0, 'pair'), p(1, 'back')] },
        { sure: true, photos: [p(1, 'back'), p(4, 'front'), p(99, 'front')] },
        { sure: true, photos: [] },
      ],
    }, 6);
    assert.deepEqual(g.products.map((x) => x.photos.map((y) => y.index)), [[0, 1, 3], [4]]);
    assert.deepEqual(g.left, [2, 5]);
  });

  test('photos are put in the order customers see them: the pair first, the sole late', () => {
    const g = normalizeGroups({ products: [{ sure: true, photos: [p(0, 'sole'), p(1, 'top'), p(2, 'pair'), p(3, 'side')] }] }, 4);
    assert.deepEqual(g.products[0].photos.map((y) => y.angle), ['pair', 'side', 'top', 'sole']);
  });

  test('a photo claimed by two products makes both unsure, and unknown values become harmless', () => {
    const g = normalizeGroups({ products: [{ sure: true, photos: [p(0), p(1)] }, { sure: true, photos: [p(1), p(2, 'upside', 'magic')] }] }, 3);
    assert.deepEqual(g.products.map((x) => x.sure), [false, false]);
    assert.deepEqual(g.products[1].photos, [{ index: 2, angle: 'other', problem: 'none' }]);
  });

  test('an unreadable answer leaves all photos for the owner', () => {
    assert.deepEqual(normalizeGroups(null, 2), { products: [], left: [0, 1] });
  });
});

let t;
let api;
before(async () => {
  t = await setupApp({
    extraEnv: (mocks) => ({
      CLOUDINARY_CLOUD_NAME: 'testcloud', CLOUDINARY_API_KEY: 'cld-key', CLOUDINARY_API_SECRET: 'cld-secret',
      CLOUDINARY_API_BASE: `${mocks.graphUrl}/cld`, CLOUDINARY_FOLDER: 'revive-pk/products',
    }),
  });
  ({ normalizeGroups } = await import('../src/services/studio.js'));
});
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  const login = await t.login();
  api = async (method, path, body, { form: isForm } = {}) => {
    if (!isForm) { const r = await login(method, path, body); return { status: r.status, body: r.data }; }
    const r = await login.raw(method, path, body);
    return { status: r.status, body: await r.json() };
  };
});

const json = (obj) => [{ text: JSON.stringify(obj) }];
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const form = (n, fields = {}) => {
  const f = new FormData();
  for (let i = 0; i < n; i++) f.append('files', new Blob([JPEG], { type: 'image/jpeg' }), `${i}.jpg`);
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};
const guess = (value, confidence = 'high') => ({ value, confidence, evidence: 'logo' });
const ANALYSIS = {
  is_footwear: true, title: 'PUMA Softride – Red', brand: guess('PUMA'), model: guess('Softride', 'medium'), shoe_type: 'running shoe',
  category: 'running', gender_suggestion: 'men', primary_color: 'Red', colors: ['Red', 'Black'],
  material: { value: 'mesh', confidence: 'high', note: 'visual guess' }, design_features: [], style: 'sporty',
  condition: { summary: 'White marks on the inner side', suggested_grade: 'B-grade', defects: ['white stains'], confidence: 'high' },
  selling_points: ['Light'], audience: [], description: 'Red pair with white marks.', short_description: 'Red PUMA', marketing_description: 'x',
  retail_copy: 'x', wholesale_copy: 'x', tags: ['puma'], keywords: [], uncertain_notes: [], price: 9999, sizes: ['44'],
};
const KEY = 'a'.repeat(64);

describe('studio photos become drafts', () => {
  test('all photos go to the AI in one request, numbered in the order they were taken', async () => {
    t.mocks.gemini.script.push(json({ products: [{ sure: true, photos: [{ index: 0, angle: 'pair', problem: 'none' }, { index: 1, angle: 'back', problem: 'hand' }] }] }));
    const r = await api('POST', '/api/ai/studio/groups', form(3), { form: true });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.left, [2]);
    assert.equal(r.body.products[0].photos[1].problem, 'hand');
    const parts = t.mocks.gemini.requests.at(-1).body.contents[0].parts;
    assert.equal(parts.filter((x) => x.inlineData).length, 3);
    assert.ok(parts.some((x) => x.text === 'Photo 2:'));
  });

  test('the draft has no price and no size, is not live, and customers never see it', async () => {
    t.mocks.gemini.script.push(json(ANALYSIS));
    const r = await api('POST', '/api/ai/studio/draft', form(2, { key: KEY }), { form: true });
    assert.equal(r.status, 201);
    const p = r.body.product;
    assert.equal(p.is_draft, true);
    assert.equal(p.active, false);
    assert.equal(p.price, null);
    assert.deepEqual(p.sizes, []);
    assert.equal(p.brand, 'PUMA');
    assert.equal(p.condition_grade, 'B-grade');
    assert.match(p.condition_notes, /white stains/);
    assert.equal(p.source.platform, 'studio');
    const shop = await fetch(`${t.base}/api/shop/catalog`).then((x) => x.json());
    assert.ok(!JSON.stringify(shop).includes(p.sku));
    const publish = await api('POST', `/api/products/${p.id}/publish`);
    assert.equal(publish.status, 400);
    assert.match(publish.body.error, /price, size/);
  });

  test('photos the owner should look at again are kept with the draft', async () => {
    t.mocks.gemini.script.push(json(ANALYSIS));
    const check = ['Photo 2 (Back): Part of the shoe may be missing'];
    const r = await api('POST', '/api/ai/studio/draft', form(2, { key: KEY, check: JSON.stringify(check) }), { form: true });
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.product.source.check, check);
    const bad = await api('POST', '/api/ai/studio/draft', form(1, { key: 'b'.repeat(64), check: '{nope' }), { form: true });
    assert.equal(bad.status, 400);
  });

  test('sending the same pair again gives the first draft back instead of a second one', async () => {
    t.mocks.gemini.script.push(json(ANALYSIS));
    const a = await api('POST', '/api/ai/studio/draft', form(1, { key: KEY }), { form: true });
    const b = await api('POST', '/api/ai/studio/draft', form(1, { key: KEY }), { form: true });
    assert.equal(b.status, 200);
    assert.equal(b.body.existing, true);
    assert.equal(b.body.product.id, a.body.product.id);
    assert.equal((await t.pool.query('select count(*)::int as n from products')).rows[0].n, 1);
  });

  test('something that is not a shoe makes no product', async () => {
    t.mocks.gemini.script.push(json({ ...ANALYSIS, is_footwear: false }));
    const r = await api('POST', '/api/ai/studio/draft', form(1, { key: KEY }), { form: true });
    assert.equal(r.status, 422);
    assert.equal((await t.pool.query('select count(*)::int as n from products')).rows[0].n, 0);
  });

  test('photos are saved with their angle', async () => {
    t.mocks.gemini.script.push(json(ANALYSIS));
    const { body } = await api('POST', '/api/ai/studio/draft', form(1, { key: KEY }), { form: true });
    const r = await api('POST', `/api/products/${body.product.id}/images`, form(2, { angles: '["pair","sole"]' }), { form: true });
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.product.images.map((i) => i.angle), ['pair', 'sole']);
    const bad = await api('POST', `/api/products/${body.product.id}/images`, form(1, { angles: '["upside"]' }), { form: true });
    assert.equal(bad.status, 400);
  });

  test('the studio page is cut off from other sites so the browser can use all its power; other pages are as before', async () => {
    const studio = await fetch(`${t.base}/studio`);
    assert.equal(studio.headers.get('cross-origin-embedder-policy'), 'credentialless');
    assert.match(studio.headers.get('content-security-policy'), /script-src 'self' 'wasm-unsafe-eval'/);
    assert.equal((await fetch(`${t.base}/orders`)).headers.get('cross-origin-embedder-policy'), null);
  });
});
