import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('a phone can install the dashboard as an app of its own', () => {
  const link = read('web/index.html').match(/<link rel="manifest" href="([^"]+)"/);
  assert.ok(link, 'the page names its manifest');
  const app = JSON.parse(read(`web/public${link[1]}`));
  assert.equal(app.start_url, '/');
  assert.equal(app.display, 'standalone');
  for (const size of [192, 512]) {
    const icon = app.icons.find((i) => i.sizes === `${size}x${size}`);
    const png = fs.readFileSync(path.join(root, 'netlify/public', icon.src));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size], icon.src);
  }
  // Next to the customers' shop app it needs another name, or the phone shows two of the same.
  const shop = JSON.parse(read('netlify/public/shop/manifest.webmanifest'));
  assert.notEqual(app.short_name, shop.short_name);
  assert.notEqual(app.id, shop.id);
});
