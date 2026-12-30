import test from 'node:test';
import assert from 'node:assert/strict';
import { archSide, joinOrder, likeness, placeTwo, toesUp, whichJoin } from '../../web/src/lib/studio/pair.js';
import { setView, sevenViews, viewOf, fileNames, flowPrompt } from '../../web/src/lib/studio/views.js';

const PICTURE = { width: 1536, height: 1920 };

/** The outline of one sole, toes up: a wide forefoot, a narrower heel and the hollow of the arch on one side. */
function sole(arch, n = 200) {
  const solid = new Uint8Array(n * n);
  for (let y = 20; y < 180; y++) {
    const t = (y - 20) / 160;
    const half = 30 * Math.sqrt(Math.max(0, 1 - ((t - 0.3) / 0.31) ** 2)) * (t < 0.3 ? 1 : 0) + (t >= 0.3 ? 30 - 8 * Math.min(1, (t - 0.3) / 0.4) : 0);
    const round = t > 0.9 ? Math.sqrt(1 - ((t - 0.9) / 0.1) ** 2) : 1;
    const hollow = 10 * Math.exp(-(((t - 0.58) / 0.12) ** 2));
    const [l, r] = [100 - half * round + (arch === 'left' ? hollow : 0), 100 + half * round - (arch === 'right' ? hollow : 0)];
    for (let x = Math.round(l); x < r; x++) solid[y * n + x] = 255;
  }
  return solid;
}
/** Turned clockwise about the middle. */
function turned(solid, deg, n = 200) {
  const out = new Uint8Array(n * n);
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const [dx, dy] = [x - 100, y - 100];
    const [u, v] = [Math.round(100 + dx * c + dy * s), Math.round(100 - dx * s + dy * c)];
    if (u >= 0 && v >= 0 && u < n && v < n) out[y * n + x] = solid[v * n + u];
  }
  return out;
}
const apart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

test('a sole lying in any direction is turned so that the toes, its broad end, point up', () => {
  for (const arch of ['left', 'right']) for (const deg of [0, 90, 180, -90, 97, -80]) assert.ok(apart(toesUp(turned(sole(arch), deg), 200, 200), -deg) < 4, String(deg));
});

test('the hollow of the arch tells the left shoe from the right one', () => {
  assert.equal(archSide(sole('left'), 200, 200), 'left');
  assert.equal(archSide(sole('right'), 200, 200), 'right');
  assert.equal(archSide(sole('none'), 200, 200), null);
});

test('the arches come to the middle, as in a real pair; the same shoe twice is noticed', () => {
  assert.equal(joinOrder('right', 'left'), 'as is');
  assert.equal(joinOrder('left', 'right'), 'turned round');
  assert.equal(joinOrder(null, 'right'), 'turned round');
  assert.equal(joinOrder('right', null), 'as is');
  assert.equal(joinOrder(null, null), 'as is');
  assert.equal(joinOrder('left', 'left'), 'same shoe');
});

test('left and right shoe are like a mirror picture; the same shoe again is not', () => {
  const [w, h] = [40, 100];
  /** Grey values with a pattern that differs from left to right; light: how bright the photo is. */
  const shoe = (mirror, light = 1, plain = false) => {
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = mirror ? w - 1 - x : x;
      const v = (plain ? 90 : 60 + 80 * ((u >> 2) + (y >> 3) & 1) * (u < 25 ? 1 : 0)) * light;
      px.set([v, v, v, 255], (y * w + x) * 4);
    }
    return px;
  };
  assert.equal(likeness(shoe(false), shoe(true, 0.7), w, h), 'mirrored');
  assert.equal(likeness(shoe(false), shoe(false, 0.7), w, h), 'same');
  assert.equal(likeness(shoe(false, 1, true), shoe(false, 1, true), w, h), null);
});

test('what the picture shows counts more than the outline', () => {
  assert.equal(joinOrder('left', 'left', 'mirrored'), 'as is');
  assert.equal(joinOrder(null, null, 'same'), 'same shoe');
  assert.equal(joinOrder('left', 'right', 'mirrored'), 'turned round');
  assert.equal(joinOrder('left', 'right', 'same'), 'same shoe');
});

test('two soles stand next to each other, equally long, inside the picture', () => {
  const [a, b] = placeTwo('sole', { w: 300, h: 900 }, { w: 150, h: 400 }, PICTURE);
  assert.ok(Math.abs(a.h - b.h) <= 1);
  assert.ok(Math.abs(a.w / a.h - 300 / 900) < 0.01 && Math.abs(b.w / b.h - 150 / 400) < 0.01, 'keeps its shape');
  assert.ok(a.x > 60 && b.x > a.x + a.w && b.x + b.w < 1536 - 60 && a.y > 200 && a.y + a.h < 1800);
  assert.ok(Math.abs(a.x - (1536 - b.x - b.w)) <= 2, 'centred');
});

test('two side views stand one behind the other on the floor, equally long, and neither hides the other', () => {
  for (const [a, b] of [[{ w: 900, h: 420 }, { w: 700, h: 330 }], [{ w: 900, h: 900 }, { w: 900, h: 850 }]]) {
    const [back, front] = placeTwo('side', a, b, PICTURE);
    assert.ok(Math.abs(back.w - front.w) <= 1);
    assert.ok(front.y >= back.y + back.h, 'nothing hidden');
    assert.ok(back.y + back.h > 1920 * 0.535 && front.y + front.h < 1920 * 0.92, 'both on the floor');
    assert.ok(back.y > 260, 'clear of the logo');
  }
  // The shop shows covers in a square: from 31 to 1567 of the height (object-position 50% 8%).
  const [, low] = placeTwo('side', { w: 900, h: 505 }, { w: 900, h: 505 }, PICTURE);
  assert.ok(low.y + low.h <= 1560, 'whole in the square of the shop');
});

const photo = (index, angle, toes = 'unknown', shoes = 'one') => ({ index, angle, toes, shoes });

test('single photos of the same view are joined; photos of both shoes stay as they are', () => {
  assert.deepEqual(whichJoin([photo(0, 'sole'), photo(1, 'sole'), photo(2, 'side', 'right'), photo(3, 'side', 'left'), photo(4, 'front', 'unknown', 'two'), photo(5, 'back', 'unknown', 'two')]), [[0, 1], [2, 3]]);
  assert.deepEqual(whichJoin([photo(0, 'sole'), photo(1, 'side', 'left')]), []);
  assert.deepEqual(whichJoin([photo(0, 'detail'), photo(1, 'detail')]), []);
});

test('nothing is guessed: two takes of the same side, or more than two photos of a view, are left to the owner', () => {
  assert.deepEqual(whichJoin([photo(0, 'side', 'left'), photo(1, 'side', 'left')]), []);
  assert.deepEqual(whichJoin([photo(0, 'side', 'left'), photo(1, 'side')]), []);
  assert.deepEqual(whichJoin([photo(0, 'sole'), photo(1, 'sole'), photo(2, 'sole')]), []);
});

test('a joined side photo counts as the left and the right side', () => {
  const p = setView({ index: 5 }, 'sides');
  assert.deepEqual([p.angle, p.toes, viewOf(p)], ['side', 'both', 'sides']);
  assert.deepEqual(sevenViews([p]).have.map((v) => v.key), ['left', 'right']);
  assert.equal(fileNames([{ photos: [p] }]).get(5), 'pair-01-4-both-sides.jpg');
  assert.match(flowPrompt('sides', []), /one behind the other/);
});
