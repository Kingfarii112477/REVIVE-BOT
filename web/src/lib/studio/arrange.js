/** How the shoes are put right in the picture: made level, brought together, equally large. Only their place changes, never the shoe. */

export const MAX_LEVEL = 9; // degrees: more is a slanted view, not a crooked photo
const GAP = 0.1; // of the width of the pair: a wider space between the shoes is made smaller
const GAP_LEFT = 0.05;
const SMALLEST = 0.75;
const SOLID = 128;

/** How far to turn (degrees, clockwise) so that the line the shoes stand on is level; 0 when that is not clear. solid: 0..255 on a w×h grid. */
export function tilt(solid, w, h) {
  const low = [];
  let sum = 0;
  let count = 0;
  for (let x = 0; x < w; x++) {
    let bottom = -1;
    for (let y = 0; y < h; y++) if (solid[y * w + x] > SOLID) { bottom = y; sum += x; count++; }
    if (bottom >= 0) low.push([x, bottom]);
  }
  if (low.length < 20) return 0;
  // The line under the shoes: a string pulled tight below them.
  const line = [];
  for (const p of low) {
    while (line.length > 1) {
      const [a, b] = line.slice(-2);
      if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < 0) break;
      line.pop();
    }
    line.push(p);
  }
  // They rest on the part of it below their middle.
  const middle = sum / count;
  const i = line.findIndex((p) => p[0] >= middle);
  if (i < 1) return 0;
  const [[x0, y0], [x1, y1]] = [line[i - 1], line[i]];
  if (x1 - x0 < (low.at(-1)[0] - low[0][0]) * 0.3) return 0;
  const deg = (-Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
  return Math.abs(deg) > MAX_LEVEL ? 0 : deg;
}

/** The empty space between two shoes when it is too wide: { at: from which column, cut: how many columns to take away }, else null. */
export function gapIn(solid, w, h) {
  const filled = Array.from({ length: w }, (_, x) => {
    let n = 0;
    for (let y = 0; y < h; y++) if (solid[y * w + x] > SOLID) n++;
    return n;
  });
  const first = filled.findIndex(Boolean);
  const last = filled.findLastIndex(Boolean);
  let best = null;
  for (let x = first, from = -1; x <= last; x++) {
    if (!filled[x] && from < 0) from = x;
    if (filled[x] && from >= 0) {
      if (!best || x - from > best.to - best.from) best = { from, to: x };
      from = -1;
    }
  }
  const width = last - first + 1;
  if (!best || best.to - best.from < width * GAP) return null;
  const total = (a, b) => filled.slice(a, b).reduce((s, n) => s + n, 0);
  const [left, right] = [total(first, best.from), total(best.to, last + 1)];
  if (Math.min(left, right) < Math.max(left, right) * 0.4) return null; // not two shoes
  // What stays is measured on the pair as it will be: 5% of (shoes + space).
  const space = best.to - best.from;
  const stays = Math.round(((width - space) * GAP_LEFT) / (1 - GAP_LEFT));
  return { at: best.from + Math.floor(stays / 2), cut: space - stays };
}

/** areas: how much of the picture the shoes cover in each photo of a pair. Returns how much smaller (1 = as it is) each one becomes. */
export function sameSize(areas) {
  const sorted = [...areas].sort((a, b) => a - b);
  const middle = Math.sqrt(sorted[Math.floor((sorted.length - 1) / 2)]);
  return areas.map((a) => {
    const k = middle / Math.sqrt(a);
    return k > 0.97 ? 1 : Math.max(SMALLEST, k);
  });
}
