import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shadow, square, stagePixels } from '../../web/src/lib/studio/stage.js';
import { cleanMask, place, twoLooks } from '../../web/src/lib/studio/mask.js';
import { zip } from '../../web/src/lib/studio/zip.js';
import { movePhoto, photoKey } from '../../web/src/lib/studio/groups.js';

const S = 100;
const mask = (...boxes) => {
  const m = new Float32Array(S * S);
  for (const [x, y, w, h, v] of boxes) for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) m[j * S + i] = v ?? 1;
  return m;
};
const grey = (v) => new Uint8ClampedArray(S * S).fill(v);

test('both shoes of a pair are kept, small bits of the background are dropped', () => {
  const r = cleanMask(mask([10, 40, 30, 20], [55, 40, 30, 20], [5, 90, 2, 2]), grey(120), S);
  assert.equal(r.alpha[50 * S + 20], 255);
  assert.equal(r.alpha[50 * S + 70], 255);
  assert.equal(r.alpha[91 * S + 6], 0);
  assert.deepEqual(r.box, { x: 10, y: 40, w: 75, h: 20 });
  assert.deepEqual(r.problems, []);
});

test('a dark inside of a shoe the model missed is filled; a gap that shows a bright table is not', () => {
  const holed = () => mask([20, 30, 50, 40], [40, 45, 6, 6, 0]);
  assert.equal(cleanMask(holed(), grey(15), S).alpha[47 * S + 42], 255);
  assert.equal(cleanMask(holed(), grey(200), S).alpha[47 * S + 42], 0);
});

test('a part of the shoe the model was unsure about stays in the picture', () => {
  const r = cleanMask(mask([20, 30, 50, 40], [40, 45, 8, 8, 0.3]), grey(150), S);
  assert.equal(r.alpha[49 * S + 44], 255);
  assert.deepEqual(r.problems, []);
});

test('when an unsure part lies at the edge of the shoe, the owner is asked to look', () => {
  const r = cleanMask(mask([20, 30, 50, 40], [20, 40, 14, 14, 0.3]), grey(150), S);
  assert.deepEqual(r.problems, ['unclear']);
});

test('two looks at a dark photo: what one of them missed is kept, and a large difference is shown to the owner', () => {
  const whole = mask([20, 30, 50, 40]);
  const toeless = mask([20, 30, 50, 40], [20, 60, 20, 10, 0]);
  const r = twoLooks(toeless, whole, grey(30), S);
  assert.equal(r.alpha[65 * S + 25], 255);
  assert.deepEqual(r.box, { x: 20, y: 30, w: 50, h: 40 });
  assert.deepEqual(r.problems, ['unclear']);
  assert.deepEqual(twoLooks(whole, whole, grey(30), S).problems, []);
  assert.deepEqual(twoLooks(mask(), whole, grey(30), S).problems, ['unclear']);
  assert.deepEqual(twoLooks(mask(), mask(), grey(30), S).problems, ['none']);
});

test('a photo without a shoe is refused, a shoe at the edge is marked as cut off, a tiny one as too far', () => {
  assert.deepEqual(cleanMask(mask([10, 10, 50, 50, 0.2]), grey(9), S).problems, ['none']);
  assert.deepEqual(cleanMask(mask([0, 30, 60, 30]), grey(9), S).problems, ['cut']);
  assert.deepEqual(cleanMask(mask([45, 45, 12, 8]), grey(9), S).problems, ['far']);
});

test('the shoe is centred on the floor, keeps its shape and fits the picture', () => {
  for (const [w, h] of [[2000, 900], [900, 2000], [400, 380]]) {
    const p = place({ w, h }, { width: 1536, height: 2048 });
    assert.ok(Math.abs(p.w / p.h - w / h) < 0.01);
    assert.ok(p.x >= 100 && p.x + p.w <= 1436 && p.y >= 150 && p.y + p.h <= 1900);
    assert.ok(Math.abs(p.x * 2 + p.w - 1536) <= 1);
  }
});

test('the square around the shoes always lies inside the picture', () => {
  for (const at of [{ x: 146, y: 900, w: 1244, h: 600 }, { x: 400, y: 200, w: 500, h: 1270 }, { x: 0, y: 1500, w: 300, h: 548 }]) {
    const r = square(at);
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.side <= 1536 && r.y + r.side <= 2048);
    assert.ok(r.x <= at.x && r.x + r.side >= at.x + at.w && r.y <= at.y && r.y + r.side >= at.y + at.h);
  }
});

test('the light falls on the floor around the shoes, and no part of the picture is fully black', () => {
  const [w, h] = [150, 200];
  const px = stagePixels({ x: 20, y: 90, w: 110, h: 54 }, { width: w, height: h });
  const at = (x, y) => px[(y * w + x) * 4];
  assert.ok(at(75, 150) > 120, 'bright under the shoes');
  assert.ok(at(75, 150) > at(75, 20) * 2.5, 'the wall stays dark');
  assert.ok(at(75, 150) > at(2, 197) * 3, 'the light ends before the corner');
  assert.ok(px.every((v) => v >= 14));
});

test('the shadow touches the shoe, falls to the right and in front, and fades out', () => {
  const [w, h] = [120, 120];
  const shoe = new Uint8Array(w * h);
  for (let y = 40; y < 70; y++) for (let x = 30; x < 70; x++) shoe[y * w + x] = 255;
  const s = shadow(shoe, w, h);
  const at = (x, y) => s[y * w + x];
  assert.ok(at(50, 70) > 0.6, 'dark right under the shoe');
  assert.ok(at(80, 74) > at(19, 74) * 1.5, 'reaches further on the right than on the left');
  assert.ok(at(50, 70) > at(50, 80) && at(50, 80) > at(50, 100));
  assert.ok(at(5, 5) < 0.01 && Math.max(...s) <= 1);
});

test('a shoe lying further back gets its own shadow instead of floating', () => {
  const [w, h] = [160, 120];
  const shoes = new Uint8Array(w * h);
  for (let y = 40; y < 90; y++) for (let x = 20; x < 60; x++) shoes[y * w + x] = 255;
  for (let y = 30; y < 55; y++) for (let x = 90; x < 130; x++) shoes[y * w + x] = 255;
  assert.ok(shadow(shoes, w, h)[56 * w + 110] > 0.5);
});

test('the download is a real zip: same names, same bytes', async () => {
  const files = [{ name: '001-a.jpg', data: new Uint8Array([1, 2, 3]) }, { name: '002-جوتا.jpg', data: new Uint8Array(5000).fill(7) }];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-'));
  fs.writeFileSync(path.join(dir, 'x.zip'), Buffer.from(await zip(files).arrayBuffer()));
  const out = execFileSync('python3', ['-c', `import zipfile,json;z=zipfile.ZipFile(${JSON.stringify(path.join(dir, 'x.zip'))});assert z.testzip() is None;print(json.dumps([[i.filename,i.file_size] for i in z.infolist()]))`]);
  assert.deepEqual(JSON.parse(out), [['001-a.jpg', 3], ['002-جوتا.jpg', 5000]]);
  fs.rmSync(dir, { recursive: true });
});

test('a photo moved to another product leaves the first one, and an empty product disappears', () => {
  const g = { products: [{ id: 1, photos: [{ index: 0, angle: 'pair' }] }, { id: 2, photos: [{ index: 1, angle: 'side' }] }], left: [2] };
  const a = movePhoto(g, 2, 1);
  assert.deepEqual(a.products[0].photos.map((p) => p.index), [0, 2]);
  assert.deepEqual(a.left, []);
  const b = movePhoto(a, 1, 'new');
  assert.deepEqual(b.products.map((p) => p.photos.map((x) => x.index)), [[0, 2], [1]]);
  const c = movePhoto(b, 1, null);
  assert.deepEqual(c.products.map((p) => p.id), [1]);
  assert.deepEqual(c.left, [1]);
});

test('the same photos give the same key in any order, other photos another key', async () => {
  const f = (s) => new Blob([s]);
  assert.equal(await photoKey([f('a'), f('b')]), await photoKey([f('b'), f('a')]));
  assert.notEqual(await photoKey([f('a')]), await photoKey([f('a'), f('b')]));
  assert.match(await photoKey([f('a')]), /^[0-9a-f]{64}$/);
});
