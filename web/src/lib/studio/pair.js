/** Left and right shoe, each photographed alone, become one picture. Only their place, turn and size change; no shoe is mirrored or copied. */

const SOLID = 128;
/** Views that can be joined. A pair seen at an angle is treated as a side view when just one shoe is on it. */
export const kindOf = (angle) => ({ sole: 'sole', top: 'top', side: 'side', pair: 'side', front: 'front', back: 'back' })[angle];

/** How far to turn (degrees, clockwise) so that the toes of a sole or a shoe seen from above point up. The broad end is the front: the picture AI often takes the heel for it. */
export function toesUp(solid, w, h) {
  let [n, mx, my] = [0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (solid[y * w + x] > SOLID) { n++; mx += x; my += y; }
  mx /= n;
  my /= n;
  let [xx, yy, xy] = [0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (solid[y * w + x] > SOLID) { xx += (x - mx) ** 2; yy += (y - my) ** 2; xy += (x - mx) * (y - my); }
  const along = 0.5 * Math.atan2(2 * xy, xx - yy); // the long axis of the shoe
  let [ux, uy] = [Math.cos(along), Math.sin(along)];
  let [min, max] = [Infinity, -Infinity];
  const at = (x, y) => (x - mx) * ux + (y - my) * uy;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (solid[y * w + x] > SOLID) { min = Math.min(min, at(x, y)); max = Math.max(max, at(x, y)); }
  let front = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (solid[y * w + x] > SOLID) front += at(x, y) > (min + max) / 2 ? 1 : -1;
  if (front < 0) [ux, uy] = [-ux, -uy];
  const deg = -90 - (Math.atan2(uy, ux) * 180) / Math.PI;
  return deg <= -180 ? deg + 360 : deg;
}

/** On which side of an upright sole the hollow of the arch is: 'left', 'right' or null when that is not clear. */
export function archSide(solid, w, h) {
  const rows = [];
  for (let y = 0; y < h; y++) {
    let [l, r] = [-1, -1];
    for (let x = 0; x < w; x++) if (solid[y * w + x] > SOLID) { if (l < 0) l = x; r = x; }
    if (l >= 0) rows.push({ y, l, r });
  }
  /** How deep the outline goes in behind a string pulled tight along it. */
  const hollow = (out) => {
    const line = [];
    for (const p of rows.map((row) => [row.y, out(row)])) {
      while (line.length > 1) {
        const [a, b] = line.slice(-2);
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < 0) break;
        line.pop();
      }
      line.push(p);
    }
    let deepest = 0;
    let i = 0;
    for (const row of rows) {
      while (i < line.length - 2 && line[i + 1][0] < row.y) i++;
      const [a, b] = [line[i], line[i + 1]];
      deepest = Math.max(deepest, a[1] + ((b[1] - a[1]) * (row.y - a[0])) / (b[0] - a[0]) - out(row));
    }
    return deepest;
  };
  if (rows.length < 20) return null;
  const [left, right] = [hollow((row) => -row.l), hollow((row) => row.r)];
  const width = Math.max(...rows.map((row) => row.r - row.l));
  if (Math.abs(left - right) < width * 0.04) return null;
  return left > right ? 'left' : 'right';
}

/** a, b: RGBA pixels of the two upright shoes in the same size. A left and a right shoe are 'mirrored'; one shoe photographed twice is the 'same'; null when both would fit. */
export function likeness(a, b, w, h) {
  const grey = (px, i) => px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11;
  const fit = (mirror) => {
    let [n, sa, sb, aa, bb, ab] = [0, 0, 0, 0, 0, 0];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const [i, j] = [y * w + x, y * w + (mirror ? w - 1 - x : x)];
      if (a[i * 4 + 3] <= SOLID || b[j * 4 + 3] <= SOLID) continue;
      const [u, v] = [grey(a, i), grey(b, j)];
      n++; sa += u; sb += v; aa += u * u; bb += v * v; ab += u * v;
    }
    const spread = Math.sqrt((n * aa - sa * sa) * (n * bb - sb * sb));
    return spread > 0 ? (n * ab - sa * sb) / spread : 0;
  };
  const more = fit(true) - fit(false);
  return Math.abs(more) < 0.08 ? null : more > 0 ? 'mirrored' : 'same';
}

/** first, second: arch side of the two shoes; like: see likeness. In a real pair the arches face each other. */
export function joinOrder(first, second, like = null) {
  if (like === 'same') return 'same shoe';
  if (first && first === second) return like === 'mirrored' ? 'as is' : 'same shoe';
  return first === 'left' || second === 'right' ? 'turned round' : 'as is';
}

/** Where the two shoes stand: [left, right], and for side views [behind, in front]. a, b: their size in the photo. */
export function placeTwo(kind, a, b, { width, height }) {
  if (kind === 'side') {
    const space = height * 0.012;
    const w = Math.min(width * 0.69, Math.max(width * 0.56, (height * 0.255 * b.w) / b.h), (height * 0.66 - space) / (a.h / a.w + b.h / b.w));
    const [ha, hb] = [(a.h / a.w) * w, (b.h / b.w) * w];
    const floor = Math.max(height * 0.8, height * 0.54 + space + hb); // low shoes stay whole in the square cards of the shop
    const x = Math.round((width - w) / 2);
    const y = Math.round(floor - hb);
    return [{ x, y: Math.floor(y - space - ha), w: Math.round(w), h: Math.round(ha) }, { x, y, w: Math.round(w), h: Math.round(hb) }];
  }
  const [ra, rb] = [a.w / a.h, b.w / b.h];
  const h = Math.min(height * 0.64, (width * 0.82) / ((ra + rb) * 1.06));
  const space = (ra + rb) * h * 0.06;
  const floor = Math.max(height * 0.72, height * 0.52 + h * 0.5);
  const x = (width - (ra + rb) * h - space) / 2;
  const at = (left, ratio) => ({ x: Math.round(left), y: Math.round(floor - h), w: Math.round(ratio * h), h: Math.round(h) });
  return [at(x, ra), at(x + ra * h + space, rb)];
}

/** photos of one pair: { index, angle, toes, shoes: one|two }. Returns the numbers that belong in one picture, two by two; whatever is not clear is left to the owner. */
export function whichJoin(photos) {
  return ['sole', 'top', 'side', 'front', 'back'].flatMap((kind) => {
    const single = photos.filter((p) => p.shoes === 'one' && kindOf(p.angle) === kind);
    if (single.length !== 2) return [];
    // The left and the right shoe seen from outside point different ways; the same way is mostly the same photo taken twice.
    if (kind === 'side' && single.map((p) => p.toes).sort().join() !== 'left,right') return [];
    return [single.map((p) => p.index)];
  });
}
