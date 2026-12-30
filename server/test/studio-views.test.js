import test from 'node:test';
import assert from 'node:assert/strict';
import { logoBox, PICTURE } from '../../web/src/lib/studio/stage.js';
import { place } from '../../web/src/lib/studio/mask.js';
import { fileNames, flowPrompt, fromFlow, sevenViews, setView, VIEWS, viewOf } from '../../web/src/lib/studio/views.js';

const p = (index, angle, toes = 'unknown') => ({ index, angle, toes });

test('the seven views in the order of the shop; what was not photographed is named, never made up', () => {
  assert.deepEqual(VIEWS.map((v) => v.key), ['sole', 'front', 'back', 'left', 'right', 'top', 'detail']);
  const r = sevenViews([p(0, 'pair'), p(1, 'side', 'left'), p(2, 'sole'), p(3, 'back'), p(4, 'side', 'left')]);
  assert.deepEqual(r.have.map((v) => [v.key, v.photo]), [['sole', 2], ['back', 3], ['left', 1]]);
  assert.deepEqual(r.missing.map((v) => v.key), ['front', 'right', 'top', 'detail']);
  assert.ok(r.missing.every((v) => v.take.length > 10));
});

test('toes to the left of the picture is the left side; a side photo with unclear toes is not guessed', () => {
  assert.equal(viewOf(p(0, 'side', 'left')), 'left');
  assert.equal(viewOf(p(0, 'side', 'right')), 'right');
  assert.equal(viewOf(p(0, 'side')), 'side');
  assert.equal(viewOf(p(0, 'pair', 'right')), 'right'); // the pair seen straight from the side; the shop still calls it the pair
  assert.equal(viewOf(p(0, 'pair')), 'pair');
  assert.deepEqual(sevenViews([p(0, 'side')]).have, []);
});

test('the owner can correct a view, and the saved angle stays one the shop knows', () => {
  assert.deepEqual(setView(p(3, 'pair'), 'right'), { index: 3, angle: 'side', toes: 'right' });
  assert.deepEqual(setView(p(3, 'side', 'left'), 'sole'), { index: 3, angle: 'sole', toes: 'unknown' });
});

test('downloaded files are named by pair and view, in the order of the shop', () => {
  const names = fileNames([{ photos: [p(4, 'pair'), p(1, 'side', 'right'), p(2, 'sole'), p(3, 'sole')] }, { photos: [p(9, 'back')] }]);
  assert.deepEqual([...names].sort((a, b) => (a[1] < b[1] ? -1 : 1)), [
    [2, 'pair-01-1-outsole.jpg'], [3, 'pair-01-1-outsole-2.jpg'], [1, 'pair-01-5-right-side.jpg'], [4, 'pair-01-8-pair.jpg'], [9, 'pair-02-3-heel.jpg'],
  ].sort((a, b) => (a[1] < b[1] ? -1 : 1)));
});

test('a Flow picture fills the 4:5 photo; a wide or square one would lose part of the shoes and is refused', () => {
  assert.deepEqual(fromFlow(896, 1120, PICTURE), { x: 0, y: 0, w: 896, h: 1120 });
  const r = fromFlow(900, 1200, PICTURE);
  assert.equal(r.w, 900);
  assert.ok(Math.abs(r.w / r.h - 0.8) < 0.002 && r.y > 0 && r.y * 2 + r.h <= 1201);
  for (const [w, h] of [[1024, 1024], [1376, 768], [768, 1376]]) assert.equal(fromFlow(w, h, PICTURE), null);
});

test('photos are 4:5, and the logo has the same place and size on all of them, clear of the shoes', () => {
  assert.equal(PICTURE.width / PICTURE.height, 4 / 5);
  const b = logoBox();
  assert.ok(b.size / PICTURE.width >= 0.1 && b.size / PICTURE.width <= 0.12);
  assert.equal(PICTURE.width - b.x - b.size, b.y); // same distance to the top and to the right
  for (const [w, h] of [[2000, 900], [900, 2000], [400, 380], [100, 1000]]) assert.ok(place({ w, h }, PICTURE).y > b.y + b.size);
});

test('the Flow prompt asks for one view of the same pair, keeps its wear, and leaves the logo to us', () => {
  const text = flowPrompt('sole', []);
  assert.match(text, /outsole/i);
  assert.match(text, /4:5/);
  assert.match(text, /scratches/);
  assert.match(text, /No text, no logo/);
  assert.doesNotMatch(text, /laces of/);
  assert.match(flowPrompt('front', ['laces', 'nonsense']), /Tie the laces/);
  assert.notEqual(flowPrompt('left', []), flowPrompt('right', []));
  assert.equal(flowPrompt('box', []), null);
});
