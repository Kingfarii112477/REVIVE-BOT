// Pure functions: language detection, speech text, Pakistani address validation, Ogg/Opus, captions and photo order.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeOggOpus, encodeOggOpus, oggOpusDuration, oggPackets, opusInfo, parseWav, pcmRms } from '../src/lib/audio.js';
import { detectLanguage, normalizeLanguage, numbersHeard, numbersIn, sameNumbers, speechLanguage, speechText, textSimilarity } from '../src/lib/language.js';
import {
  provinceForCity, validateAddress, validateMobile, validateName, validatePostalCode, validateProvince,
} from '../src/lib/pakistan.js';
import { normalizeReference, referenceProblem } from '../src/services/payments.js';
import { orderedPhotos, sellingPoints, spotlightCaption } from '../src/services/spotlight.js';
import { toneWav } from './helpers.js';
import { buildSystemPrompt, lastQuestionOf } from '../src/agent/prompt.js';
import { DEFAULT_SETTINGS } from '../src/services/settings.js';
import { shoeKinds } from '../src/agent/tools.js';
import { SIZE_CHART_TEXT, explainSize, matchListedSize, parseSize, sizeEquivalents, sizeLabels } from '../src/lib/sizes.js';
import { bundleOffer } from '../src/services/bundles.js';

describe('language detection', () => {
  test('scripts and Roman Urdu', () => {
    assert.equal(detectLanguage('مجھے Nike کا سائز 42 والا جوتا چاہیے').language, 'ur');
    assert.equal(detectLanguage('mujhe nike ka 42 size chahiye').language, 'roman_urdu');
    assert.equal(detectLanguage('I want size 42 please').language, 'en');
    assert.deepEqual(detectLanguage('sochta hoon phir batata hoon'), { language: 'roman_urdu', confident: true });
    assert.equal(detectLanguage('Nike Air Force 1').confident, false, 'a product name says nothing about the language');
    assert.equal(detectLanguage('मुझे साइज़ 42 का जूता चाहिए').language, 'hi');
    assert.equal(detectLanguage('زه د 42 نمبر بوټ غواړم').language, 'ps');
    assert.equal(detectLanguage('من یک کفش سایز 42 می‌خواهم').language, 'fa');
    // English that uses words shared with Roman Urdu ("size", "rupees", "do", "order") stays English (found in a real voice test).
    for (const en of ['Yes, this pair is available in size 8. The price is 5500 rupees.', 'Do you have Nike in size 42?', 'Hi, I want RV-1023', 'Bhai do you have this?']) {
      assert.equal(detectLanguage(en).language, 'en', en);
    }
    for (const ru of ['Mujhe Nike ka size 42 wala shoe chahiye.', 'Han bhai price kya hai', 'Main ne order kiya tha', 'Mujhe this shoe chahiye in size 42', 'size 42 hai?']) {
      assert.equal(detectLanguage(ru).language, 'roman_urdu', ru);
    }
    assert.equal(normalizeLanguage('Farsi'), 'fa');
    assert.equal(normalizeLanguage('roman urdu'), 'roman_urdu');
    assert.equal(speechLanguage('roman_urdu'), 'ur', 'Roman Urdu is spoken as Urdu');
  });
  test('speech text and similarity', () => {
    assert.equal(speechText('*Price:* Rs. 5,500 👟\nhttps://x.y/z'), 'Price: 5500 rupees.');
    assert.ok(textSimilarity('جی بالکل، یہ جوتا سائز 8 میں دستیاب ہے', 'جی بالکل یہ جوتا سائز ۸ میں دستیاب ہے') > 0.95, 'Urdu digits and punctuation ignored');
    assert.ok(textSimilarity('size 42 available', 'something else entirely') < 0.5);
  });
  test('numbers must survive speech exactly', () => {
    assert.deepEqual(numbersIn('بله، این کفش در سایز ۸ موجود است. قیمت آن ۵۹۰۰ روپیه است.'), ['8', '5900']);
    assert.deepEqual(numbersIn('PKR 5,500 · UK 6.5 · साइज़ ८ · ۵٬۵۰۰ · ۶٫۵'), ['5500', '6.5', '8', '5500', '6.5']);
    assert.ok(sameNumbers('Size 8, PKR 5500', 'سائز ۸، قیمت ۵٬۵۰۰ روپے'));
    // A real Persian round trip turned 5500 into 5900: the similarity is 98%, but it must not pass.
    assert.ok(textSimilarity('قیمت آن 5500 روپیه است', 'قیمت آن ۵۹۰۰ روپیه است') > 0.9);
    assert.ok(!sameNumbers('قیمت آن 5500 روپیه است', 'قیمت آن ۵۹۰۰ روپیه است'));
    assert.ok(!sameNumbers('size 8, PKR 5500', 'size 8'), 'a missing number fails too');
    // The check of a spoken reply also accepts the word for exactly the same small number.
    assert.ok(numbersHeard('Nike Air Force 1 سائز 7، 5500 روپے', 'نائیکی ایئر فورس ون سائز سات، 5500 روپے'));
    assert.ok(numbersHeard('سائز 42 میں ائیر فورس ون، 5500 روپے', 'سائز 42 میں Air Force 1، 5500 روپے'), 'the other way round');
    assert.ok(numbersHeard('size 6.5', 'سائز ساڑھے چھ'));
    assert.ok(!numbersHeard('سائز 8، 5500 روپے', 'سائز سات، 5500 روپے'));
    assert.ok(!numbersHeard('5500 روپے', '5900 روپے'));
    assert.ok(!numbersHeard('سائز 8', 'سائز 8، 5500 روپے'), 'an extra number fails');
  });
});

describe('customer details (Pakistan)', () => {
  test('validation and province inference', () => {
    assert.deepEqual(validateMobile('0300-1234567'), { ok: true, value: '923001234567' });
    assert.equal(validateMobile('12345').ok, false);
    assert.equal(validateName('Ali').ok, false, 'full name needed');
    assert.equal(validateName('Ali Khan').ok, true);
    assert.equal(validateAddress('DHA', 'Lahore').ok, false);
    assert.equal(validateAddress('Lahore', 'Lahore').ok, false, 'the city alone is not an address');
    assert.equal(validateAddress('House 12, Street 4, DHA Phase 5', 'Lahore').ok, true);
    assert.equal(provinceForCity('Peshawar'), 'Khyber Pakhtunkhwa');
    assert.equal(provinceForCity('quetta'), 'Balochistan');
    assert.equal(validateProvince('kpk').value, 'Khyber Pakhtunkhwa');
    assert.equal(validatePostalCode('54000').ok, true);
    assert.equal(validatePostalCode('5400').ok, false);
  });
  test('transaction IDs', () => {
    assert.equal(normalizeReference('TID: 0459-998-887'), '0459998887');
    assert.equal(normalizeReference('trx id ٠٤٥١٢٣٤٥٦٧'), '0451234567', 'Arabic-Indic digits');
    assert.match(referenceProblem('03001234567'), /phone number/);
    assert.match(referenceProblem('03450000001', { accountNumber: '0345-0000001' }), /our account number/);
    assert.match(referenceProblem('123'), /does not look like/);
    assert.equal(referenceProblem('0451234567'), null);
  });
});

describe('Ogg/Opus voice notes', () => {
  test('WAV from TTS is encoded to a valid mono Ogg/Opus file and decodes back', () => {
    const w = parseWav(toneWav(2, 24000));
    const { ogg, durationSec } = encodeOggOpus(w.pcm, w.sampleRate);
    assert.ok(Math.abs(durationSec - 2) < 0.001);
    assert.ok(ogg.subarray(0, 4).equals(Buffer.from('OggS')));
    const info = opusInfo(ogg);
    assert.deepEqual([info.channels, info.inputRate, info.preSkip], [1, 24000, 312]);
    assert.ok(Math.abs(oggOpusDuration(ogg) - 2) < 0.001);
    const packets = oggPackets(ogg);
    assert.equal(packets[0].subarray(0, 8).toString(), 'OpusHead');
    assert.equal(packets[1].subarray(0, 8).toString(), 'OpusTags');
    assert.equal(packets.length, 2 + Math.ceil((2 * 48000 + 312) / 960), '20 ms frames, plus the 312-sample encoder pre-skip');
    assert.ok(ogg.length < 16 * 1024 * 1024 && ogg.length < 20000, 'small enough for WhatsApp');
    const back = decodeOggOpus(ogg, { sampleRate: 16000 });
    assert.ok(Math.abs(back.durationSec - 2) < 0.05);
    assert.ok(pcmRms(back.pcm) > 1000, 'not silent');
  });
});

describe('product spotlight', () => {
  const p = {
    sku: 'RV-21', name: 'Nike Air Max 270', brand: 'Nike', model: 'Air Max 270', sizes: ['42', '43'], price: 6500, condition_grade: 'A+ grade',
    color: 'Black', material: 'mesh', quantity: 1, stock_status: 'low_stock', is_retail: true, is_wholesale: true, wholesale_price: 5000,
    selling_points: ['Big Air cushioning', '100% original guaranteed', 'Lightweight daily wear'],
  };
  test('caption follows the template and drops claims the shop cannot prove', () => {
    const c = spotlightCaption(p);
    assert.equal(c.split('\n')[0], '👟 *REVIVE PK – PRODUCT SPOTLIGHT*');
    assert.match(c, /🔥 \*Nike Air Max 270\*/);
    assert.match(c, /✨ \*WHY YOU'LL LOVE IT:\*\n✅ Big Air cushioning\n✅ Lightweight daily wear\n✅ Colour: Black/);
    assert.ok(!/original/i.test(c), 'no authenticity claim');
    assert.match(c, /📏 Size: 42, 43\n💰 Price: PKR 6,500\n📦 Quality: A\+ grade/);
    assert.match(c, /⚡ Only 1 left in stock/);
    assert.match(c, /♻️ Premium Imported Pre-Loved Footwear\.\n\nWould you like to reserve this pair\?$/);
    assert.ok(!c.includes('5,000'), 'retail caption has no wholesale price');
    assert.match(spotlightCaption(p, { audience: 'wholesale' }), /PKR 5,000 per pair \(wholesale\)/);
    assert.match(spotlightCaption({ ...p, quantity: 0, stock_status: 'out_of_stock' }), /out of stock[\s\S]*show similar pairs/);
    assert.match(spotlightCaption({ ...p, price: null }), /Price: confirmed by our team/);
    assert.deepEqual(sellingPoints({ name: 'x', selling_points: [] }), []);
  });
  test('photos: cover first, then by angle; excluded and repeated files are skipped; batches', () => {
    const imgs = [
      { id: 1, position: 0, url: 'a', public_id: 'a', angle: 'side' },
      { id: 2, position: 1, url: 'b', public_id: 'b', angle: 'sole' },
      { id: 3, position: 2, url: 'c', public_id: 'c', angle: 'front' },
      { id: 4, position: 3, url: 'd', public_id: 'd', angle: 'pair', excluded: true },
      { id: 5, position: 4, url: 'c', public_id: 'c', angle: 'front' },
      { id: 6, position: 5, url: 'e', public_id: 'e', angle: null },
    ];
    assert.deepEqual(orderedPhotos(imgs).photos.map((i) => i.id), [1, 3, 2, 6]);
    assert.deepEqual(orderedPhotos(imgs, 2), { photos: [imgs[0], imgs[2]], remaining: 2 });
  });
});

test('shoe sizes: UK, US, EUR, JP and centimetres are the same size by the owner\'s chart', () => {
  assert.deepEqual(['10 US', 'US10', 'u.s. 10', '28cm', 'JP 280', '28', 'eur 42 2/3', 'EU42,5', '44', '9.5', 'UK7.5'].map(parseSize), [
    { system: 'US', n: 10 }, { system: 'US', n: 10 }, { system: 'US', n: 10 }, { system: 'CM', n: 28 }, { system: 'CM', n: 28 }, { system: 'CM', n: 28 },
    { system: 'EU', n: 42.5 }, { system: 'EU', n: 42.5 }, { system: 'EU', n: 44 }, { system: null, n: 9.5 }, { system: 'UK', n: 7.5 },
  ]);
  assert.equal(parseSize('large'), null);
  for (const men of ['US 10', '10 US', 'UK 9.5', '28 cm', 'JP 28', 'EUR 44', '44']) {
    assert.equal(matchListedSize(men, ['43', '44', '45'], 'men'), '44', men);
    assert.equal(matchListedSize(men, ['UK 9', 'UK 9.5'], null), 'UK 9.5', men);
  }
  assert.equal(matchListedSize('US 8', ['38.5', '41'], 'women'), '38.5', "women have their own chart");
  assert.equal(matchListedSize('US 8', ['38.5', '41'], 'men'), '41');
  assert.equal(matchListedSize('40', ['UK7'], 'women'), 'UK7');
  assert.equal(matchListedSize('10', ['44', '44.5'], 'men'), null, 'UK 10 or US 10: never picked for the customer');
  assert.equal(matchListedSize('10', ['42', '44'], 'men'), '44');
  assert.equal(matchListedSize('UK 8', ['UK 7'], 'men'), null);
  assert.equal(matchListedSize('large', ['Large'], null), 'Large');
  const own = 'Nike running shoe. Size: EUR 44 / UK 9 / 28 cm. Condition: pre-loved.';
  assert.equal(sizeEquivalents('44', 'men', own), "EUR 44 = UK 9 = 28 cm (this pair's own label)", 'the pair itself counts more than the chart');
  assert.equal(matchListedSize('UK 9', ['44'], 'men', own), '44');
  assert.equal(matchListedSize('UK 9', ['44'], 'men'), null);
  assert.equal(matchListedSize('UK 8', ['44'], 'men', own), null);
  assert.equal(sizeEquivalents('44', 'men'), 'EUR 44 = UK 9.5 = US 10 = 28 cm');
  assert.equal(sizeEquivalents('UK 7', 'women'), 'EUR 40 = UK 7 = US 9 = 26 cm');
  assert.equal(sizeEquivalents('28', 'kids'), null);
  assert.match(SIZE_CHART_TEXT, /men: 39\/5\.5\/6\/24, .*44\/9\.5\/10\/28.*Women: 35\/3\/5\/22, .*38\.5\/6\/8\/25/);
  assert.match(explainSize('10', null), /UK 10 = EUR 44\.5 or US 10 = EUR 44 in our size chart.*pairs for both are included/);
  assert.match(explainSize('8', 'women'), /ask which one/);
  assert.equal(explainSize('44', null), null, 'nothing converted');
  assert.deepEqual(sizeLabels('44', { near: true }).men.filter((x) => /^eur[\d.]+$/.test(x)), ['eur43.5', 'eur44.5', 'eur43'], 'half a size next to 44');
  assert.ok(shoeKinds('Sports shoes').includes('running'));
  assert.ok(shoeKinds('casual').includes('lifestyle'));
  for (const real of ['running', 'Nike sports', 'formal', '', undefined]) assert.equal(shoeKinds(real), null, String(real));
});

test("bundle discount: the owner's percentage, capped by the minimum profit margin", () => {
  const S = { bundle_enabled: true, bundle_two_pairs_percent: 10, bundle_three_pairs_percent: 15, min_profit_margin_percent: 35 };
  const two = [{ unit_price: 6000, quantity: 1, purchase_price: 3000 }, { unit_price: 4000, quantity: 1, purchase_price: 2000 }];
  assert.deepEqual(bundleOffer(two, S), { pairs: 2, discount: 1000, percent: 10, reason: 'ok' });
  const thin = [{ unit_price: 6000, quantity: 1, purchase_price: 3800 }, { unit_price: 4000, quantity: 1, purchase_price: 2600 }];
  const capped = bundleOffer(thin, S);
  assert.equal(capped.reason, 'capped_by_margin');
  assert.equal(capped.discount, 150, '10000 − 6400/0.65 = 153.8, rounded down to PKR 10');
  assert.ok((10000 - capped.discount - 6400) / (10000 - capped.discount) >= 0.35);
  assert.equal(bundleOffer([{ unit_price: 5000, quantity: 2, purchase_price: 3400 }], S).reason, 'margin', 'already under 35%');
  assert.equal(bundleOffer([{ unit_price: 5000, quantity: 3, purchase_price: 1000 }], S).discount, 2250, '15% for 3 pairs');
  assert.equal(bundleOffer([{ unit_price: 5000, quantity: 1, purchase_price: 1000 }], S).reason, 'one_pair');
  assert.equal(bundleOffer([{ unit_price: 5000, quantity: 2, purchase_price: null }], S).reason, 'missing_purchase_price');
  assert.equal(bundleOffer(two, { ...S, bundle_enabled: false }).reason, 'off');
  assert.equal(bundleOffer(two, { ...S, min_profit_margin_percent: 50 }).discount, 0, '50% margin: no room at a 50% margin');
});

test('captionFacts: price and sizes the owner wrote in a social media caption', async () => {
  const { captionFacts } = await import('../src/services/social.js');
  const { open, seal } = await import('../src/lib/secretBox.js');
  const cases = [
    ['Nike AF1 size 42 price 6500', 6500, ['42']],
    ['Rs 5,500/- UK 8', 5500, ['UK 8']],
    ['Size: UK 7, 7.5 & 8 | Price 8000', 8000, ['UK 7', 'UK 7.5', 'UK 8']],
    ['Sizes 41 42 43 rate 4,200', 4200, ['41', '42', '43']],
    ['Jordan 4 EU 44 PKR 12000', 12000, ['EU 44']],
    ['قیمت: ۶۵۰۰ روپے size 9', 6500, ['9']],
    ['Only 2 left! 1500 followers 🎉', null, []],
    ['', null, []],
  ];
  for (const [caption, price, sizes] of cases) assert.deepEqual(captionFacts(caption), { price, sizes }, caption);
  const sealed = seal('page-token-123');
  assert.ok(!sealed.includes('page-token'));
  assert.notEqual(seal('page-token-123'), sealed, 'a fresh IV every time');
  assert.equal(open(sealed), 'page-token-123');
  assert.throws(() => open(`${sealed.slice(0, -4)}AAAA`));
});

test('the AI is told which question it asked last, so that it does not ask it again', () => {
  const ai = (body, more = {}) => ({ direction: 'outbound', sender: 'ai', type: 'text', body, ...more });
  const user = { direction: 'inbound', sender: 'customer', type: 'text', body: 'ok' };
  assert.equal(lastQuestionOf([ai('UK 8 hai. Yeh pair book kar doon?'), user]), 'Yeh pair book kar doon?');
  assert.equal(lastQuestionOf([ai('جی، موجود ہے۔ کیا بک کر دوں؟', { type: 'audio' }), user]), 'کیا بک کر دوں؟');
  assert.equal(lastQuestionOf([ai('Size kya hai? 😊'), user]), 'Size kya hai? 😊');
  assert.equal(lastQuestionOf([ai('Size kya hai?'), user, ai('Ji, mojood hai.'), user]), null);
  assert.equal(lastQuestionOf([ai('Kya chahiye?', { sender: 'system' }), user]), null);
  assert.equal(lastQuestionOf([user]), null);
  const prompt = (more) => buildSystemPrompt({ settings: DEFAULT_SETTINGS, customer: { wa_id: '923001112233', tags: [] }, conversation: {}, recentOrders: [], ...more });
  assert.match(prompt({ lastQuestion: 'Yeh pair book kar doon?' }), /already asked: "Yeh pair book kar doon\?"/);
  assert.doesNotMatch(prompt({}), /already asked: /);
  assert.match(prompt({}), /PKR 520 PER PAIR[^\n]*1 pair PKR 520, 2 pairs PKR 1,040, 3 pairs PKR 1,560/, 'the AI knows the advance for each number of pairs');
});
