import test from 'node:test';
import assert from 'node:assert/strict';
import { gapIn, MAX_LEVEL, sameSize, tilt } from '../../web/src/lib/studio/arrange.js';
import { changedBy } from '../../web/src/lib/studio/edit.js';

const W = 400;
const H = 300;
/** A picture where inside(x, y) is shoe. */
const draw = (inside) => Uint8Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W)) ? 255 : 0));
/** A shoe: flat sole with the toe curving up, higher at the heel; turned by `deg` (clockwise) around the middle. */
const shoe = (deg) => {
  const a = (deg * Math.PI) / 180;
  return draw((px, py) => {
    const [dx, dy] = [px - 200, py - 150];
    const x = dx * Math.cos(a) + dy * Math.sin(a);
    const y = -dx * Math.sin(a) + dy * Math.cos(a);
    const sole = x < -80 ? 45 - ((-80 - x) / 50) ** 2 * 18 : 45;
    return x > -130 && x < 130 && y < sole && y > (x > 40 ? -60 : 10 - (x + 130) * 0.2);
  });
};

test('a tilted shoe is noticed: how far, and to which side', () => {
  assert.ok(Math.abs(tilt(shoe(0), W, H)) < 0.6);
  for (const deg of [-7, -4, 4, 7]) assert.ok(Math.abs(tilt(shoe(deg), W, H) + deg) < 1.2, `${deg}: ${tilt(shoe(deg), W, H)}`);
});

test('no guess for a very slanted view or a round thing', () => {
  assert.equal(tilt(shoe(MAX_LEVEL + 8), W, H), 0);
  assert.equal(tilt(draw((x, y) => (x - 200) ** 2 + (y - 150) ** 2 < 6400), W, H), 0);
  assert.equal(tilt(new Uint8Array(W * H), W, H), 0);
});

test('a wide gap between two shoes becomes a small one; close or overlapping shoes stay as they are', () => {
  const two = (gap) => draw((x, y) => y > 100 && y < 200 && ((x >= 50 && x < 130) || (x >= 130 + gap && x < 210 + gap)));
  const wide = gapIn(two(80), W, H);
  assert.ok(wide.at >= 130 && wide.at < 210);
  assert.ok(wide.cut > 55 && wide.cut < 80, String(wide.cut));
  assert.equal(gapIn(two(10), W, H), null);
  assert.equal(gapIn(two(0), W, H), null);
  assert.equal(gapIn(draw((x, y) => (y > 100 && y < 200 && x > 50 && x < 200) || (y > 150 && y < 155 && x > 300 && x < 306)), W, H), null, 'a lace end is not a shoe');
});

test('all photos of a pair show the shoes about equally large, and none is made larger than fits', () => {
  assert.deepEqual(sameSize([1000, 1000, 1000]), [1, 1, 1]);
  const [a, b, c] = sameSize([900, 1000, 1300]);
  assert.equal(a, 1);
  assert.equal(b, 1);
  assert.ok(c > 0.86 && c < 0.89);
  assert.ok(sameSize([500, 500, 5000])[2] >= 0.75, 'never tiny');
  assert.deepEqual(sameSize([]), []);
});

const rgba = (paint) => { const px = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < W * H; i++) { const [r, g, b] = paint(i % W, Math.floor(i / W)); px.set([r, g, b, 255], i * 4); } return px; };
const base = (x, y) => [100 + ((x * 7 + y * 13) % 20), 40, 40];
const lace = (x, y) => x > 150 && x < 200 && y > 80 && y < 120;

test('from the AI picture only the changed place is taken; everything else stays the photo', () => {
  const r = changedBy(rgba(base), rgba((x, y) => (lace(x, y) ? [250, 250, 250] : base(x, y).map((v) => v + 4))), W, H);
  assert.ok(r.alpha[100 * W + 175] === 255);
  assert.equal(r.alpha[100 * W + 300], 0);
  assert.equal(r.alpha[250 * W + 50], 0);
  assert.ok(r.share > 0.01 && r.share < 0.08, String(r.share));
});

test('the faint edge of a removed shadow goes too, but only where it touches the change', () => {
  const faint = (x, y) => (x >= 200 && x < 240 && y > 80 && y < 120) || (x > 300 && x < 340 && y > 200 && y < 240);
  const r = changedBy(rgba(base), rgba((x, y) => (lace(x, y) ? [250, 250, 250] : base(x, y).map((v) => v + (faint(x, y) ? 14 : 0)))), W, H);
  assert.equal(r.alpha[100 * W + 225], 255);
  assert.equal(r.alpha[220 * W + 320], 0);
});

test('single noisy points are not a change', () => {
  const r = changedBy(rgba(base), rgba((x, y) => ((x * 31 + y * 17) % 997 === 0 ? [255, 255, 255] : base(x, y))), W, H);
  assert.equal(r.share, 0);
});

test('an AI picture that changed much more than laces shows a large share', () => {
  assert.ok(changedBy(rgba(base), rgba((x, y) => (x < 300 ? [20, 60, 200] : base(x, y))), W, H).share > 0.6);
});
