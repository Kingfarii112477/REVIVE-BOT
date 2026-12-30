import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOST, takeIn } from '../../web/src/lib/studio/take.js';

/** A file of the phone: refuses the first `refused` readings, and every reading after `gone` is set. */
function phoneFile(bytes, refused = 0) {
  const file = new File([Uint8Array.from(bytes)], 'IMG_1.HEIC', { type: 'image/heic', lastModified: 5 });
  const read = file.arrayBuffer.bind(file);
  file.readings = 0;
  file.arrayBuffer = () => {
    file.readings++;
    return file.gone || file.readings <= refused ? Promise.reject(new DOMException('The requested file could not be read', 'NotReadableError')) : read();
  };
  return file;
}

test('a photo taken in stays readable when the phone takes the file away', async () => {
  const file = phoneFile([1, 2, 3]);
  const own = await takeIn(file, 0);
  file.gone = true;
  assert.deepEqual([...new Uint8Array(await own.arrayBuffer())], [1, 2, 3]);
  assert.deepEqual([own.name, own.type, own.lastModified], ['IMG_1.HEIC', 'image/heic', 5]);
});

test('a photo that is not there at once is asked for again', async () => {
  const file = phoneFile([7], 2);
  assert.equal((await takeIn(file, 0)).size, 1);
  assert.equal(file.readings, 3);
});

test('a photo the phone never hands over says what to do, in words of the shop', async () => {
  const file = phoneFile([7], 99);
  await assert.rejects(takeIn(file, 0), { message: LOST });
  assert.equal(file.readings, 3);
  assert.match(LOST, /Choose it again/);
});

test('an empty file counts as not handed over', async () => {
  await assert.rejects(takeIn(phoneFile([]), 0), { message: LOST });
});
