/** A picture from the AI is never used as a whole: only the place it was asked to change is taken, all other points stay the photo. */

const STEP = 4;
const CHANGED = 26;
const FAINT = 10; // counts only where it touches a clear change: the soft edge of a shadow
const LEAST = 0.0004;

/** Averages of STEP×STEP points: noise and grain disappear. */
function coarse(px, w, h) {
  const [gw, gh] = [Math.floor(w / STEP), Math.floor(h / STEP)];
  const out = new Float32Array(gw * gh * 3);
  for (let y = 0; y < gh * STEP; y++) {
    for (let x = 0; x < gw * STEP; x++) {
      const to = (Math.floor(y / STEP) * gw + Math.floor(x / STEP)) * 3;
      const from = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) out[to + k] += px[from + k] / (STEP * STEP);
    }
  }
  return { out, gw, gh };
}

/** Largest value within r cells. */
function spread(src, w, h, r) {
  const pass = (a, step, line, n, m) => {
    const out = new Float32Array(a.length);
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
      let v = 0;
      for (let d = Math.max(0, i - r); d <= Math.min(n - 1, i + r); d++) v = Math.max(v, a[j * line + d * step]);
      out[j * line + i * step] = v;
    }
    return out;
  };
  return pass(pass(src, 1, w, w, h), w, 1, h, w);
}

function soften(src, w, h) {
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    let n = 0;
    for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) { sum += src[j * w + i]; n++; }
    out[y * w + x] = sum / n;
  }
  return out;
}

/** before, after: RGBA of the same size. Returns { alpha: how much of the AI picture to take at each point (0..255), share: part of the picture that changed }. */
export function changedBy(before, after, w, h) {
  const a = coarse(before, w, h);
  const b = coarse(after, w, h);
  const { gw, gh } = a;
  const diff = new Float32Array(gw * gh);
  for (let i = 0; i < diff.length; i++) for (let k = 0; k < 3; k++) diff[i] = Math.max(diff[i], Math.abs(a.out[i * 3 + k] - b.out[i * 3 + k]));
  const on = new Float32Array(gw * gh);
  const seen = new Uint8Array(gw * gh);
  let changed = 0;
  for (let start = 0; start < diff.length; start++) {
    if (seen[start] || diff[start] <= CHANGED) continue;
    const area = [start];
    let clear = 0;
    seen[start] = 1;
    for (let at = 0; at < area.length; at++) {
      const i = area[at];
      const x = i % gw;
      if (diff[i] > CHANGED) clear++;
      for (const j of [x ? i - 1 : -1, x < gw - 1 ? i + 1 : -1, i - gw, i + gw]) if (diff[j] > FAINT && !seen[j]) { seen[j] = 1; area.push(j); }
    }
    if (clear < diff.length * LEAST) continue; // a few cells are chance
    area.forEach((i) => { on[i] = 1; });
    changed += area.length;
  }
  const grown = soften(soften(spread(on, gw, gh, 3), gw, gh), gw, gh);
  const alpha = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const gy = Math.min(gh - 1.001, Math.max(0, (y + 0.5) / STEP - 0.5));
    for (let x = 0; x < w; x++) {
      const gx = Math.min(gw - 1.001, Math.max(0, (x + 0.5) / STEP - 0.5));
      const [i, fx, fy] = [Math.floor(gy) * gw + Math.floor(gx), gx % 1, gy % 1];
      alpha[y * w + x] = 255 * ((grown[i] * (1 - fx) + grown[i + 1] * fx) * (1 - fy) + (grown[i + gw] * (1 - fx) + grown[i + gw + 1] * fx) * fy);
    }
  }
  return { alpha, share: changed / diff.length };
}
