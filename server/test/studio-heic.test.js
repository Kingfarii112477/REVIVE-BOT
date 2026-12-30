import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { decodeHeic, isHeic, isP3 } from '../../web/src/lib/studio/heic.js';

const load = (name) => new Uint8Array(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const require = createRequire(import.meta.url);
const lib = await require('libheif-js/libheif-wasm/libheif.js')({ wasmBinary: fs.readFileSync(require.resolve('libheif-js/libheif-wasm/libheif.wasm')) });
const colour = ({ data, width }, x, y) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 12);

test('a HEIC photo is known by its content, also with a wrong name or type', () => {
  assert.equal(isHeic(load('plain.heic')), true);
  assert.equal(isHeic(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array(20).fill(0)])), false);
  assert.equal(isHeic(new Uint8Array(3)), false);
  assert.equal(isHeic(new TextEncoder().encode('\0\0\0\x20ftypisom\0\0\x02\0isomiso2')), false); // a video
});

test('the photo comes out in its size and its real colours', async () => {
  const p = await decodeHeic(lib, load('plain.heic'));
  assert.deepEqual([p.width, p.height, p.colorSpace], [96, 64, 'srgb']);
  assert.ok(near(colour(p, 20, 30), [30, 30, 200, 255]), String(colour(p, 20, 30)));
  assert.ok(near(colour(p, 80, 30), [200, 30, 30, 255]));
});

test('a photo taken with the phone upright stands upright', async () => {
  const p = await decodeHeic(lib, load('turned.heic'));
  assert.deepEqual([p.width, p.height], [64, 96]);
  assert.ok(near(colour(p, 30, 15), [30, 30, 200, 255])); // the left side is now at the top
  assert.ok(near(colour(p, 30, 80), [200, 30, 30, 255]));
});

test('the wider colours of some phones are named, so red does not turn pale', async () => {
  const bytes = load('plain.heic');
  assert.equal(isP3(bytes), false);
  const at = Buffer.from(bytes).indexOf('colrnclx');
  bytes[at + 9] = 12; // colour primaries of Display P3
  assert.equal(isP3(bytes), true);
  assert.equal((await decodeHeic(lib, bytes)).colorSpace, 'display-p3');
  const name = [...'Display P3'].flatMap((c) => [0, c.charCodeAt(0)]);
  assert.equal(isP3(new Uint8Array([...new TextEncoder().encode('....colrprof....desc....mluc'), ...name, 0, 0])), true);
});

test('a broken file is refused', async () => {
  await assert.rejects(decodeHeic(lib, load('plain.heic').slice(0, 200)), /could not be opened/);
});
