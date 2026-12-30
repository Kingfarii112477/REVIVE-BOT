/** The studio: a dark wall, a floor, and one spotlight on the shoes. Drawn from numbers, so every picture gets the same light. */
export const PICTURE = { width: 1536, height: 1920 };
const HORIZON = 0.5;

/** Where the shop logo goes: top right, the same place and size on every photo, never on the shoes. */
export function logoBox({ width } = PICTURE) {
  const size = Math.round(width * 0.11);
  const y = Math.round(width * 0.04);
  return { x: width - y - size, y, size };
}

/** A square around the shoes, inside the picture: for the list on the page, for sorting and for the picture AI. */
export function square(at, { width, height } = PICTURE) {
  const side = Math.round(Math.min(width, Math.max(at.w, at.h) * 1.1));
  const within = (middle, size) => Math.round(Math.max(0, Math.min(size - side, middle - side / 2)));
  return { x: within(at.x + at.w / 2, width), y: within(at.y + at.h / 2, height), side };
}

/** RGBA pixels of the empty studio; the light is aimed at `at`, the place of the shoes. light: the middle of the spot on the floor and how deep it is (part of the height). */
export function stagePixels(at, { width, height } = PICTURE, light = { y: at.y + at.h * 0.88, deep: 0.19 }) {
  const px = new Uint8ClampedArray(width * height * 4);
  const middle = at.x + at.w / 2;
  let seed = 7;
  for (let y = 0; y < height; y++) {
    const t = 1 / (1 + Math.exp(-(y / height - HORIZON) / 0.02));
    const up = ((y / height - 0.42) / 0.3) ** 2;
    const down = (y - light.y) / height;
    for (let x = 0; x < width; x++) {
      const side = (x - middle) / width;
      const wall = 26 + 36 * Math.exp(-((side / 0.42) ** 2 + up));
      const r = Math.sqrt((side / 0.54) ** 2 + (down / light.deep) ** 2);
      const spot = (1 - 0.18 * Math.min(1, r * r)) / (1 + Math.exp((r - 1) / 0.1));
      const floor = 26 + 135 * spot + 14 * Math.exp(-((side / 0.6) ** 2 + (down / 0.3) ** 2));
      // A little grain, so the dark areas show no bands.
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const v = wall * (1 - t) + floor * t + ((seed >> 16) & 3) - 1.5;
      const i = (y * width + x) * 4;
      px[i] = v;
      px[i + 1] = v;
      px[i + 2] = v * 1.02;
      px[i + 3] = 255;
    }
  }
  return px;
}

/** Three quick averages look like a soft blur. */
function blur(src, w, h, r) {
  let a = src;
  for (let pass = 0; pass < 3; pass++) {
    for (const [n, m, step, line] of [[h, w, 1, w], [w, h, w, 1]]) {
      const out = new Float32Array(a.length);
      for (let j = 0; j < n; j++) {
        let sum = 0;
        for (let i = -r; i < m; i++) {
          if (i + r < m) sum += a[j * line + (i + r) * step];
          if (i - r - 1 >= 0) sum -= a[j * line + (i - r - 1) * step];
          if (i >= 0) out[j * line + i * step] = sum / (2 * r + 1);
        }
      }
      a = out;
    }
  }
  return a;
}

/**
 * The light comes from above, on the left behind the shoes: the shadow falls to the right and to the front.
 * shoes: how solid (0..255) the shoes are on a w×h grid. Returns how dark (0..1) each place becomes.
 */
export function shadow(shoes, w, h) {
  const touch = new Float32Array(w * h);
  const low = new Float32Array(w * h);
  const all = new Float32Array(w * h);
  for (let x = 0; x < w; x++) {
    let bottom = h - 1;
    while (bottom >= 0 && shoes[bottom * w + x] <= 128) bottom--;
    if (bottom < 0) continue;
    let top = 0;
    while (shoes[top * w + x] <= 128) top++;
    for (let y = Math.max(0, bottom - 1); y < Math.min(h, bottom + 3); y++) touch[y * w + x] = 1;
    // Each part of the shoe throws its shadow further away the higher it is.
    for (let up = 0; up <= Math.min(bottom - top, h * 0.215); up++) {
      const [sx, sy] = [Math.round(x + up * 0.34), Math.round(bottom + up * 0.2)];
      if (sx >= w - 1 || sy >= h - 1) break;
      for (const k of [0, 1, w, w + 1]) {
        if (up < h * 0.088) low[sy * w + sx + k] = 1;
        all[sy * w + sx + k] = 1;
      }
    }
  }
  const [edge, under, near, far] = [blur(touch, w, h, 2), blur(touch, w, h, 7), blur(low, w, h, 4), blur(all, w, h, 9)];
  return edge.map((v, i) => 1 - (1 - Math.min(0.9, v * 1.1)) * (1 - Math.min(0.6, under[i] * 1.6)) * (1 - 0.5 * near[i]) * (1 - 0.6 * far[i]));
}
