// Packs MobileNet V1 for the shop's photo search (netlify/public/shop/eye).
// Usage: node tools/shoe-eye/build.mjs <folder with the weight files> <model.json> <out.bin>
// Source: https://storage.googleapis.com/tfjs-models/tfjs/mobilenet_v1_0.50_224/model.json (Apache License 2.0)
import fs from 'node:fs';
import path from 'node:path';

const [dir, model, out] = process.argv.slice(2);
const weights = {};
for (const g of JSON.parse(fs.readFileSync(model, 'utf8')).weightsManifest) {
  const bytes = Buffer.concat(g.paths.map((p) => fs.readFileSync(path.join(dir, p))));
  let at = 0;
  for (const w of g.weights) {
    const n = w.shape.reduce((a, b) => a * b, 1);
    if (w.dtype !== 'float32' || w.quantization) throw new Error(`unexpected weights: ${w.name}`);
    weights[w.name] = { shape: w.shape, data: new Float32Array(bytes.buffer.slice(bytes.byteOffset + at, bytes.byteOffset + at + n * 4)) };
    at += n * 4;
  }
}
const names = ['conv1', ...Array.from({ length: 13 }, (_, i) => [`conv_dw_${i + 1}`, `conv_pw_${i + 1}`]).flat()];
const halves = new Set([2, 4, 6, 12]); // the blocks that halve the picture
const header = [];
const parts = [];
for (const name of names) {
  const kind = name === 'conv1' ? 'first' : name.includes('_dw_') ? 'deep' : 'point';
  const w = weights[`${name}/${kind === 'deep' ? 'depthwise_kernel' : 'kernel'}`];
  const bn = (k) => weights[`${name}_bn/${k}`].data;
  const [gamma, beta, mean, variance] = [bn('gamma'), bn('beta'), bn('moving_mean'), bn('moving_variance')];
  const chans = gamma.length;
  const inputs = kind === 'deep' ? chans : w.shape[2];
  // The normalisation after each layer becomes part of its weights.
  const data = new Float32Array(w.data.length);
  const bias = new Float32Array(chans);
  const biggest = new Float32Array(chans);
  for (let i = 0; i < data.length; i++) {
    const c = i % chans;
    data[i] = w.data[i] * gamma[c] / Math.sqrt(variance[c] + 0.001);
    biggest[c] = Math.max(biggest[c], Math.abs(data[i]));
  }
  for (let c = 0; c < chans; c++) bias[c] = beta[c] - mean[c] * gamma[c] / Math.sqrt(variance[c] + 0.001);
  const scale = biggest.map((m) => (m || 1) / 127);
  const small = Int8Array.from(data, (v, i) => Math.round(v / scale[i % chans]));
  header.push({ kind, in: inputs, out: chans, stride: kind === 'first' || (kind === 'deep' && halves.has(Number(name.split('_').pop()))) ? 2 : 1 });
  parts.push(Buffer.from(scale.buffer), Buffer.from(bias.buffer), Buffer.from(small.buffer));
}
const head = Buffer.from(JSON.stringify(header));
const size = Buffer.alloc(4);
size.writeUInt32LE(head.length);
fs.writeFileSync(out, Buffer.concat([Buffer.from('EYE1'), size, head, ...parts]));
console.log(out, fs.statSync(out).size, 'bytes');
