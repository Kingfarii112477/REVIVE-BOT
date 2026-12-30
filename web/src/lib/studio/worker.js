/** Runs beside the page: finds the shoes in a photo and puts exactly those pixels in the studio. This part works without the internet. */
import * as ort from 'onnxruntime-web/wasm';
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import mjs from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import { gapIn, tilt } from './arrange.js';
import { decodeHeic, isHeic } from './heic.js';
import { cleanMask, place, twoLooks } from './mask.js';
import { archSide, joinOrder, likeness, placeTwo, toesUp } from './pair.js';
import { LOST } from './take.js';
import { PICTURE, shadow, square, stagePixels } from './stage.js';

const MODEL = '/cutout/shoe-cutout-1.onnx';
const N = 1024;
const GRID = 4;
const DARK_CLOTH = 90;
const DARK_PHOTO = 80; // even the brightest places are darker than this
const AS_TAKEN = { turn: 0, level: false, gap: true, scale: 1 };

/** The model is 47 MB: kept in the browser after the first time. */
async function modelBytes(onProgress) {
  const store = await caches.open('studio').catch(() => null);
  const kept = await store?.match(MODEL);
  if (kept) return new Uint8Array(await kept.arrayBuffer());
  const res = await fetch(MODEL);
  if (!res.ok || /html/.test(res.headers.get('content-type') || '')) throw new Error('The studio file could not be loaded. Check your internet and open the page again.');
  const total = Number(res.headers.get('content-length')) || 47e6;
  const chunks = [];
  let got = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(Math.min(1, got / total));
  }
  const blob = new Blob(chunks);
  await store?.put(MODEL, new Response(blob)).catch(() => {}); // no room on the phone: it is loaded again next time
  return new Uint8Array(await blob.arrayBuffer());
}

let session;
async function start() {
  ort.env.wasm.wasmPaths = { wasm: new URL(wasm, self.location.origin).href, mjs: new URL(mjs, self.location.origin).href };
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  const bytes = await modelBytes((value) => self.postMessage({ type: 'loading', value }));
  return ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
}

const canvas = (w, h) => {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: w === N });
  ctx.imageSmoothingQuality = 'high';
  return [c, ctx];
};
const jpeg = (c, quality) => c.convertToBlob({ type: 'image/jpeg', quality });

/** How likely each point of the photo is a shoe. `light` changes the brightness (0..1) the model sees. */
async function look(px, light) {
  const level = Float32Array.from({ length: 256 }, (_, v) => light(v / 255) - 0.5);
  const input = new Float32Array(3 * N * N);
  for (let i = 0; i < N * N; i++) for (let k = 0; k < 3; k++) input[k * N * N + i] = level[px[i * 4 + k]];
  const answer = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, N, N]) });
  return answer[session.outputNames[0]].data;
}

let heif;
async function heicReader() {
  const [{ default: open }, { default: url }] = await Promise.all([import('libheif-js/libheif-wasm/libheif.js'), import('libheif-js/libheif-wasm/libheif.wasm?url')]);
  const res = await fetch(url);
  if (!res.ok) throw new Error('The reader for HEIC photos could not be loaded. Check your internet and try again.');
  return open({ wasmBinary: await res.arrayBuffer() });
}

/** { photo, readable }: readable is the same photo as JPEG when the browser cannot show the file itself. */
async function openPhoto(file) {
  const photo = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (photo) return { photo };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isHeic(bytes)) throw new Error('This file could not be opened as a photo.');
  heif ??= heicReader();
  heif.catch(() => { heif = undefined; });
  const { data, width, height, colorSpace } = await decodeHeic(await heif, bytes);
  const [c, ctx] = canvas(width, height);
  ctx.putImageData(new ImageData(data, width, height, { colorSpace }), 0, 0);
  const readable = await jpeg(c, 0.95);
  return { photo: c.transferToImageBitmap(), readable };
}

/** Finds the shoes: { shape: a canvas that is solid where the shoes are, problems }. */
async function find(photo) {
  const [, small] = canvas(N, N);
  small.drawImage(photo, 0, 0, N, N);
  const px = small.getImageData(0, 0, N, N).data;
  const grey = new Uint8ClampedArray(N * N);
  for (let i = 0; i < N * N; i++) grey[i] = px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11;
  const first = await look(px, (v) => v);
  let around = 0;
  let empties = 0;
  let bright = 0;
  for (let i = 0; i < N * N; i++) {
    if (first[i] < 0.1) { around += grey[i]; empties++; }
    if (grey[i] > DARK_PHOTO) bright++;
  }
  // Brightened only for finding the shoe: the picture itself is made from the untouched photo.
  const { alpha, box, problems } = around / empties < DARK_CLOTH ? twoLooks(first, await look(px, Math.sqrt), grey, N) : cleanMask(first, grey, N);
  if (!box) throw new Error('No shoe found in this photo.');
  if (Math.max((box.w * photo.width) / N, (box.h * photo.height) / N) < 500 && !problems.includes('far')) problems.push('far');
  if (bright < N * N * 0.01) problems.push('dark');
  const [shape, m] = canvas(N, N);
  const shapePx = new ImageData(N, N);
  for (let i = 0; i < N * N; i++) shapePx.data[i * 4 + 3] = alpha[i];
  m.putImageData(shapePx, 0, 0);
  return { shape, problems };
}

/** How the shoes of one photo stand after turning. size: of the photo. Returns the box around them and paint(image, w, h), which draws just that box in a new size. */
function pose(size, shape, turn, { level = false, gap = false } = {}) {
  /** Draws the photo (or its shape, which has the same size) turned by deg, so that the point x, y of the turned photo lands at 0, 0. */
  const frame = (deg) => {
    const a = (deg * Math.PI) / 180;
    const [c, s] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
    const [w, h] = [size.width * c + size.height * s, size.width * s + size.height * c];
    const draw = (ctx, image, k, x = 0, y = 0) => {
      ctx.save();
      ctx.translate((w / 2 - x) * k, (h / 2 - y) * k);
      ctx.rotate(a);
      ctx.drawImage(image, (-size.width * k) / 2, (-size.height * k) / 2, size.width * k, size.height * k);
      ctx.restore();
    };
    return { w, h, draw };
  };
  const outline = (f) => {
    const s = N / Math.max(f.w, f.h);
    const [w, h] = [Math.ceil(f.w * s), Math.ceil(f.h * s)];
    const [, ctx] = canvas(w, h);
    f.draw(ctx, shape, s);
    const px = ctx.getImageData(0, 0, w, h).data;
    return { s, w, h, solid: Uint8Array.from({ length: w * h }, (_, i) => px[i * 4 + 3]) };
  };
  let f = frame(turn);
  let o = outline(f);
  const lean = level ? tilt(o.solid, o.w, o.h) : 0;
  if (Math.abs(lean) >= 1.5) { f = frame(turn + lean); o = outline(f); }

  let [x0, y0, x1, y1, area] = [o.w, o.h, 0, 0, 0];
  for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) {
    const v = o.solid[y * o.w + x];
    if (v > 24) { x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); }
    if (v > 128) area++;
  }
  const space = gap ? gapIn(o.solid, o.w, o.h) : null;
  const cutOut = (space?.cut || 0) / o.s;
  const box = { x: x0 / o.s, y: y0 / o.s, w: (x1 - x0) / o.s - cutOut, h: (y1 - y0) / o.s };
  // The shoes exactly as photographed: only their size and place change.
  const paint = (image, width, height) => {
    const k = width / box.w;
    const [whole, ctx] = canvas(width, height);
    if (!space) { f.draw(ctx, image, k, box.x, box.y); return [whole, ctx]; }
    const edge = Math.round((space.at / o.s - box.x) * k);
    for (const [from, part, skip] of [[0, edge, 0], [edge, width - edge, cutOut]]) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(from, 0, part, height);
      ctx.clip();
      f.draw(ctx, image, k, box.x + skip, box.y);
      ctx.restore();
    }
    return [whole, ctx];
  };
  return { box, area: area / o.s ** 2, outline: o, paint };
}

/** Just the shoes, everything around them empty: { at, cut, mask }. */
function cutOutAt(p, photo, shape, at) {
  const [cut, c] = p.paint(photo, at.w, at.h);
  const [mask] = p.paint(shape, at.w, at.h);
  c.globalCompositeOperation = 'destination-in';
  c.drawImage(mask, 0, 0);
  return { at, cut, mask };
}

/** Floor, light, shadows and then the shoes; parts: from the back to the front. */
async function picture(parts, light) {
  const [x, y] = [Math.min(...parts.map((p) => p.at.x)), Math.min(...parts.map((p) => p.at.y))];
  const at = { x, y, w: Math.max(...parts.map((p) => p.at.x + p.at.w)) - x, h: Math.max(...parts.map((p) => p.at.y + p.at.h)) - y };
  const [out, ctx] = canvas(PICTURE.width, PICTURE.height);
  ctx.putImageData(new ImageData(stagePixels(at, PICTURE, light), PICTURE.width, PICTURE.height), 0, 0);
  const [gw, gh] = [PICTURE.width / GRID, PICTURE.height / GRID];
  for (const part of parts) {
    const [, g] = canvas(gw, gh);
    g.drawImage(part.mask, part.at.x / GRID, part.at.y / GRID, part.at.w / GRID, part.at.h / GRID);
    const solid = g.getImageData(0, 0, gw, gh).data;
    const dark = shadow(Uint8Array.from({ length: gw * gh }, (_, i) => solid[i * 4 + 3]), gw, gh);
    const [below, b] = canvas(gw, gh);
    const darkPx = new ImageData(gw, gh);
    for (let i = 0; i < gw * gh; i++) darkPx.data[i * 4 + 3] = dark[i] * 255;
    b.putImageData(darkPx, 0, 0);
    ctx.drawImage(below, 0, 0, PICTURE.width, PICTURE.height);
  }
  for (const part of parts) ctx.drawImage(part.cut, part.at.x, part.at.y);

  const r = square(at, PICTURE);
  const [thumb, t] = canvas(448, 448);
  t.drawImage(out, r.x, r.y, r.side, r.side, 0, 0, 448, 448);
  return { picture: await jpeg(out, 0.92), thumb: await jpeg(thumb, 0.8), at };
}

/** Puts the shoes in the studio. arrange: { turn: quarter turns in degrees, level: make the soles level, gap: bring two shoes together, scale }. */
async function stage(photo, shape, { turn, level, gap, scale }) {
  const p = pose(photo, shape, turn, { level, gap });
  const at = place(p.box, PICTURE, scale);
  const part = cutOutAt(p, photo, shape, at);
  return { ...(await picture([part])), sheet: await jpeg(fourWays(part.cut, 0), 0.8), again: await jpeg(fourWays(part.cut, 2), 0.8), size: { width: photo.width, height: photo.height }, area: (p.area * (at.w / p.box.w) ** 2) / scale ** 2 };
}

/** Left and right shoe from two photos in one picture. two: [{ file, shape, size, turn }], swap: the other way round, over: soles upside down, sure: the owner says they are two shoes. */
async function stagePair({ kind, two, swap, over, sure }) {
  const shoes = [];
  for (const { shape: blob, size, turn } of two) {
    const shape = await createImageBitmap(blob);
    let p = pose(size, shape, turn, { level: ['side', 'front', 'back'].includes(kind) });
    if (['sole', 'top'].includes(kind)) {
      const o = p.outline;
      // From above the shoes stand as in front of you: toes towards you.
      p = pose(size, shape, turn + toesUp(o.solid, o.w, o.h) + ((kind === 'top') !== !!over ? 180 : 0));
    }
    shoes.push({ shape, pose: p, arch: ['sole', 'top'].includes(kind) ? archSide(p.outline.solid, p.outline.w, p.outline.h) : null });
  }
  const sizes = placeTwo(kind, shoes[0].pose.box, shoes[1].pose.box, PICTURE);
  const cuts = [];
  for (const [n, shoe] of shoes.entries()) {
    const { photo } = await openPhoto(two[n].file); // one after the other: two large photos at once are too much for some phones
    cuts.push(cutOutAt(shoe.pose, photo, shoe.shape, sizes[n]));
    photo.close();
  }
  const [w, h] = [96, 240];
  const small = ({ cut }) => { const [, ctx] = canvas(w, h); ctx.drawImage(cut, 0, 0, w, h); return ctx.getImageData(0, 0, w, h).data; };
  // Seen from the side the shoes point different ways: there the direction of the toes was compared before.
  const order = joinOrder(shoes[0].arch, shoes[1].arch, kind === 'side' ? null : likeness(...cuts.map(small), w, h));
  if (order === 'same shoe' && !sure) throw new Error('These two photos seem to show the same shoe, so they were not joined.');
  const sorted = [0, 1];
  if ((order === 'turned round') !== !!swap) sorted.reverse();
  const places = placeTwo(kind, shoes[sorted[0]].pose.box, shoes[sorted[1]].pose.box, PICTURE);
  const parts = sorted.map((n, i) => ({ ...cuts[n], at: places[i] }));
  const [a, b] = places.map((p) => p.y + p.h);
  return picture(parts, kind === 'side' ? { y: (a + b) / 2 + 60, deep: 0.23 } : undefined);
}

/** The shoes four times, each turned a quarter further, beginning with first quarter turns: the AI says which one stands. Without floor and shadow, which would give a wrong answer away. */
function fourWays(cut, first) {
  const size = 380;
  const [sheet, ctx] = canvas(size * 2 + 20, size * 2 + 20);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  const k = (size * 0.94) / Math.max(cut.width, cut.height);
  ['A', 'B', 'C', 'D'].forEach((name, i) => {
    const [x, y] = [(i % 2) * (size + 20), Math.floor(i / 2) * (size + 20)];
    ctx.fillStyle = '#1c1c1e';
    ctx.fillRect(x, y, size, size);
    ctx.save();
    ctx.translate(x + size / 2, y + size / 2);
    ctx.rotate(((i + first) * Math.PI) / 2);
    ctx.drawImage(cut, (-cut.width * k) / 2, (-cut.height * k) / 2, cut.width * k, cut.height * k);
    ctx.restore();
    ctx.fillStyle = '#fff';
    ctx.fillRect(x, y, 44, 48);
    ctx.fillStyle = '#000';
    ctx.font = 'bold 38px sans-serif';
    ctx.fillText(name, x + 8, y + 38);
  });
  return sheet;
}

/** job: { file } for a new photo; with { shape, arrange } the shoes were found before and are only placed anew; with { pair } two of those become one picture. */
async function make({ file, shape: known, arrange, pair }) {
  if (pair) return stagePair(pair);
  const { photo, readable } = await openPhoto(file);
  try {
    if (known) return await stage(photo, await createImageBitmap(known), arrange);
    const { shape, problems } = await find(photo);
    return { ...(await stage(photo, shape, AS_TAKEN)), problems, readable, shape: await shape.convertToBlob({ type: 'image/png' }) };
  } finally {
    photo.close();
  }
}

self.onmessage = async ({ data: { id, ...job } }) => {
  try {
    if (!job.shape && !job.pair) { session ??= start(); session = await session; }
  } catch (err) {
    session = undefined;
    self.postMessage({ type: 'failed', id, error: err.message, fatal: true });
    return;
  }
  try {
    self.postMessage({ type: 'started' });
    self.postMessage({ type: 'done', id, ...(await make(job)) });
  } catch (err) {
    self.postMessage({ type: 'failed', id, error: err.name === 'NotReadableError' ? LOST : err.message });
  }
};
