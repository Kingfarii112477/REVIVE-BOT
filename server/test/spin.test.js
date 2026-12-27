// The 360° view: finding one turn in a video, and storing and showing the picture made from it.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cellOf, cropOf, findTurn, FRAMES, stepTimes } from '../../web/src/lib/spin.js';
import { setupApp } from './helpers.js';

describe('one turn out of a video', () => {
  // A thing with a front that stands out, seen as eight brightness values; `still` seconds before and after the turn.
  const film = ({ still = 1, turn = 12, turns = 1, noise = 0, length = still * 2 + turn * turns, n = 96 }) => {
    const times = Array.from({ length: n }, (_, i) => (length * i) / n);
    const looks = times.map((t) => {
      const a = Math.min(Math.max(t - still, 0), turn * turns) / turn * 2 * Math.PI;
      return Array.from({ length: 8 }, (_, k) => 100 + 60 * Math.cos(a + k) + 15 * Math.cos(2 * a + k) + noise * Math.sin(t * 977 + k * 31));
    });
    return [times, looks];
  };
  const about = (a, b) => assert.ok(Math.abs(a - b) <= 0.5, `${a} is not about ${b}`);
  test('starts when the pair starts to move and ends when it looks the same again', () => {
    const t = findTurn(...film({}));
    assert.equal(t.found, true);
    about(t.start, 1);
    about(t.end, 13);
  });
  test('grain of the camera is not taken for turning', () => {
    const t = findTurn(...film({ still: 2, noise: 3 }));
    assert.equal(t.found, true);
    about(t.start, 2);
    about(t.end, 14);
  });
  test('of two turns only the first is used', () => {
    const t = findTurn(...film({ still: 0, turn: 8, turns: 2 }));
    assert.equal(t.found, true);
    about(t.end - t.start, 8);
  });
  test('says so when there is no full turn, or nothing turns at all', () => {
    assert.equal(findTurn(...film({ still: 0, turn: 20, length: 10 })).found, false);
    assert.equal(findTurn(...film({ still: 5, turns: 0 })).found, false);
  });
  test('steps are even, without the end that repeats the start; reversed they begin at the same view', () => {
    const steps = stepTimes(2, 20);
    assert.equal(steps.length, FRAMES);
    assert.equal(steps[0], 2);
    assert.equal(steps[1], 2.5);
    assert.equal(steps.at(-1), 19.5);
    assert.deepEqual(stepTimes(2, 20, true).slice(0, 2), [2, 19.5]);
  });
  test('an upright video gives a square, a wide one at most 3:2, and the picture stays small enough for phones', () => {
    assert.deepEqual(cropOf(1080, 1920), { left: 0, top: 420, width: 1080, height: 1080 });
    assert.deepEqual(cropOf(1080, 1920, 1), { left: 0, top: 840, width: 1080, height: 1080 });
    assert.deepEqual(cropOf(1920, 1080), { left: 150, top: 0, width: 1620, height: 1080 });
    assert.deepEqual(cellOf(cropOf(1920, 1080)), { width: 600, height: 400 });
    assert.deepEqual(cellOf(cropOf(320, 240)), { width: 320, height: 240 });
  });
});

describe('360° view of a product', () => {
  let t;
  let api;
  let clearShopCache;
  before(async () => {
    t = await setupApp({ extraEnv: (m) => ({ CLOUDINARY_CLOUD_NAME: 'testcloud', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's3cret-cld', CLOUDINARY_API_BASE: `${m.graphUrl}/cld`, CLOUDINARY_FOLDER: 'revive-pk/products' }) });
    ({ clearShopCache } = await import('../src/services/shop.js'));
  });
  after(async () => { await t.close(); });
  beforeEach(async () => { await t.reset(); api = await t.login(); clearShopCache(); });

  /** A pair with a photo, so the shop shows it. */
  const add = async (sku) => {
    const { id } = (await api('POST', '/api/products', { sku, name: sku, sizes: ['42'], price: 5000, quantity: 1 })).data;
    await t.pool.query('insert into product_images (product_id, url) values ($1, $2)', [id, `https://cdn.example.com/${sku}.jpg`]);
    return id;
  };
  const send = async (id, over = {}, file = new Blob([Buffer.from('webp')], { type: 'image/webp' })) => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ frames: 36, cols: 6, width: 600, height: 600, ...over })) form.append(k, String(v));
    if (file) form.append('file', file, 'spin.webp');
    const r = await api.raw('POST', `/api/products/${id}/spin`, form);
    return { status: r.status, data: await r.json() };
  };
  const inShop = async (sku) => (await (await fetch(`${t.base}/api/shop/catalog`)).json()).products.find((p) => p.sku === sku);
  const destroyed = () => t.mocks.graph.cloudinary.filter((c) => c.url === '/cld/testcloud/image/destroy').map((c) => /name="public_id"\r\n\r\n([^\r]+)/.exec(c.raw)[1]);

  test('is stored, replaced and deleted; the shop shows it without the storage name', async () => {
    const id = await add('RV-1');
    await add('RV-2');
    assert.equal((await inShop('RV-1')).spin, null);
    const first = await send(id);
    assert.equal(first.status, 201, JSON.stringify(first.data));
    assert.match(t.mocks.graph.cloudinary.at(-1).raw, /revive-pk\/products\/spin/);
    assert.deepEqual((await inShop('RV-1')).spin, { url: first.data.spin.url, frames: 36, cols: 6, width: 600, height: 600 });
    assert.equal((await inShop('RV-2')).spin, null, 'other pairs stay as they are');

    const second = await send(id, { height: 400 });
    assert.deepEqual(destroyed(), [first.data.spin.public_id], 'the old picture is removed');
    assert.equal((await inShop('RV-1')).spin.height, 400);

    // Saving the product form does not touch it.
    assert.equal((await api('PATCH', `/api/products/${id}`, { color: 'Black' })).data.spin.url, second.data.spin.url);

    const gone = await api('DELETE', `/api/products/${id}/spin`);
    assert.equal(gone.data.spin, null);
    assert.deepEqual(destroyed(), [first.data.spin.public_id, second.data.spin.public_id]);
    assert.equal((await inShop('RV-1')).spin, null);
  });
  test('its picture goes away with the product', async () => {
    const [a, b] = [await add('SPIN-1'), await add('SPIN-2')];
    const names = [(await send(a)).data.spin.public_id, (await send(b)).data.spin.public_id];
    assert.equal((await api('DELETE', `/api/products/${a}`)).status, 200);
    assert.equal((await api('POST', '/api/inventory/bulk', { action: 'delete', ids: [Number(b)], confirm: 'DELETE' })).status, 200);
    assert.deepEqual(destroyed(), names);
  });
  test('wrong sizes, a missing picture, an unknown product and strangers are refused', async () => {
    const id = await add('RV-1');
    assert.equal((await send(id, { frames: 35 })).status, 400);
    assert.equal((await send(id, { width: 9000 })).status, 400);
    assert.equal((await send(id, {}, null)).status, 400);
    assert.equal((await send(id, {}, new Blob(['x'], { type: 'text/html' }))).status, 400);
    assert.equal((await send(999999)).status, 404);
    assert.equal(t.mocks.graph.cloudinary.length, 0, 'nothing was uploaded');
    assert.equal((await fetch(`${t.base}/api/products/${id}/spin`, { method: 'DELETE' })).status, 401);
  });
});
