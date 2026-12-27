/** The arithmetic of a 360° view (no page access), covered by server/test/spin.test.js. */
export const FRAMES = 36; // one step every 10 degrees
export const COLS = 6;
const CELL = 600; // px; the whole picture stays below the 16 megapixels a phone can hold

/** The part of the video that is kept: square for a phone held upright, at most 3:2 for a wide one. `at`: 0 to 1 along the side that is cut. */
export function cropOf(w, h, at = 0.5) {
  const ratio = Math.min(1.5, Math.max(1, w / h));
  const width = Math.min(w, Math.round(h * ratio));
  const height = Math.min(h, Math.round(w / ratio));
  return { left: Math.round((w - width) * at), top: Math.round((h - height) * at), width, height };
}

/** Size of one step in the picture. */
export function cellOf(crop) {
  const width = Math.min(CELL, crop.width);
  return { width, height: Math.round((width * crop.height) / crop.width) };
}

/** Moments of the video for each step. The end is the same view as the start, so it is left out. */
export function stepTimes(start, end, reverse = false) {
  const times = Array.from({ length: FRAMES }, (_, i) => start + ((end - start) * i) / FRAMES);
  return reverse ? [times[0], ...times.slice(1).reverse()] : times;
}

const apart = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;

/**
 * Find one full turn: from the moment the pair starts to move until it looks like that again.
 * `looks`: small grey pictures (number lists), one for each of `times`. found: false = no such moment, the whole video is offered.
 */
export function findTurn(times, looks) {
  const last = times.length - 1;
  const moves = looks.slice(1).map((l, i) => apart(l, looks[i]));
  const usual = [...moves].sort((a, b) => a - b)[Math.floor(moves.length / 2)] || 0;
  let from = 0;
  const noise = Math.min(...moves); // a camera picture is never completely still
  while (from < last / 2 && moves[from] - noise < (usual - noise) * 0.35) from++;
  const whole = { start: times[from], end: times[last], found: false };
  const away = looks.map((l) => apart(l, looks[from]));
  const most = Math.max(...away.slice(from));
  if (most < 2) return whole; // nothing turns
  const left = away.findIndex((d, i) => i > from && d > most * 0.6);
  let best = -1;
  for (let i = left + 1; i <= last; i++) {
    if (times[i] - times[from] >= 2 && (best < 0 || away[i] < away[best])) best = i;
  }
  if (best < 0 || away[best] > most * 0.4) return whole;
  // Two turns in one video: the first one is enough.
  for (let i = left + 1; i < best; i++) {
    if (times[i] - times[from] >= 2 && away[i] <= away[best] + most * 0.08 && away[i] <= away[i - 1] && away[i] <= away[i + 1]) { best = i; break; }
  }
  return { start: times[from], end: times[best], found: true };
}
