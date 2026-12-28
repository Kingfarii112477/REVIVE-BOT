// The shop app's own logic (messages, filters, prices). Needs no database.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allBrands, allSizes, bagTotals, esc, filterProducts, img, normSize, orderMessage, phone, productMessage, sectionParams,
  sectionProducts, sizeLabel, still, videoMessage, waLink, wholesaleMessage,
} from '../../netlify/public/shop/lib.js';
import { data, parts } from '../../netlify/public/shop/shoe-mesh.js';

const P = [
  { sku: 'RVV-001', name: 'Nike Winflo 8', brand: 'Nike', gender: 'men', sizes: ['42'], price: 4999, color: 'Black' },
  { sku: 'RVV-002', name: 'Brooks Glycerin 19', brand: 'Brooks', gender: 'women', sizes: ['38', '38.5'], price: 5499, color: 'Pink' },
  { sku: '42-05', name: 'New Balance 1080', brand: 'New Balance', gender: 'unisex', sizes: ['EU 42'], price: null, color: 'Navy' },
];
const terms = { delivery_charge: 520 };
const skus = (l) => l.map((p) => p.sku);

describe('shop app', () => {
  test('filters by size, gender, brand and words', () => {
    assert.deepEqual(skus(filterProducts(P, { size: '42' })), ['RVV-001', '42-05']);
    assert.deepEqual(skus(filterProducts(P, { gender: 'women' })), ['RVV-002', '42-05'], 'unisex pairs show for everyone');
    assert.deepEqual(skus(filterProducts(P, { brand: 'nike' })), ['RVV-001']);
    assert.deepEqual(skus(filterProducts(P, { q: 'navy 42' })), ['42-05']);
    assert.deepEqual(skus(filterProducts(P, { sort: 'low' })), ['RVV-001', 'RVV-002', '42-05'], 'pairs without a price come last');
    assert.deepEqual(allSizes(P), ['38', '38.5', '42']);
    assert.deepEqual(allBrands([...P, P[1]])[0], 'Brooks');
  });
  test('home page sections: picked pairs in their order without sold ones, or a filter', () => {
    assert.deepEqual(skus(sectionProducts(P, { source: 'pick', skus: ['42-05', 'SOLD', 'RVV-001'] })), ['42-05', 'RVV-001']);
    assert.deepEqual(skus(sectionProducts(P, { source: 'filter', max: 5000, limit: 8, gender: '', brand: '', size: '' })), ['RVV-001'], 'a pair without a price is not "under 5,000"');
    assert.equal(sectionProducts(P, { source: 'filter', limit: 2 }).length, 2);
    assert.deepEqual(sectionParams({ source: 'filter', gender: 'men', brand: '', size: '', max: 5000 }), { gender: 'men', max: 5000 });
    assert.equal(sectionParams({ source: 'pick', skus: [] }), null);
  });
  test('the order message has the product ID, size and price the AI agent needs', () => {
    assert.equal(productMessage({ ...P[1], size: '38.5' }), 'Assalam o Alaikum! Mujhe yeh pair order karna hai:\nRVV-002 - Brooks Glycerin 19, EUR 38.5, PKR 5,499');
    const d = { name: 'Ali Khan', phone: '03123456789', address: 'House 5', city: 'Quetta', province: 'Balochistan' };
    const m = orderMessage([{ ...P[0], size: '42' }, { ...P[1], size: '38' }], d, terms);
    assert.match(m, /1\. RVV-001 .*\n2\. RVV-002 .*\nTotal: PKR 10,498\n\nNaam: Ali Khan\nPhone: 03123456789\nAddress: House 5\nCity: Quetta\nProvince: Balochistan$/s);
    assert.doesNotMatch(orderMessage([{ ...P[2], size: '42' }], d, terms), /Total/, 'no total when a price is missing');
    assert.deepEqual(bagTotals([P[0], P[2]], terms), { shoes: 4999, delivery: 1040, unpriced: true }, 'the delivery charge counts per pair');
    assert.equal(bagTotals([P[0]], terms).delivery, 520);
    assert.doesNotMatch(wholesaleMessage({ pairs: 100, name: 'Ali', city: 'Quetta' }), /cash|cod/i);
  });
  test('phone numbers, links and text are safe', () => {
    for (const v of ['0312 3456789', '+92 312 3456789', '00923123456789']) assert.equal(phone(v), '03123456789');
    for (const v of ['12345', '0212345678', '']) assert.equal(phone(v), null);
    assert.equal(waLink('923001234567', 'a & b'), 'https://wa.me/923001234567?text=a%20%26%20b');
    assert.equal(waLink(null, 'x'), null);
    assert.equal(esc('<b>"x"</b>'), '&lt;b&gt;&quot;x&quot;&lt;/b&gt;');
    assert.equal(img('https://lh3.googleusercontent.com/d/AbC-1_2', 500), 'https://lh3.googleusercontent.com/d/AbC-1_2=w500');
    assert.equal(img('https://res.cloudinary.com/x/image/upload/v1/a.jpg', 500), 'https://res.cloudinary.com/x/image/upload/f_auto,q_auto,c_limit,w_500/v1/a.jpg');
    assert.equal(img('javascript:alert(1)', 500), '');
  });
  test('UK sizes are never shown or ordered as EUR sizes', () => {
    const uk = { sku: 'RVC-013', name: 'Brooks Glycerin', brand: 'Brooks', sizes: ['UK 7', 'uk7.5'], price: 5000 };
    assert.equal(normSize('EU 42'), '42');
    assert.equal(sizeLabel(uk.sizes), 'UK 7, UK 7.5');
    assert.equal(sizeLabel(['EU 42', '43']), 'EUR 42, 43');
    assert.equal(sizeLabel([]), 'Ask for size');
    assert.deepEqual(allSizes([uk, ...P]), ['38', '38.5', '42', 'UK 7', 'UK 7.5'], 'EUR sizes first');
    assert.deepEqual(filterProducts([uk, ...P], { size: 'UK 7.5' }).map((p) => p.sku), ['RVC-013']);
    assert.match(productMessage({ ...uk, size: 'uk7.5' }), /, UK 7\.5, PKR 5,000$/);
  });

  test('the 3D shoe is complete', () => {
    const points = parts.reduce((n, [u, v]) => n + u * v, 0);
    assert.equal(Buffer.from(data, 'base64').length, points * 10, 'six bytes of position and four of light for each point');
    assert.ok(points < 65536, 'the triangles are numbered with 16 bits');
  });
});

describe('videos in the shop', () => {
  test('asking about a video names the pair by its ID, or carries the link of the video', () => {
    assert.equal(videoMessage({ id: '4', caption: 'x' }, P[0], 'https://s/#/videos/4'), productMessage(P[0]));
    assert.equal(videoMessage({ id: '4', caption: 'Fresh lot\n50 pairs' }, null, 'https://s/#/videos/4'), 'Assalam o Alaikum! Mujhe is video wala pair chahiye: Fresh lot 50 pairs\nhttps://s/#/videos/4');
  });
  test('small tiles ask for a small first picture', () => {
    assert.equal(img('https://res.cloudinary.com/c/video/upload/so_0,c_limit,w_720,h_1280,q_auto/a/b.jpg', 400), 'https://res.cloudinary.com/c/video/upload/so_0,c_limit,w_400,q_auto,f_jpg/a/b.jpg');
    // The picture of a video must be asked for as a picture, else Cloudinary sends the whole video.
    const v = 'https://res.cloudinary.com/c/video/upload/';
    assert.equal(still(`${v}so_1,c_fill,w_480,h_480,q_auto/a/b.jpg`), `${v}so_1,c_fill,w_480,h_480,q_auto,f_jpg/a/b.jpg`);
    assert.equal(still(`${v}so_0,c_limit,w_720,h_1280,q_auto,f_jpg/a/b.jpg`), `${v}so_0,c_limit,w_720,h_1280,q_auto,f_jpg/a/b.jpg`);
    for (const other of [`${v}du_90,c_limit/a/b.mp4`, 'https://lh3.googleusercontent.com/d/x', '']) assert.equal(still(other), other);
    assert.equal(still(null), '');
  });
});
