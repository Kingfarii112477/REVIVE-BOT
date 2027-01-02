/**
 * Looks at a photo and describes it in numbers, on the phone itself: the photo is never uploaded.
 * The network is MobileNet V1 (Howard et al., Google, Apache License 2.0), trained on ImageNet. tools/shoe-eye/build.mjs packs
 * its weights into one small file. This is plain JavaScript without a library and runs in the browser and in Node.
 */
export const SIDE = 224;

/** The packed file: "EYE1", the size of the header, the header as JSON, then for each layer scales, offsets and int8 weights. */
export function unpack(buffer) {
  const head = new DataView(buffer);
  if (String.fromCharCode(...new Uint8Array(buffer, 0, 4)) !== 'EYE1') throw new Error('not a model file');
  const size = head.getUint32(4, true);
  const layers = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, size)));
  let at = 8 + size;
  return layers.map((l) => {
    const scale = new Float32Array(buffer.slice(at, at + l.out * 4)); at += l.out * 4;
    const bias = new Float32Array(buffer.slice(at, at + l.out * 4)); at += l.out * 4;
    const n = l.kind === 'deep' ? 9 * l.out : l.kind === 'point' ? l.in * l.out : 9 * l.in * l.out;
    const raw = new Int8Array(buffer, at, n); at += n;
    const w = new Float32Array(n); // the last index is always the output channel
    for (let i = 0; i < n; i++) w[i] = raw[i] * scale[i % l.out];
    return { ...l, w, bias };
  });
}

const relu6 = (a) => { for (let i = 0; i < a.length; i++) a[i] = a[i] < 0 ? 0 : a[i] > 6 ? 6 : a[i]; return a; };

/** 3x3 convolution over all channels: only the first layer. */
function first(x, side, l) {
  const to = Math.ceil(side / l.stride);
  const pad = l.stride === 2 ? 0 : 1;
  const out = new Float32Array(to * to * l.out);
  for (let y = 0; y < to; y++) for (let c = 0; c < to; c++) {
    const o = (y * to + c) * l.out;
    for (let k = 0; k < l.out; k++) out[o + k] = l.bias[k];
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
      const sy = y * l.stride + j - pad;
      const sx = c * l.stride + i - pad;
      if (sy < 0 || sx < 0 || sy >= side || sx >= side) continue;
      for (let ch = 0; ch < l.in; ch++) {
        const v = x[(sy * side + sx) * l.in + ch];
        const w = ((j * 3 + i) * l.in + ch) * l.out;
        for (let k = 0; k < l.out; k++) out[o + k] += v * l.w[w + k];
      }
    }
  }
  return { x: relu6(out), side: to };
}
/** 3x3, each channel by itself. */
function deep(x, side, l) {
  const to = Math.ceil(side / l.stride);
  const pad = l.stride === 2 ? 0 : 1;
  const n = l.out;
  const out = new Float32Array(to * to * n);
  for (let y = 0; y < to; y++) for (let c = 0; c < to; c++) {
    const o = (y * to + c) * n;
    for (let k = 0; k < n; k++) out[o + k] = l.bias[k];
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
      const sy = y * l.stride + j - pad;
      const sx = c * l.stride + i - pad;
      if (sy < 0 || sx < 0 || sy >= side || sx >= side) continue;
      const s = (sy * side + sx) * n;
      const w = (j * 3 + i) * n;
      for (let k = 0; k < n; k++) out[o + k] += x[s + k] * l.w[w + k];
    }
  }
  return { x: relu6(out), side: to };
}
/** 1x1 over all channels. Most inputs are 0 and cost nothing. */
function point(x, side, l) {
  const cells = side * side;
  const out = new Float32Array(cells * l.out);
  for (let c = 0; c < cells; c++) {
    const o = c * l.out;
    for (let k = 0; k < l.out; k++) out[o + k] = l.bias[k];
    for (let ch = 0; ch < l.in; ch++) {
      const v = x[c * l.in + ch];
      if (v === 0) continue;
      const w = ch * l.out;
      for (let k = 0; k < l.out; k++) out[o + k] += v * l.w[w + k];
    }
  }
  return { x: relu6(out), side };
}

/** pixels: RGBA of a SIDE x SIDE picture. Returns the last map: { x, side, channels }. */
export function look(net, pixels) {
  let x = new Float32Array(SIDE * SIDE * 3);
  for (let i = 0, j = 0; i < pixels.length; i += 4) { x[j++] = pixels[i] / 127.5 - 1; x[j++] = pixels[i + 1] / 127.5 - 1; x[j++] = pixels[i + 2] / 127.5 - 1; }
  let side = SIDE;
  let channels = 3;
  for (const l of net) {
    ({ x, side } = (l.kind === 'first' ? first : l.kind === 'deep' ? deep : point)(x, side, l));
    channels = l.out;
  }
  return { x, side, channels };
}
