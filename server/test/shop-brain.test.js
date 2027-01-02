// How the shop understands shoes and customers by itself: no server, no AI, no page.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { allBrands, allSizes, bagTotals, filterProducts, normSize, orderMessage, sizeText } from '../../netlify/public/shop/lib.js';
import { answer, diff, matchQuiz, news, outfitFor, pick, shoesFor, sizeHelp, understand } from '../../netlify/public/shop/smart.js';
import { coloursOf, forYou, kindOf, similar } from '../../netlify/public/shop/traits.js';
import { parseSizes } from '../src/services/productImport.js';
import { eurSizes, joinThirds } from '../src/lib/sizes.js';

const shoe = (sku, o = {}) => ({ sku, name: `${o.brand || 'Nike'} ${sku}`, brand: 'Nike', gender: 'men', type: 'Running Shoe', color: 'Black / White', sizes: ['42'], price: 7000, condition: 'A', images: ['https://x/1.jpg'], added_at: '2027-01-01', ...o });
const P = [
  shoe('run-black'),
  shoe('run-red', { color: 'Red / White', price: 9000, brand: 'Brooks', sizes: ['43'] }),
  shoe('trail', { type: 'Trail Running Shoes', color: 'Navy / Teal', brand: 'HOKA', price: 12000, sizes: ['44'] }),
  shoe('casual-white', { type: 'Lifestyle Sneaker', color: 'White', gender: 'unisex', brand: 'adidas', price: 6000, sizes: ['42', '42.5'] }),
  shoe('gym', { type: 'Training Shoe', color: 'Grey / Orange', gender: 'women', brand: 'Reebok', price: 5000, sizes: ['38'] }),
  shoe('uk', { type: 'Running Shoes', color: 'Triple Black', gender: 'men', brand: 'Saucony', price: 8000, sizes: ['UK 7.5'], eur: ['41'] }),
];
const skus = (l) => l.map((x) => x.sku ?? x.p.sku);

describe('sizes with thirds', () => {
  test('a file with "44 2/3" keeps the size in one piece', () => {
    assert.deepEqual(parseSizes('44 2/3'), ['44 2/3']);
    assert.deepEqual(parseSizes('41 1/3 | 44 2/3'), ['41 1/3', '44 2/3']);
    assert.deepEqual(parseSizes('41/42'), ['41', '42']);
    assert.deepEqual(parseSizes('UK 8 / UK 9, 41 1/3'), ['UK 8', 'UK 9', '41 1/3']);
  });
  test('sizes that were torn apart before are read as what they are', () => {
    assert.deepEqual(joinThirds(['44 2', '3']), ['44 2/3']);
    assert.deepEqual(joinThirds(['42', 'EU 45 1', '3']), ['42', 'EU 45 1/3']);
    assert.deepEqual(joinThirds(['3', 'UK 4']), ['3', 'UK 4'], 'a real size 3 stays');
  });
  test('and shown so', () => {
    assert.equal(normSize('EU 44 2/3'), '44 2/3');
    assert.equal(sizeText('44 2/3'), 'EUR 44 2/3');
    assert.deepEqual(allSizes([{ sizes: ['45', '44 2/3', '44', '44.5'] }]), ['44', '44.5', '44 2/3', '45']);
  });
  test('the European size of a pair that is labelled UK', () => {
    assert.deepEqual(eurSizes(['UK 7.5'], 'men'), ['41']);
    assert.deepEqual(eurSizes(['UK 5'], 'women'), ['37.5']);
    assert.deepEqual(eurSizes(['42'], 'men'), [], 'nothing to add');
    assert.deepEqual(eurSizes(['9'], null), [], 'a plain 9 may be UK or US: no guess');
  });
});

describe('finding shoes', () => {
  test('colour, type, several sizes, offers, price range', () => {
    assert.deepEqual(skus(filterProducts(P, { color: 'black' })), ['run-black', 'uk']);
    assert.deepEqual(skus(filterProducts(P, { type: 'running' })), ['run-black', 'run-red', 'uk']);
    assert.deepEqual(skus(filterProducts(P, { size: '43,44' })), ['run-red', 'trail']);
    assert.deepEqual(skus(filterProducts(P, { size: '41' })), ['uk'], 'a UK 7.5 is a 41');
    assert.deepEqual(skus(filterProducts([...P, shoe('cheap', { was: 9000 })], { offer: '1' })), ['cheap']);
    assert.deepEqual(skus(filterProducts(P, { min: 8500, max: 9500 })), ['run-red']);
    assert.deepEqual(skus(filterProducts(P, { sort: 'popular' }, ['trail', 'gym'])).slice(0, 3), ['trail', 'gym', 'run-black']);
  });
  test('one brand in two spellings is one brand', () => {
    assert.deepEqual(allBrands([shoe('a', { brand: 'PUMA' }), shoe('b', { brand: 'PUMA' }), shoe('c', { brand: 'Puma' })]), ['PUMA']);
  });
  test('more than one of the same pair', () => {
    const items = [{ ...P[0], size: '42', qty: 2 }, { ...P[1], size: '43' }];
    assert.deepEqual(bagTotals(items, { delivery_charge: 520 }), { shoes: 23000, delivery: 1560, unpriced: false });
    const m = orderMessage(items, { name: 'A', phone: '1', address: 'x', city: 'y', province: 'z' }, { delivery_charge: 520 });
    assert.match(m, /^Assalam o Alaikum! Mujhe yeh 3 pairs order karne hain:\n1\. run-black .*, PKR 7,000 x 2 = PKR 14,000\n/);
    assert.match(m, /Total: PKR 23,000/);
  });
});

describe('what a shoe is', () => {
  test('colours', () => {
    const c = (color) => coloursOf({ color });
    assert.deepEqual(c('Black / White'), ['black', 'white']);
    assert.deepEqual(c('Triple Black'), ['black']);
    assert.deepEqual(c('Off White / Gum'), ['cream']);
    assert.deepEqual(c('Charcoal / Rust Orange'), ['grey', 'orange']);
    assert.deepEqual(c('Black / Red Sole'), ['black']);
    assert.deepEqual(c('Black / Rose Gold / Gum'), ['black', 'pink']);
    assert.deepEqual(c('white and lime'), ['white', 'green']);
    assert.deepEqual(c('Navy Blue'), ['blue']);
    assert.deepEqual(c(null), []);
  });
  test('types, as the inventory writes them', () => {
    const k = (type) => kindOf({ type });
    for (const [type, kind] of Object.entries({
      'running shoe': 'running', 'Ultra Max-Cushion': 'running', 'Daily Neutral Trainer': 'running', 'Everyday Running / Training': 'running', 'Trail Running Shoes': 'trail',
      'Training Shoe': 'training', 'Weightlifting Shoe': 'training', 'Flexible Training / Casual': 'training', 'Casual Sneakers': 'casual', 'Lifestyle / Retro Y2K': 'casual', 'athletic sneaker': 'casual',
      'Max-Cushion Road / Walking': 'walking', 'Golf Shoe': 'sport', 'Turf Trainer': 'sport', 'Cricket gripper (rubber studs)': 'sport', 'Indoor Court Shoe': 'sport', 'Oxford dress shoe': 'formal',
    })) assert.equal(k(type), kind, type);
    assert.equal(k(null), null);
  });
});

describe('understanding a wish in English, Roman Urdu and Urdu', () => {
  const u = (t) => understand(t, P);
  test('size, colour, type, budget, gender, brand', () => {
    assert.partialDeepStrictEqual(u('black running shoes under 8000 size 42 for men'), { colours: ['black'], kind: 'running', max: 8000, size: '42', gender: 'men' });
    assert.partialDeepStrictEqual(u('mujhe kala joota chahiye 42 number 8 hazar tak gym ke liye'), { colours: ['black'], kind: 'training', max: 8000, size: '42', lang: 'roman' });
    assert.partialDeepStrictEqual(u('مجھے سفید جوتا چاہیے ۴۲ نمبر ۸۰۰۰ تک'), { colours: ['white'], max: 8000, size: '42', lang: 'ur' });
    assert.partialDeepStrictEqual(u('hoka 44 dikhao'), { brand: 'HOKA', size: '44' });
    assert.partialDeepStrictEqual(u('uk 7.5 ladies'), { size: 'UK 7.5', gender: 'women' });
    assert.partialDeepStrictEqual(u('5 se 8 hazar ke beech'), { min: 5000, max: 8000 });
    assert.partialDeepStrictEqual(u('between 5000 and 8000'), { min: 5000, max: 8000 });
    assert.partialDeepStrictEqual(u('budget 9k'), { max: 9000 });
    assert.partialDeepStrictEqual(u('sab se sasta pair'), { sort: 'low' });
    assert.partialDeepStrictEqual(u('9000 se zyada wale'), { min: 9000, max: null });
    assert.equal(u('new balance 1080').max, null, 'a model number is not a budget');
    assert.equal(u('hello').found, 0);
  });
  test('an answer names only what is there, and says so when nothing fits exactly', () => {
    const a = answer('black running 42', P, {});
    assert.deepEqual(a.skus[0], 'run-black');
    assert.equal(a.exact, true);
    const b = answer('pink trail shoes size 44', P, {});
    assert.equal(b.exact, false);
    assert.equal(b.skus[0], 'trail');
    assert.match(b.reply, /no exact|not exactly/i);
    const c = answer('formal shoes for a wedding', P, {});
    assert.deepEqual(c.skus, []);
    assert.match(answer('shadi ke liye formal joota', P, {}).reply, /nahi/i);
  });
  test('questions about delivery are answered from the real terms, others go to WhatsApp', () => {
    const terms = { delivery_charge: 520, payment_method: 'Easypaisa' };
    assert.match(answer('delivery charges kitne hain?', P, { terms }).reply, /520/);
    assert.match(answer('can I exchange it?', P, { terms }).reply, /WhatsApp/);
  });
  test('a model that is not in stock is not replaced in silence', () => {
    const list = [...P, shoe('nb', { brand: 'New Balance', name: 'New Balance 990v5' }), shoe('max', { name: 'Nike Air Max SC' })];
    assert.equal(answer('new balance 1080', list, {}).exact, false);
    assert.deepEqual(answer('nike air max', list, {}).skus, ['max']);
    assert.equal(answer('nike air max', list, {}).exact, true);
  });
  test('a cricket shoe is not a golf shoe', () => {
    const list = [shoe('golf', { type: 'Golf Shoe' }), shoe('cricket', { type: 'Cricket gripper (rubber studs)' })];
    assert.deepEqual(answer('cricket shoes', list, {}).skus, ['cricket']);
    assert.equal(answer('tennis shoes', list, {}).exact, false);
  });
  test('"what goes with blue jeans" asks for an outfit, not for blue shoes', () => {
    const a = answer('what goes with blue jeans?', P, {});
    assert.equal(a.skus[0], 'casual-white');
    assert.equal(a.link, '#/outfit');
  });
  test('a size or budget the customer gave is never dropped silently', () => {
    for (const { p, miss } of pick(P, understand('size 47 running', P)).list) assert.ok(miss.includes('size'), p.sku);
  });
});

describe('choosing', () => {
  test('matchmaker: says what fits and what does not', () => {
    const r = matchQuiz(P, { gender: 'men', kind: 'running', colours: ['black'], max: 8000, size: '42' });
    assert.equal(r[0].p.sku, 'run-black');
    assert.ok(r[0].why.length >= 4);
    assert.deepEqual(r[0].miss, []);
    assert.ok(!skus(r).includes('gym'), 'women only');
  });
  test('similar pairs, and pairs for a customer who looked at some', () => {
    assert.equal(similar(P[0], P)[0].sku, 'uk');
    assert.ok(!skus(similar(P[0], P)).includes('run-black'));
    assert.deepEqual(forYou(P, {}), [], 'nothing known: nothing pretended');
    assert.ok(['run-red', 'uk'].includes(forYou(P, { recent: [P[0]] })[0].sku));
  });
  test('comparing: rows that differ are marked', () => {
    const rows = diff([P[0], P[1]]);
    assert.ok(rows.find((r) => r.label === 'Price').differs);
    assert.ok(!rows.find((r) => r.label === 'Type').differs);
  });
  test('size help from the length of the foot', () => {
    assert.partialDeepStrictEqual(sizeHelp({ cm: 27, gender: 'men' }), { us: 9, uk: 8.5, eu: 42.5 });
    assert.partialDeepStrictEqual(sizeHelp({ cm: 26.7, gender: 'men' }), { us: 9 }, 'rounded up, never down');
    assert.partialDeepStrictEqual(sizeHelp({ cm: 24, gender: 'women' }), { us: 7, uk: 5, eu: 37.5 });
    assert.partialDeepStrictEqual(sizeHelp({ cm: 27, gender: 'men', fit: 'roomy' }), { us: 9.5 });
    assert.partialDeepStrictEqual(sizeHelp({ size: 'UK 8', gender: 'men' }), { eu: 42, us: 8.5 });
    assert.equal(sizeHelp({ cm: 12, gender: 'men' }), null);
    assert.equal(sizeHelp({ cm: 40, gender: 'men' }), null);
  });
  test('outfits: clothes for a shoe, shoes for clothes; clothes are never offered for sale', () => {
    const o = outfitFor(P[1], 'casual');
    assert.ok(o.top && o.bottom && o.why);
    assert.equal(shoesFor(P, { clothes: ['blue'], style: 'casual' })[0].sku, 'casual-white');
  });
});

describe('news about what a customer saved', () => {
  const saved = { wish: { 'run-black': { name: 'A', price: 8000 }, sold: { name: 'B', price: 5000 }, 'run-red': { name: 'C', price: 8000 } }, searches: [{ id: '1', params: { size: '44' }, seen: [] }, { id: '2', params: { size: '42' }, seen: ['run-black', 'casual-white'] }] };
  test('cheaper, sold, and new pairs for a saved search; a higher price is not news', () => {
    const n = news(P, saved, filterProducts);
    assert.deepEqual(n.cheaper.map((x) => [x.sku, x.was, x.price]), [['run-black', 8000, 7000]]);
    assert.deepEqual(n.sold.map((x) => x.sku), ['sold']);
    assert.deepEqual(n.searches, [{ id: '1', skus: ['trail'] }]);
  });
});
