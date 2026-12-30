import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setupApp } from './helpers.js';

// Loaded after the test settings are in place.
let normalizeGroups;
let normalizeChecks;

describe('a close look at each photo', () => {
  // The second sheet shows the same photo with the half-turned one first, so its letters mean something else.
  const again = (answer) => ({ photos: answer.photos.map((p) => ({ ...p, standing: { A: 'C', B: 'D', C: 'A', D: 'B' }[p.standing] || p.standing })) });

  test('which way up, and what to put right; unknown advice is dropped and nothing is guessed', () => {
    const ways = { photos: [{ index: 0, standing: 'B' }, { index: 1, standing: 'A' }, { index: 2, standing: 'C' }, { index: 3, standing: 'D' }, { index: 4, standing: 'C' }, { index: 5, standing: 'none' }] };
    const c = normalizeChecks({ photos: [
      { index: 0, angle: 'front', laces: 'loose', fix: [{ what: 'hand', where: 'left' }, { what: 'hand', where: 'right' }, { what: 'repaint', where: 'both' }] },
      { index: 1, angle: 'side', laces: 'tied', fix: [{ what: 'tag', where: 'somewhere' }, 'laces', null] },
      { index: 2, angle: 'sole', laces: 'not_visible', fix: 'laces' },
      { index: 3, angle: 'back' }, { index: 4, angle: 'back' }, { index: 5, angle: 'magic' },
      { index: 0, angle: 'sole' }, { index: 99, angle: 'side' }, null,
    ] }, [ways, again(ways)], 7);
    assert.deepEqual(c.map((x) => x.turn), [90, 0, 0, 270, 180, 0, 0]); // a sole has no right way up
    assert.deepEqual(c.map((x) => x.fix), [[{ what: 'laces', where: 'both' }, { what: 'hand', where: 'both' }], [{ what: 'tag', where: 'both' }], [], [], [], [], []]);
    assert.deepEqual(c.map((x) => x.angle), ['front', 'side', 'sole', 'back', 'back', 'other', 'other']);
    assert.equal(normalizeChecks(null, [], 2).length, 2);
  });

  test('a photo is turned only when both opinions agree', () => {
    const photos = [0, 1, 2].map((index) => ({ index, angle: 'side', laces: 'tied', fix: [] }));
    const says = (...way) => ({ photos: way.map((standing, index) => ({ index, standing })) });
    assert.deepEqual(normalizeChecks({ photos }, [says('B', 'C', 'D'), again(says('B', 'A', 'none'))], 3).map((x) => x.turn), [90, 0, 0]);
    assert.deepEqual(normalizeChecks({ photos }, [says('B', 'C', 'D'), null], 3).map((x) => x.turn), [0, 0, 0]);
    // One of them saw it lying wrong: the owner is asked.
    const asked = (...o) => normalizeChecks({ photos }, o, 3).map((x) => x.fix.map((f) => f.what).join());
    assert.deepEqual(asked(says('B', 'C', 'D'), again(says('B', 'A', 'none'))), ['', 'turn', 'turn']);
    assert.deepEqual(asked(says('A', 'none', 'none'), again(says('none', 'none', 'A'))), ['', '', '']);
    // A model that always answers the first letter is caught.
    assert.deepEqual(asked(says('A', 'A', 'A'), says('A', 'A', 'A')), ['turn', 'turn', 'turn']);
    assert.deepEqual(asked(says('D', 'A', 'none'), null), ['turn', '', '']);
  });
});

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
    assert.deepEqual(g.products[1].photos, [{ index: 2, angle: 'other', toes: 'unknown', shoes: 'two', problem: 'none' }]);
  });

  test('the best photo comes first, but never a sole or one with something wrong', () => {
    const order = (cover, over = {}) => normalizeGroups({ products: [{ sure: true, cover, photos: [p(0, 'pair'), p(1, 'side'), { ...p(2, 'pair'), ...over }, p(3, 'sole')] }] }, 4).products[0].photos.map((x) => x.index);
    assert.deepEqual(order(2), [2, 0, 1, 3]);
    assert.deepEqual(order(1), [1, 0, 2, 3]);
    assert.deepEqual(order(3), [0, 2, 1, 3]);
    assert.deepEqual(order(2, { problem: 'cut_off' }), [0, 2, 1, 3]);
    assert.deepEqual(order(77), [0, 2, 1, 3]);
  });

  test('which way the toes point tells the left side from the right', () => {
    const g = normalizeGroups({ products: [{ sure: true, photos: [{ ...p(0), toes: 'left' }, { ...p(1), toes: 'up' }, { ...p(2, 'sole'), toes: 'right' }, { ...p(3, 'pair'), toes: 'right' }] }] }, 4);
    assert.deepEqual(Object.fromEntries(g.products[0].photos.map((x) => [x.index, x.toes])), { 0: 'left', 1: 'unknown', 2: 'unknown', 3: 'right' });
  });

  test('one shoe or two; anything unclear counts as two, so that nothing is joined by mistake', () => {
    const { products } = normalizeGroups({ products: [{ looks: '', cover: 0, sure: true, photos: [
      { index: 0, angle: 'sole', shoes: 'one', problem: 'none' },
      { index: 1, angle: 'side', problem: 'none' },
      { index: 2, angle: 'back', shoes: 'many', problem: 'none' }] }] }, 3);
    assert.deepEqual(Object.fromEntries(products[0].photos.map((x) => [x.index, x.shoes])), { 0: 'one', 1: 'two', 2: 'two' });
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
  ({ normalizeGroups, normalizeChecks } = await import('../src/services/studio.js'));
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
const AGAIN = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9, 9]);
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
  const sheets = (f, n) => { for (let i = 0; i < n; i++) for (const kind of ['sheets', 'again']) f.append(kind, new Blob([kind === 'again' ? AGAIN : JPEG], { type: 'image/jpeg' }), `${i}.jpg`); return f; };

  test('the close look takes a few photos at a time and saves nothing', async () => {
    // The answers depend on the question: three are asked at the same time.
    t.mocks.gemini.beforeRespond = (body) => {
      const second = JSON.stringify(body).includes(AGAIN.toString('base64'));
      t.mocks.gemini.script.push(json({ photos: [{ index: 1, angle: 'pair', laces: 'loose', standing: second ? 'A' : 'C', fix: [] }] }));
    };
    const r = await api('POST', '/api/ai/studio/check', sheets(form(2), 2), { form: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.photos, [{ angle: 'other', turn: 0, fix: [] }, { angle: 'pair', turn: 180, fix: [{ what: 'laces', where: 'both' }] }]);
    assert.equal((await api('POST', '/api/ai/studio/check', form(0), { form: true })).status, 400);
    assert.equal((await api('POST', '/api/ai/studio/check', sheets(form(2), 1), { form: true })).status, 400);
    assert.ok((await api('POST', '/api/ai/studio/check', sheets(form(9), 9), { form: true })).status >= 400);
    assert.equal((await fetch(`${t.base}/api/ai/studio/check`, { method: 'POST', body: form(1) })).status, 401);
  });

  describe('laces put right by the picture AI', () => {
    const quota = (remaining) => ({ addons_quota: [{ type: 'image_generation', used_by_request: 5, remaining, limit: 50 }] });
    const TASK = 'ab12';
    const start = (what = '["laces"]') => api('POST', '/api/ai/studio/fix', form(1, { what }), { form: true });
    const calls = (part) => t.mocks.graph.cloudinary.filter((c) => c.url.includes(part));

    test('the photo goes to Google\'s picture AI through Cloudinary, and only what was asked may change', async () => {
      t.mocks.graph.generate.push({ status: 202, body: { data: { task_id: TASK, status: 'pending' } } });
      const r = await start('["laces","hand"]');
      assert.equal(r.status, 202, JSON.stringify(r.body));
      assert.equal(r.body.task, TASK);
      const [call] = calls('/generate/testcloud/image_to_image');
      assert.equal(call.auth, `Basic ${Buffer.from('cld-key:cld-secret').toString('base64')}`);
      const body = JSON.parse(call.raw);
      assert.equal(body.model.id, 'nano-banana-2.1-edit');
      assert.equal(body.async, true);
      assert.equal(body.target.target_type, 'temporary');
      assert.match(body.reference_images[0].asset_id, /^asset\d+$/);
      assert.match(body.prompt, /laces/);
      assert.match(body.prompt, /hand/);
      assert.doesNotMatch(body.prompt, /price tag/);
      assert.match(body.prompt, /stains/);
    });

    test('the finished picture comes back with the credits left, and the copy at Cloudinary is deleted', async () => {
      t.mocks.graph.generate.push({ status: 202, body: { data: { task_id: TASK, status: 'pending' } } });
      const { body } = await start();
      const url = `/api/ai/studio/fix/${TASK}?ref=${encodeURIComponent(body.ref)}`;
      t.mocks.graph.generate.push({ status: 200, body: { data: { task_id: TASK, status: 'processing' } } });
      assert.deepEqual((await api('GET', url)).body, { status: 'working' });
      assert.equal(calls('/destroy').length, 0);
      t.mocks.graph.generate.push({ status: 200, body: { data: { task_id: TASK, status: 'completed', limits: quota(35), result: { assets: [{ format: 'jpeg', storage: { secure_url: `${t.mocks.graphUrl}/cld/out.jpg` } }] } } } });
      const done = await api('GET', url);
      assert.deepEqual(done.body, { status: 'done', image: `data:image/jpeg;base64,${Buffer.from('ai-picture').toString('base64')}`, credits: { left: 35, of: 50 } });
      assert.equal(calls('/destroy').length, 1);
    });

    test('a failed picture is said, and its copy is deleted too', async () => {
      t.mocks.graph.generate.push({ status: 202, body: { data: { task_id: TASK, status: 'pending' } } });
      const { body } = await start();
      t.mocks.graph.generate.push({ status: 200, body: { data: { task_id: TASK, status: 'failed' } } });
      assert.equal((await api('GET', `/api/ai/studio/fix/${TASK}?ref=${encodeURIComponent(body.ref)}`)).body.status, 'failed');
      assert.equal(calls('/destroy').length, 1);
    });

    test('used-up credits are explained; nothing stays at Cloudinary', async () => {
      t.mocks.graph.generate.push({ status: 429, body: { error: { code: 'MG_00602', message: 'quota' }, limits: quota(0) } });
      const r = await start();
      assert.equal(r.status, 429);
      assert.match(r.body.error, /credits are used up/i);
      assert.equal(calls('/destroy').length, 1);
    });

    test('dirt and wear are never painted over, and only studio copies can be deleted', async () => {
      for (const what of ['["dirt"]', '["position"]', '[]', '{nope', '"laces"']) assert.equal((await start(what)).status, 400, what);
      assert.equal(t.mocks.graph.cloudinary.length, 0);
      assert.equal((await api('GET', `/api/ai/studio/fix/${TASK}?ref=revive-pk/products/img1`)).status, 400);
      assert.equal((await api('GET', '/api/ai/studio/fix/..%2Fx?ref=1')).status, 400);
    });
  });

  describe('a picture from Google Flow is compared with the real photo', () => {
    const compare = (n = 2, fields = {}) => api('POST', '/api/ai/studio/compare', form(n, fields), { form: true });

    test('differences on the shoe are named; what was asked for is told to the AI', async () => {
      t.mocks.gemini.script.push(json({ same_pair: true, differences: ['The stain on the left toe is gone', '', 7] }));
      const r = await compare(2, { allowed: '["laces"]' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual(r.body, { same_pair: true, differences: ['The stain on the left toe is gone'] });
      const { contents } = t.mocks.gemini.requests.at(-1).body;
      assert.equal(contents[0].parts.filter((x) => x.inlineData).length, 2);
      assert.match(JSON.stringify(contents), /laces/);
    });

    test('an unclear answer never counts as the same pair', async () => {
      t.mocks.gemini.script.push(json({ differences: 'none' }));
      assert.deepEqual((await compare()).body, { same_pair: false, differences: [] });
    });

    test('it needs both pictures and a signed-in team member', async () => {
      assert.equal((await compare(1)).status, 400);
      assert.equal((await compare(2, { allowed: '["repaint"]' })).status, 400);
      assert.equal((await fetch(`${t.base}/api/ai/studio/compare`, { method: 'POST', body: form(2) })).status, 401);
    });
  });

  test('the shop logo on a photo is not taken for the brand of the shoe', async () => {
    t.mocks.gemini.script.push(json(ANALYSIS));
    await api('POST', '/api/ai/studio/draft', form(1, { key: KEY }), { form: true });
    assert.match(JSON.stringify(t.mocks.gemini.requests.at(-1).body), /REVIVE logo/);
  });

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
