/** From the model's answer (how likely each point is a shoe) to a clean cut-out, and where it stands on the stage. */

const SHOE = 0.5;
const DARK = 70;

/** Connected areas of the points where on(i) is true. Returns { label, areas: [{ size, x0, y0, x1, y1, edge, sum }] }, labels from 1. */
function areasOf(on, n, value) {
  const label = new Int32Array(n * n);
  const stack = new Int32Array(n * n);
  const areas = [];
  for (let start = 0; start < n * n; start++) {
    if (label[start] || !on(start)) continue;
    const a = { size: 0, x0: n, y0: n, x1: 0, y1: 0, edge: 0, sum: 0 };
    areas.push(a);
    let top = 0;
    stack[top++] = start;
    label[start] = areas.length;
    while (top) {
      const i = stack[--top];
      const x = i % n;
      const y = (i - x) / n;
      a.size++;
      a.sum += value ? value[i] : 0;
      if (x < a.x0) a.x0 = x;
      if (x > a.x1) a.x1 = x;
      if (y < a.y0) a.y0 = y;
      if (y > a.y1) a.y1 = y;
      if (!x || !y || x === n - 1 || y === n - 1) a.edge++;
      const visit = (j) => { if (!label[j] && on(j)) { label[j] = areas.length; stack[top++] = j; } };
      if (x) visit(i - 1);
      if (x < n - 1) visit(i + 1);
      if (y) visit(i - n);
      if (y < n - 1) visit(i + n);
    }
  }
  return { label, areas };
}

/**
 * mask: n×n values 0..1 of the model; grey: brightness of the same points in the photo.
 * Returns { alpha (0..255), box, problems }: problems 'none' (no shoe), 'cut' (runs out of the picture), 'far' (very small),
 * 'unclear' (part of the shoe may be missing).
 */
export function cleanMask(mask, grey, n) {
  const alpha = new Uint8ClampedArray(n * n);
  const { label, areas } = areasOf((i) => mask[i] > SHOE, n);
  const largest = areas.reduce((m, a) => Math.max(m, a.size), 0);
  if (largest < n * n * 0.002) return { alpha, box: null, problems: ['none'] };
  const kept = areas.map((a) => a.size > largest * 0.05);
  const shoes = areas.filter((_, i) => kept[i]);
  const x0 = Math.min(...shoes.map((a) => a.x0));
  const y0 = Math.min(...shoes.map((a) => a.y0));
  const box = { x: x0, y: y0, w: Math.max(...shoes.map((a) => a.x1)) - x0 + 1, h: Math.max(...shoes.map((a) => a.y1)) - y0 + 1 };

  // Soft edge points belong to the shoe they touch.
  for (let i = 0; i < n * n; i++) {
    if (label[i]) {
      if (kept[label[i] - 1]) alpha[i] = ((mask[i] - 0.12) / 0.8) * 255;
    } else if (mask[i] > 0.12) {
      const x = i % n;
      const near = (j) => label[j] && kept[label[j] - 1];
      if ((x > 1 && (near(i - 1) || near(i - 2))) || (x < n - 2 && (near(i + 1) || near(i + 2)))
        || (i >= 2 * n && (near(i - n) || near(i - 2 * n))) || (i < n * (n - 2) && (near(i + n) || near(i + 2 * n)))) alpha[i] = ((mask[i] - 0.12) / 0.8) * 255;
    }
  }
  // Well inside the shoe nothing may shine through.
  const solid = (i) => alpha[i] > 100;
  for (let y = 3; y < n - 3; y++) {
    for (let x = 3; x < n - 3; x++) {
      const i = y * n + x;
      if (alpha[i] < 255 && solid(i) && solid(i - 3) && solid(i + 3) && solid(i - 3 * n) && solid(i + 3 * n)) alpha[i] = 255;
    }
  }
  // Closed gaps: dark insides and parts the model was unsure about belong to the shoe; a clear gap that shows the table does not.
  const holes = areasOf((i) => alpha[i] < 128, n, grey);
  const doubt = new Float64Array(holes.areas.length);
  for (let i = 0; i < n * n; i++) if (holes.label[i]) doubt[holes.label[i] - 1] += mask[i];
  const fill = holes.areas.map((a, h) => !a.edge && (a.sum / a.size < DARK || doubt[h] / a.size > 0.05));
  for (let i = 0; i < n * n; i++) if (holes.label[i] && fill[holes.label[i] - 1]) alpha[i] = 255;

  // An unsure patch that is still open: part of the shoe may be missing.
  const unsure = (i) => mask[i] > 0.1 && mask[i] < SHOE && alpha[i] < 255;
  let patch = 0;
  for (let y = 3; y < n - 3; y++) {
    for (let x = 3; x < n - 3; x++) {
      const i = y * n + x;
      if (unsure(i) && unsure(i - 3) && unsure(i + 3) && unsure(i - 3 * n) && unsure(i + 3 * n)) patch++;
    }
  }

  const area = shoes.reduce((sum, a) => sum + a.size, 0);
  const problems = [];
  if (shoes.some((a) => a.edge > n * 0.02)) problems.push('cut');
  if (Math.max(box.w, box.h) < n * 0.2) problems.push('far');
  if (patch > area * 0.003) problems.push('unclear');
  return { alpha, box, problems, area };
}

/**
 * Black soles disappear on a black cloth, so dark photos are looked at twice: as they are, and brightened.
 * Whatever one look found is kept; where the two differ much ('unclear'), the owner should look too.
 */
export function twoLooks(first, bright, grey, n) {
  const a = cleanMask(first, grey, n);
  const b = cleanMask(bright, grey, n);
  if (!a.box && !b.box) return a;
  if (!a.box || !b.box) return { ...(a.box ? a : b), problems: ['unclear'] };
  const differ = (i) => Math.abs(a.alpha[i] - b.alpha[i]) > 100;
  let patch = 0;
  for (let y = 3; y < n - 3; y++) {
    for (let x = 3; x < n - 3; x++) {
      const i = y * n + x;
      if (differ(i) && differ(i - 3) && differ(i + 3) && differ(i - 3 * n) && differ(i + 3 * n)) patch++;
    }
  }
  const problems = new Set([...a.problems, ...b.problems].filter((p) => p !== 'unclear'));
  if (patch > Math.max(a.area, b.area) * 0.003 || (a.problems.includes('unclear') && b.problems.includes('unclear'))) problems.add('unclear');
  const x = Math.min(a.box.x, b.box.x);
  const y = Math.min(a.box.y, b.box.y);
  const box = { x, y, w: Math.max(a.box.x + a.box.w, b.box.x + b.box.w) - x, h: Math.max(a.box.y + a.box.h, b.box.y + b.box.h) - y };
  return { alpha: a.alpha.map((v, i) => Math.max(v, b.alpha[i])), box, problems: [...problems], area: Math.max(a.area, b.area) };
}

/** Where the shoes stand: centred, as large as the picture allows, with their lowest point on the floor line. */
export function place(box, { width, height }) {
  const k = Math.min((width * 0.81) / box.w, (height * 0.62) / box.h);
  const w = Math.round(box.w * k);
  const h = Math.round(box.h * k);
  // Low shoes stand on the floor line; tall ones (soles, views from above) move to the middle.
  const floor = Math.max(height * 0.72, height * 0.5 + h * 0.5 + height * 0.02);
  return { x: Math.round((width - w) / 2), y: Math.round(floor - h), w, h };
}

/** For every column the lowest shoe point, if it is near the floor; -1 otherwise. */
export function contactLine(alpha, n, box) {
  const line = new Int32Array(n).fill(-1);
  const bottom = box.y + box.h - 1;
  for (let x = box.x; x < box.x + box.w; x++) {
    for (let y = bottom; y >= bottom - box.h * 0.2; y--) {
      if (alpha[y * n + x] > 128) { line[x] = y; break; }
    }
  }
  return line;
}
