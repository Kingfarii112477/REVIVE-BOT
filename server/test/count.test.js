import test from 'node:test';
import assert from 'node:assert/strict';
import { countFrame, numberIn } from '../../web/src/lib/count.js';

test('a figure is found inside its text, and only when there is exactly one', () => {
  assert.equal(numberIn('1,455'), 1455);
  assert.equal(numberIn('Rs. 15,498'), 15498);
  assert.equal(numberIn('39.2%'), 39.2);
  assert.equal(numberIn('3 / 4'), null);
  assert.equal(numberIn('UNKNOWN'), null);
  assert.equal(numberIn(undefined), null);
});

test('counting up keeps the way the figure is written', () => {
  assert.equal(countFrame('Rs. 15,498', 0, 0), 'Rs. 0');
  assert.match(countFrame('Rs. 15,498', 0, 0.5), /^Rs\. \d{1,2},\d{3}$/);
  assert.match(countFrame('39.2%', 0, 0.5), /^\d+\.\d%$/);
});

test('it never overshoots and ends on exactly the real text', () => {
  let last = 0;
  for (let t = 0; t < 1; t += 0.05) {
    const v = numberIn(countFrame('455', 0, t));
    assert.ok(v >= last && v <= 455, `${v} at ${t}`);
    last = v;
  }
  assert.equal(countFrame('Rs. 15,498', 0, 1), 'Rs. 15,498');
  assert.equal(countFrame('UNKNOWN', 0, 0.3), 'UNKNOWN');
});

test('a changed figure counts on from the one shown before, also downwards', () => {
  const v = numberIn(countFrame('25', 455, 0.3));
  assert.ok(v < 455 && v > 25);
});
