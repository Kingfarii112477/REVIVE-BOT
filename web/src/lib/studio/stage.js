/** The black studio: wall, soft light on the floor, and the shadow under the shoes. Drawn from numbers, so every picture gets the same one. */
export const PICTURE = { width: 1536, height: 2048 };

/** RGBA pixels of the empty studio. */
export function stagePixels({ width, height } = PICTURE) {
  const px = new Uint8ClampedArray(width * height * 4);
  const horizon = height * 0.52;
  let seed = 7;
  for (let y = 0; y < height; y++) {
    const wall = Math.exp(-(((y - horizon) / (height * 0.17)) ** 2));
    const floor = Math.exp(-Math.max(0, y - horizon) / (height * 0.44));
    const t = 1 / (1 + Math.exp(-(y - horizon) / (height * 0.02)));
    for (let x = 0; x < width; x++) {
      const side = ((x - width / 2) / (width * 0.62)) ** 2;
      // A little grain, so the dark areas show no bands.
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const v = (12 + 26 * wall * Math.exp(-side)) * (1 - t) + (9 + 42 * floor * Math.exp(-side)) * t + ((seed >> 16) & 3) - 1.5;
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

/** points: [x, y] where the shoes touch the floor, on a w×h grid. Returns how dark (0..1) each place becomes. */
export function shadow(points, w, h) {
  const s = new Float32Array(w * h);
  for (const [x, y] of points) for (let j = Math.max(0, y - 2); j < Math.min(h, y + 4); j++) if (x >= 0 && x < w) s[j * w + x] = 1;
  const near = blur(s, w, h, 2);
  const wide = blur(s, w, h, 9);
  return near.map((v, i) => Math.min(0.92, v * 0.9 + wide[i] * 1.5));
}
