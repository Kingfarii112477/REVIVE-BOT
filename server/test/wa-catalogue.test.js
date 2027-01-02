// The product list Meta fetches for the WhatsApp catalogue, and the messages customers send from that catalogue.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { say, setupApp } from './helpers.js';

/** A strict little CSV reader: quoted fields, doubled quotes, line breaks inside quotes. */
function parse(text) {
  const table = [[]];
  for (const [, quoted, plain, end] of text.replace(/^\uFEFF/, '').matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|$)/g)) {
    table.at(-1).push(quoted === undefined ? plain : quoted.replace(/""/g, '"'));
    if (end === '\r\n') table.push([]);
    if (end === '') break;
  }
  const [head, ...lines] = table.filter((r) => r.length > 1);
  return lines.map((r) => { assert.equal(r.length, head.length); return Object.fromEntries(head.map((h, i) => [h, r[i]])); });
}

let t;
let api;
before(async () => { t = await setupApp(); });
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  api = await t.login();
});

const add = async (p, photos = [`https://cdn.example.com/${p.sku}.jpg`]) => {
  const r = await api('POST', '/api/products', { name: `Shoe ${p.sku}`, sizes: ['42'], price: 5000, quantity: 1, purchase_price: 1234, wholesale_price: 2345, ...p });
  assert.ok(r.status < 300, JSON.stringify(r.data));
  const id = (await t.pool.query('select id from products where sku = $1', [p.sku])).rows[0].id;
  for (const [i, url] of photos.entries()) await t.pool.query('insert into product_images (product_id, url, position) values ($1, $2, $3)', [id, url, i]);
  return id;
};
const fetchFeed = () => fetch(`${t.base}/api/shop/whatsapp-catalogue.csv`);
const rows = async () => {
  const r = await fetchFeed();
  assert.equal(r.status, 200);
  return parse(await r.text());
};

describe('GET /api/shop/whatsapp-catalogue.csv', () => {
  test('one line per pair, in the form Meta asks for', async () => {
    await add({ sku: 'RV-1', brand: 'Nike', model: 'Pegasus 40', color: 'Black', gender: 'men', sizes: ['42.5'], price: 12500, condition_grade: 'A', description: 'Light running shoe, "soft" foam.' });
    const r = await fetchFeed();
    assert.match(r.headers.get('content-type'), /text\/csv/);
    const [p] = await rows();
    assert.equal(p.id, 'RV-1');
    assert.equal(p.title, 'Nike Pegasus 40, size 42.5');
    assert.equal(p.availability, 'in stock');
    assert.equal(p.condition, 'used');
    assert.equal(p.price, '12500.00 PKR');
    assert.equal(p.brand, 'Nike');
    assert.equal(p.gender, 'male');
    assert.equal(p.size, '42.5');
    assert.equal(p.color, 'Black');
    assert.match(p.link, /^https?:\/\/.+\/shop\/#\/p\/RV-1$/);
    assert.equal(p.image_link, 'https://cdn.example.com/RV-1.jpg');
    assert.match(p.description, /Light running shoe, "soft" foam\./);
    assert.match(p.description, /Condition: A/);
    assert.match(p.description, /Product ID: RV-1/);
  });

  test('a sold pair is told as out of stock for a month, then it leaves the list', async () => {
    await add({ sku: 'SOLD-1', quantity: 0 });
    const old = await add({ sku: 'SOLD-2', quantity: 0 });
    await t.pool.query('alter table products disable trigger user');
    await t.pool.query(`update products set updated_at = now() - interval '31 days' where id = $1`, [old]);
    await t.pool.query('alter table products enable trigger user');
    assert.deepEqual((await rows()).map((p) => [p.id, p.availability]), [['SOLD-1', 'out of stock']]);
  });

  test('drafts, hidden pairs, wholesale only, no price and no photo stay out; no secret price is in the file', async () => {
    await add({ sku: 'OK-1', is_wholesale: true });
    await add({ sku: 'HIDDEN-1', active: false });
    await add({ sku: 'WHOLE-1', is_retail: false, is_wholesale: true });
    await add({ sku: 'NOPHOTO-1' }, []);
    await add({ sku: 'NOPRICE-1' });
    await t.pool.query(`update products set price = null where sku = 'NOPRICE-1'`);
    assert.deepEqual((await rows()).map((p) => p.id), ['OK-1']);
    assert.doesNotMatch(await (await fetchFeed()).text(), /1234|2345/);
  });

  test('Cloudinary photos are asked for as JPEG, and a comma in an address does not split the list of photos', async () => {
    const url = (n) => `https://res.cloudinary.com/demo/image/upload/v1/${n}.webp`;
    await add({ sku: 'PIC-1' }, [url('a'), url('b'), url('c')]);
    const [p] = await rows();
    assert.match(p.image_link, /f_jpg\/v1\/a\.webp$/);
    const more = p.additional_image_link.split(',');
    assert.equal(more.length, 2);
    assert.match(more[0], /^https:\/\/res\.cloudinary\.com\/.+f_jpg\/v1\/b\.webp$/);
  });

  test('an empty inventory is an error, never an empty list: Meta would delete the whole catalogue', async () => {
    const r = await fetchFeed();
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('netlify-cdn-cache-control'), null);
  });
});

describe('messages from the WhatsApp catalogue', () => {
  const who = '923001112233';
  const lastTurn = () => JSON.stringify(t.mocks.gemini.requests.at(-1).body);
  const about = (sku, body, more = {}) => t.inbound(who, { type: 'text', text: { body }, context: { referred_product: { catalog_id: '9', product_retailer_id: sku } }, ...more });
  const known = async () => { // no welcome message in the way
    t.mocks.gemini.script.push(say('ok'));
    await t.sendWebhook(t.text(who, 'price list bhej dein'));
  };

  test('the AI knows which pair the customer asks about', async () => {
    await add({ sku: 'RV-7', name: 'Nike Zoom' });
    await known();
    t.mocks.gemini.script.push(say('Ji available hai'));
    await t.sendWebhook(about('RV-7', 'yeh available hai?'));
    assert.match(lastTurn(), /WhatsApp catalogue: RV-7/);
    assert.match(lastTurn(), /Nike Zoom/); // its live facts
    const m = (await t.pool.query(`select body, metadata from messages where body = 'yeh available hai?'`)).rows[0];
    assert.deepEqual(m.metadata.catalogue, { items: [{ sku: 'RV-7', name: 'Nike Zoom' }] });
  });

  test('a cart reaches the AI with its pairs, and is not taken as an order', async () => {
    await add({ sku: 'RV-7', name: 'Nike Zoom' });
    await add({ sku: 'RV-8', name: 'Hoka Clifton' });
    await known();
    t.mocks.gemini.script.push(say('Dono available hain'));
    await t.sendWebhook(t.inbound(who, { type: 'order', order: { catalog_id: '9', text: 'dono chahiye', product_items: [
      { product_retailer_id: 'RV-7', quantity: 1, item_price: 1, currency: 'PKR' }, { product_retailer_id: 'RV-8', quantity: 2, item_price: 1, currency: 'PKR' }] } }));
    assert.match(lastTurn(), /RV-7 x1, RV-8 x2/);
    assert.match(lastTurn(), /dono chahiye/);
    assert.equal((await t.pool.query('select count(*)::int as n from orders')).rows[0].n, 0);
  });

  test('a pair the inventory does not know is never guessed', async () => {
    await known();
    t.mocks.gemini.script.push(say('Kaunsa joota?'));
    await t.sendWebhook(about('old-item-55', 'yeh chahiye'));
    assert.match(lastTurn(), /not in our inventory/);
    assert.doesNotMatch(lastTurn(), /old-item-55/);
  });

  test('a new customer who only says salam under a pair still gets an answer about it', async () => {
    await add({ sku: 'RV-7', name: 'Nike Zoom' });
    t.mocks.gemini.script.push(say('Ji, yeh Nike Zoom hai'));
    await t.sendWebhook(about('RV-7', 'salam'));
    assert.equal(t.mocks.gemini.requests.length, 1);
    assert.match(lastTurn(), /WhatsApp catalogue: RV-7/);
  });
});
