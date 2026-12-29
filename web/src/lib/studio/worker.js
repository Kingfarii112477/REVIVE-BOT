/** Runs beside the page: finds the shoes in a photo and puts exactly those pixels on the black studio. Nothing leaves the browser. */
import * as ort from 'onnxruntime-web/wasm';
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import mjs from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import { cleanMask, contactLine, place, twoLooks } from './mask.js';
import { PICTURE, shadow, stagePixels } from './stage.js';

const MODEL = '/cutout/shoe-cutout-1.onnx';
const N = 1024;
const GRID = 4;
const DARK_CLOTH = 90;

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

let empty;
function studio() {
  if (!empty) {
    empty = new OffscreenCanvas(PICTURE.width, PICTURE.height);
    empty.getContext('2d').putImageData(new ImageData(stagePixels(), PICTURE.width, PICTURE.height), 0, 0);
  }
  return empty;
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

async function make(file) {
  let photo;
  try {
    photo = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(/hei[cf]/i.test(file.type + file.name) ? 'This browser cannot open HEIC. Set the camera to JPEG.' : 'This file could not be opened as a photo.');
  }
  const [, small] = canvas(N, N);
  small.drawImage(photo, 0, 0, N, N);
  const px = small.getImageData(0, 0, N, N).data;
  const grey = new Uint8ClampedArray(N * N);
  for (let i = 0; i < N * N; i++) grey[i] = px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11;
  const first = await look(px, (v) => v);
  let around = 0;
  let empties = 0;
  for (let i = 0; i < N * N; i++) if (first[i] < 0.1) { around += grey[i]; empties++; }
  // Brightened only for finding the shoe: the picture itself is made from the untouched photo.
  const { alpha, box, problems } = around / empties < DARK_CLOTH ? twoLooks(first, await look(px, Math.sqrt), grey, N) : cleanMask(first, grey, N);
  if (!box) throw new Error('No shoe found in this photo.');

  const [sx, sy] = [photo.width / N, photo.height / N];
  const from = { x: box.x * sx, y: box.y * sy, w: box.w * sx, h: box.h * sy };
  const at = place(from, PICTURE);
  if (Math.max(from.w, from.h) < 500 && !problems.includes('far')) problems.push('far');

  // The shoe exactly as photographed: only its size changes.
  const [cut, c] = canvas(at.w, at.h);
  c.drawImage(photo, from.x, from.y, from.w, from.h, 0, 0, at.w, at.h);
  const [shape, m] = canvas(N, N);
  const shapePx = new ImageData(N, N);
  for (let i = 0; i < N * N; i++) shapePx.data[i * 4 + 3] = alpha[i];
  m.putImageData(shapePx, 0, 0);
  c.globalCompositeOperation = 'destination-in';
  c.drawImage(shape, box.x, box.y, box.w, box.h, 0, 0, at.w, at.h);

  const [out, o] = canvas(PICTURE.width, PICTURE.height);
  o.drawImage(studio(), 0, 0);
  const [gw, gh] = [PICTURE.width / GRID, PICTURE.height / GRID];
  const line = contactLine(alpha, N, box);
  const points = [];
  for (let gx = Math.floor(at.x / GRID); gx < (at.x + at.w) / GRID; gx++) {
    const y = line[Math.min(N - 1, Math.round(box.x + ((gx * GRID - at.x) / at.w) * box.w))];
    if (y >= 0) points.push([gx, Math.round((at.y + ((y + 1 - box.y) / box.h) * at.h) / GRID)]);
  }
  const dark = shadow(points, gw, gh);
  const [below, b] = canvas(gw, gh);
  const darkPx = new ImageData(gw, gh);
  for (let i = 0; i < gw * gh; i++) darkPx.data[i * 4 + 3] = dark[i] * 255;
  b.putImageData(darkPx, 0, 0);
  o.drawImage(below, 0, 0, PICTURE.width, PICTURE.height);
  o.drawImage(cut, at.x, at.y);

  // A small square around the shoes, for the list on the page and for sorting.
  const side = Math.min(PICTURE.width, Math.max(at.w, at.h) * 1.06);
  const [thumb, t] = canvas(448, 448);
  const left = Math.max(0, Math.min(PICTURE.width - side, at.x + at.w / 2 - side / 2));
  t.drawImage(out, left, Math.max(0, at.y + at.h / 2 - side / 2), side, side, 0, 0, 448, 448);
  photo.close();
  return { picture: await jpeg(out, 0.92), thumb: await jpeg(thumb, 0.8), problems };
}

self.onmessage = async ({ data: { id, file } }) => {
  try {
    session ??= start();
    session = await session;
  } catch (err) {
    session = undefined;
    self.postMessage({ type: 'failed', id, error: err.message, fatal: true });
    return;
  }
  try {
    self.postMessage({ type: 'started' });
    self.postMessage({ type: 'done', id, ...(await make(file)) });
  } catch (err) {
    self.postMessage({ type: 'failed', id, error: err.message });
  }
};
