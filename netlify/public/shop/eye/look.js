/**
 * What a shoe looks like in 253 small numbers: 128 for its shape and pattern (from the network), 125 for its colours.
 * Two photos are compared by these numbers alone. Used by the phone for the customer's photo and by the server for ours.
 */
import { look, SIDE } from './net.js';

const SHAPE = 128;
const COLOURS = 125;
export const WIDTH = SHAPE + COLOURS;
const COLOUR_COUNTS = 0.25; // colours depend on the light a photo was taken in, so the shape counts more

/** The file made by tools/shoe-eye/space.py: which 128 directions tell our shoes apart best. */
export function readSpace(buffer) {
  const f = new Float32Array(buffer, 0, 512 + COLOURS + SHAPE);
  return { mean: f.subarray(0, 512), colour: f.subarray(512, 512 + COLOURS), scale: f.subarray(512 + COLOURS), turn: new Int8Array(buffer, f.byteLength, 512 * SHAPE) };
}

const unit = (v) => {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
};
const bell = (x, middles, width) => middles.map((m) => Math.exp(-((x - m) ** 2) / (2 * width * width)));

/** pixels: RGBA of a 224 x 224 picture. */
export function describe(net, space, pixels) {
  const { x, side, channels } = look(net, pixels);
  const cells = side * side;
  // How much there is to see in each part: the shoe counts for the colours, the empty background does not.
  const weight = new Float32Array(cells);
  const pooled = new Float32Array(channels);
  for (let c = 0; c < cells; c++) {
    let e = 0;
    for (let k = 0; k < channels; k++) { const v = x[c * channels + k]; e += v * v; pooled[k] += v * v * v; }
    weight[c] = Math.sqrt(e);
  }
  const low = Math.min(...weight);
  const high = Math.max(...weight) - low || 1;
  for (let c = 0; c < cells; c++) weight[c] = (weight[c] - low) / high;

  const seen = unit(pooled.map((v) => Math.cbrt(v / cells)));
  const shape = new Float32Array(SHAPE);
  for (let i = 0; i < channels; i++) {
    const v = seen[i] - space.mean[i];
    for (let k = 0; k < SHAPE; k++) shape[k] += v * space.turn[i * SHAPE + k] * space.scale[k];
  }

  const hist = new Float32Array(COLOURS);
  for (let py = 0; py < SIDE; py += 3) for (let px = 0; px < SIDE; px += 3) {
    const w = weight[Math.min(6, Math.floor(py / 33)) * side + Math.min(6, Math.floor(px / 33))];
    if (!w) continue;
    const i = (py * SIDE + px) * 4;
    const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const light = bell((r + g + b) / 3, [20, 70, 125, 180, 235], 22);
    const red = bell(r - g, [-60, -20, 0, 20, 60], 12);
    const yellow = bell((r + g) / 2 - b, [-70, -25, 0, 25, 70], 14);
    for (let a = 0; a < 5; a++) for (let c = 0; c < 5; c++) { const v = w * light[a] * red[c]; for (let d = 0; d < 5; d++) hist[a * 25 + c * 5 + d] += v * yellow[d]; }
  }
  const total = hist.reduce((n, v) => n + v, 0) || 1;
  const colour = unit(hist.map((v, i) => Math.sqrt(v / total) - space.colour[i]));
  const out = new Int8Array(WIDTH);
  unit(shape).forEach((v, i) => { out[i] = Math.round(v * 127); });
  colour.forEach((v, i) => { out[SHAPE + i] = Math.round(v * 127); });
  return out;
}

/** 1 = the same picture, about 0 = nothing in common. Good for putting pairs in order; it is not a percentage of anything. */
export function alike(a, b, at = 0) {
  let shape = 0;
  let colour = 0;
  for (let i = 0; i < SHAPE; i++) shape += a[i] * b[at + i];
  for (let i = SHAPE; i < WIDTH; i++) colour += a[i] * b[at + i];
  return (shape + COLOUR_COUNTS * colour) / (127 * 127 * (1 + COLOUR_COUNTS));
}

/** All photos of the shop, as the server sends them: "LOOK", the size of the header, { skus, width }, then the numbers. */
export function readLooks(buffer) {
  const size = new DataView(buffer).getUint32(4, true);
  const { skus } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, size)));
  return { skus, looks: new Int8Array(buffer, 8 + size) };
}

/** Product IDs, closest first. A pair counts with its best photo. */
export function closest(mine, { skus, looks }) {
  const best = new Map();
  skus.forEach((sku, i) => {
    const s = alike(mine, looks, i * WIDTH);
    if (s > (best.get(sku) ?? -2)) best.set(sku, s);
  });
  return [...best].map(([sku, score]) => ({ sku, score })).sort((a, b) => b.score - a.score);
}
