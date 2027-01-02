// The shop's own understanding of customers: wishes in English, Roman Urdu and Urdu, the matchmaker, comparing, size help and
// outfits. It works on the phone with the real list of shoes, costs nothing and needs no AI. Covered by shop-brain.test.js.
import { CM, MEN, WOMEN } from './chart.js';
import { allBrands, hasSize, normSize, pkr, priceText, sizeLabel, sizeText } from './lib.js';
import { COLOURS, KINDS, coloursOf, kindOf, suits } from './traits.js';

// ---------------------------------------------------------------- understanding a wish
const digits = (t) => t.replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x6f0).replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660);
// \b does not know Urdu letters: words of both scripts stand between anything that is not a letter.
const words = (list) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`, 'iu');
const COLOUR_WORDS = Object.entries(COLOURS).map(([k, [, , en, ur]]) => [k, new RegExp(words(`${en}|${ur}`).source, 'giu')]);
const KIND_WORDS = [
  ['trail', 'trail|hiking|hike|mountain|pahar\\w*|ہائیکنگ|پہاڑ\\p{L}*'],
  ['running', 'run|running|runner|jogging|jog|marathon|daur\\w*|bhaag\\w*|دوڑ\\p{L}*|رننگ'],
  ['training', 'gym|workout|training|exercise|weights?|crossfit|kasrat|جم|ورزش'],
  ['walking', 'walk|walking|chaln\\w*|paidal|واک|چلنے|پیدل'],
  ['sport', 'cricket|football|futsal|tennis|badminton|golf|basketball|turf|کرکٹ|فٹ بال'],
  ['formal', 'formal|office shoes?|dress shoes?|wedding|shadi|shaadi|suit|فارمل|شادی'],
  ['casual', 'casual|lifestyle|street ?wear|daily wear|sneakers?|college|university|uni|rozana|rozmarra|روزمرہ|روزانہ|کیجول'],
].map(([k, w]) => [k, words(w)]);
const GENDER_WORDS = [
  ['women', words("women'?s?|woman|ladies|lady|female|girls?|aurat\\w*|khawateen|zanana|lark[iy]\\w*|wife|begum|زنانہ|خواتین|لڑکی\\p{L}*|عورت\\p{L}*")],
  ['men', words("men'?s?|man|male|gents|boys?|mard\\w*|lark[ae]\\w*|husband|shohar|مردانہ|مرد\\p{L}*|لڑک[اے]")],
];
const SORT_WORDS = [['low', words('cheap|cheapest|sast[aei]|low price|kam price|kam qeemat|سست[اےی]')], ['new', words('new|newest|latest|nay[aei]|naye|نئ[ےی]|نیا')], ['popular', words('popular|trending|famous|mash?hoor|مشہور')]];
const ALIASES = { 'new balance': 'nb|new ?balance|نیو بیلنس', nike: 'nike|naik|نائیک[یی]?', adidas: 'adidas|addidas|adids|ایڈیڈاس', asics: 'asics|asic|ایسکس', 'under armour': 'ua|under ?armou?r', hoka: 'hoka|hoka one one', on: 'on cloud|oncloud|on running|cloud ?\\w*' };
const ASK = {
  delivery: words('deliver\\w*|shipping|courier|dc|ڈیلیوری'), payment: words('payment|pay|cod|cash on delivery|advance|easypaisa|jazzcash|ادائیگی'), exchange: words('exchange|return|refund|wapas\\w*|tabdeel|واپس\\p{L}*|تبدیل'),
  wholesale: words('wholesale|bulk|lot|resell\\w*|holsale|ہول ?سیل'), original: words('original|fake|copy|first copy|asli|naqli|اصلی|نقلی'), order: words('order status|my order|tracking|mera order|track'),
};
const OUTFIT = words('goes? with|match(?:es|ing)? with|wear with|outfits?|jeans|trousers|pants|hoodie|kurta|shalwar|shirt|k[ey]? saa?th|جینز|کرتا|شلوار|کے ساتھ');
const STOP = new Set('the for with what and want need show me my go on in to is it good best shoe shoes pair pairs size number no any some please new free all one you have do of or are can at by hai hain ka ki ke ko mein unknown'.split(' '));
const ROMAN = words('hai|hain|hen|mujhe|mujy|mjy|chahiye|chahye|joot[aeiy]\\w*|dikha\\w*|ka|ki|ke|ky|kya|acha|liye|liay|mein|wal[aei]|tak|kitn[aei]|konsa|aur|sab|nahi|bhai|koi|hazar|number ka');
export const langOf = (t) => (/[\u0600-\u06ff]/.test(t) ? 'ur' : ROMAN.test(t) ? 'roman' : 'en');

const THOUSAND = 'k|hazar|hazaar|thousand|ہزار';
const money = (n, unit) => Math.round(Number(n.replace(/,/g, '')) * (unit ? 1000 : 1));
const AMOUNT = `(?:rs\\.?|pkr|روپے)?\\s*(\\d+(?:,\\d{3})*(?:\\.\\d+)?)\\s*(${THOUSAND})?`;

/** What a customer wants, as filters. found: how many things were understood. */
export function understand(raw, products) {
  let t = ` ${digits(String(raw || '')).toLowerCase()} `;
  const out = { lang: langOf(raw), colours: [], kind: null, size: null, min: null, max: null, gender: null, brand: null, sort: null, model: [], sport: null, asks: [], outfit: OUTFIT.test(t) };
  const take = (re, use) => { const m = re.exec(t); if (m && use(m) !== false) t = t.replace(m[0], ' '); return Boolean(m); };

  // Money before sizes: "42 number 8 hazar tak".
  take(new RegExp(`${AMOUNT}\\s*(?:-|to|and|se|aur|سے|اور)\\s*${AMOUNT}`, 'iu'), ([, a, ua, b, ub]) => {
    const hi = money(b, ub);
    const lo = money(a, ua || (Number(a) < 100 && hi >= 1000 ? ub || 'k' : ''));
    if (hi < 1000 || lo < 500 || lo >= hi) return false;
    Object.assign(out, { min: lo, max: hi });
    return true;
  });
  if (!out.max) {
    const one = new RegExp(`(under|below|max|upto|up to|within|budget|less than|above|over|more than|min)?[^\\d]{0,12}?${AMOUNT}\\s*(se zyada|se ziyada|se upar|se ooper|سے زیادہ|سے اوپر|tak|se kam|ke andar|تک|سے کم)?`, 'giu');
    for (const m of t.matchAll(one)) {
      const [, how, n, unit, after] = m;
      const v = money(n, unit);
      // "New Balance 1080" is a model, not a budget.
      if (v < (how || unit || after ? 1000 : 3000)) continue;
      out[/zy?i?yada|upar|ooper|زیادہ|اوپر/.test(after || '') || /above|over|more|min/.test(how || '') ? 'min' : 'max'] = v;
      t = t.replace(m[0], ' ');
      break;
    }
  }
  const size = (re, make) => !out.size && take(re, (m) => { const s = make(m); if (!s) return false; out.size = s; return true; });
  const within = (n, lo, hi) => Number(n) >= lo && Number(n) <= hi;
  size(/(\d{2}(?:\.\d)?)\s*cm\b/u, ([, n]) => within(n, 20, 33) && `${Number(n)} CM`);
  size(/\b(uk|us)\s*(?:size\s*)?(\d{1,2}(?:\.5)?)(?![\d.])/u, ([, s, n]) => within(n, 1, 16) && `${s.toUpperCase()} ${Number(n)}`);
  size(/(?<![\d.])(\d{1,2}(?:\.5)?)\s*(uk|us)\b/u, ([, n, s]) => within(n, 1, 16) && `${s.toUpperCase()} ${Number(n)}`);
  size(/(?<![\d.,])(3[4-9]|4[0-9])(\.5|\s+[12]\/3)?(?![\d.,])/u, ([, n, part]) => normSize(`${n}${part || ''}`));

  for (const [k, re] of Object.entries(ASK)) if (re.test(t)) out.asks.push(k);
  for (const brand of allBrands(products)) {
    const known = ALIASES[brand.toLowerCase()] || brand.toLowerCase().replace(/[^\w]+/g, '.?');
    if (!out.brand && take(words(known), () => true)) out.brand = brand;
  }
  for (const [k, re] of KIND_WORDS) if (!out.kind && take(re, (m) => { if (k === 'sport') out.sport = { کرکٹ: 'cricket', 'فٹ بال': 'football' }[m[0]] || m[0]; return true; })) out.kind = k;
  for (const [g, re] of GENDER_WORDS) if (!out.gender && take(re, () => true)) out.gender = g;
  for (const [s, re] of SORT_WORDS) if (!out.sort && take(re, () => true)) out.sort = s;
  // The longer colour name first: "off white" is not "white".
  for (const [k, re] of [...COLOUR_WORDS].sort((a, b) => (b[0] === 'cream') - (a[0] === 'cream'))) t = t.replace(re, () => { if (!out.colours.includes(k)) out.colours.push(k); return ' '; });
  // What is left may be a model: "air max", or a number like 1080 even when no such pair is here.
  const names = new Set(products.flatMap((p) => p.name.toLowerCase().split(/[\s/-]+/)));
  out.model = [...new Set(t.split(/[^\p{L}\p{N}.]+/u).map((w) => w.replace(/^\.+|\.+$/g, '')).filter((w) => w.length > 1 && !STOP.has(w) && (names.has(w) || (out.brand && /\d{2}/.test(w)))))];
  out.found = out.colours.length + (out.model.length ? 1 : 0) + ['kind', 'size', 'min', 'max', 'gender', 'brand', 'sort'].filter((k) => out[k]).length;
  return out;
}

// ---------------------------------------------------------------- choosing pairs
const WEIGHT = { size: 6, gender: 9, price: 5, kind: 4, colour: 3, brand: 3, model: 3 };
const sizes = (want) => (/ CM$/.test(want.size || '') ? (({ eu, uk, us }) => [`${eu}`, `UK ${uk}`, `US ${us}`])(sizeHelp({ cm: parseFloat(want.size), gender: want.gender || 'men' }) || {}) : [want.size]);

/** Scores every pair against a wish: why it fits, and what does not. */
function judge(p, want) {
  const why = [];
  const miss = [];
  const check = (key, ok, text) => (ok ? text && why.push(text) : miss.push(key));
  if (want.size) check('size', sizes(want).some((s) => hasSize(p, s)), `Your size: ${sizeLabel(p.sizes)}`);
  if (want.gender) check('gender', suits(p, want.gender), p.gender === want.gender ? (p.gender === 'men' ? 'For men' : 'For women') : '');
  if (want.max || want.min) check('price', p.price != null && p.price <= (want.max || Infinity) && p.price >= (want.min || 0), want.max ? `Within ${pkr(want.max)}` : `From ${pkr(want.min)}`);
  if (want.kind) check('kind', kindOf(p) === want.kind && (!want.sport || `${p.type} ${p.name}`.toLowerCase().includes(want.sport)), `${want.sport ? want.sport[0].toUpperCase() + want.sport.slice(1) : KINDS[want.kind]} shoe`);
  if (want.model?.length) check('model', want.model.every((w) => p.name.toLowerCase().includes(w)), p.name);
  if (want.brand) check('brand', p.brand?.toLowerCase() === want.brand.toLowerCase(), p.brand);
  const own = coloursOf(p);
  const hit = want.colours?.find((c) => own.includes(c));
  if (want.colours?.length) check('colour', hit, hit && (own[0] === hit ? `Mainly ${COLOURS[hit][0].toLowerCase()}` : `With ${COLOURS[hit][0].toLowerCase()}`));
  const score = (hit && own[0] === hit ? 1 : 0) - miss.reduce((n, k) => n + WEIGHT[k], 0);
  return { p, why, miss, score };
}
/** exact: pairs where everything fits. Otherwise the closest ones, each with what is different. */
export function pick(products, want, { popular = [], limit = 4 } = {}) {
  const rank = (p) => (popular.includes(p.sku) ? 0.5 : 0);
  const list = products.map((p) => judge(p, want)).sort((a, b) => b.score + rank(b.p) - a.score - rank(a.p) || (want.sort === 'low' ? (a.p.price ?? Infinity) - (b.p.price ?? Infinity) : 0));
  const exact = list.filter((x) => !x.miss.length);
  // A formal shoe has no near miss: a running shoe is not one.
  const near = list.filter((x) => x.miss.length <= 2 && !x.miss.includes('gender') && x.why.length && !(want.kind === 'formal'));
  return { exact: exact.length > 0, total: exact.length, list: (exact.length ? exact : near).slice(0, limit) };
}

const SAY = {
  en: {
    hit: (n, w) => `${n === 1 ? 'One pair fits' : `${n} pairs fit`}${w}.`, near: (w, m) => `There is no exact match${w} right now. These come closest, but ${m}.`, none: 'We do not have anything like that in stock right now. New stock comes often: save the search, or ask us on WhatsApp.',
    outfit: 'These go well with it. In the outfit page you can choose the colours of your clothes.', hello: 'Tell me what you are looking for: a size, a colour, a budget, or what you will use the shoes for.', miss: { size: 'the size', price: 'the price', kind: 'the type', colour: 'the colour', brand: 'the brand', model: 'the model' }, is: (l) => `${l} ${l.includes(' and ') ? 'are' : 'is'} different`, and: ' and ', cheap: 'These are the lowest prices in stock now.', fresh: 'These arrived last.', hot: 'These are the pairs customers look at most.',
    delivery: (t) => `The delivery charge is ${pkr(t.delivery_charge)} per pair, paid in advance. You pay for the shoes in cash when the parcel arrives. Ask our team on WhatsApp how long it takes to your city.`,
    payment: (t) => `You pay the delivery charge of ${pkr(t.delivery_charge)} per pair in advance${t.payment_method ? ` by ${t.payment_method}` : ''}, and the shoes in cash on delivery.`, wholesale: 'Yes, we sell in bulk too. Open the Wholesale page for the quantities and how it works.',
    order: 'Open "My orders" in Discover to see your orders.', team: 'Our team answers that on WhatsApp. Tap the button below.',
  },
  roman: {
    hit: (n, w) => `${n} ${n === 1 ? 'pair' : 'pairs'} bilkul match ${n === 1 ? 'karta hai' : 'karte hain'}${w}.`, near: (w, m) => `Abhi bilkul aisa pair nahi hai${w}. Yeh sab se qareeb hain, lekin ${m}.`, none: 'Abhi aisa koi joota stock mein nahi hai. Naya stock aata rehta hai: search save kar lein, ya WhatsApp par poochein.',
    outfit: 'Yeh is ke saath ache lagenge. Outfit page par apne kapron ke rang chun sakte hain.', hello: 'Batayein kya chahiye: size, rang, budget, ya joote kis kaam ke liye chahiye.', miss: { size: 'size', price: 'price', kind: 'type', colour: 'rang', brand: 'brand', model: 'model' }, is: (l) => `${l} alag hai`, and: ' aur ', cheap: 'Yeh is waqt sab se kam price wale hain.', fresh: 'Yeh sab se naye aaye hain.', hot: 'Customers yeh pairs sab se zyada dekh rahe hain.',
    delivery: (t) => `Delivery charge ${pkr(t.delivery_charge)} fi pair hai, pehle dena hota hai. Joote ke paise parcel milne par cash dein. Aap ke shehar tak kitna waqt lagega, yeh team WhatsApp par batayegi.`,
    payment: (t) => `Delivery charge ${pkr(t.delivery_charge)} fi pair pehle${t.payment_method ? ` ${t.payment_method} se` : ''}, aur joote ke paise parcel milne par cash.`, wholesale: 'Ji, wholesale bhi hai. Wholesale page par miqdaar aur tareeqa dekhein.',
    order: 'Apne orders Discover mein "My orders" par dekhein.', team: 'Iska jawab hamari team WhatsApp par degi. Neeche button dabayein.',
  },
  ur: {
    hit: (n, w) => `${n} ${n === 1 ? 'جوڑا بالکل موزوں ہے' : 'جوڑے بالکل موزوں ہیں'}${w}۔`, near: (w, m) => `ابھی بالکل ایسا جوڑا موجود نہیں${w}۔ یہ سب سے قریب ہیں، لیکن ${m}۔`, none: 'ابھی ایسا کوئی جوتا موجود نہیں۔ نیا اسٹاک آتا رہتا ہے: تلاش محفوظ کر لیں یا واٹس ایپ پر پوچھیں۔',
    outfit: 'یہ اس کے ساتھ اچھے لگیں گے۔ آؤٹ فٹ کے صفحے پر اپنے کپڑوں کے رنگ چن سکتے ہیں۔', hello: 'بتائیں کیا چاہیے: سائز، رنگ، بجٹ، یا جوتے کس کام کے لیے چاہییں۔', miss: { size: 'سائز', price: 'قیمت', kind: 'قسم', colour: 'رنگ', brand: 'برانڈ', model: 'ماڈل' }, is: (l) => `${l} مختلف ہے`, and: ' اور ', cheap: 'یہ اس وقت سب سے کم قیمت والے ہیں۔', fresh: 'یہ سب سے نئے آئے ہیں۔', hot: 'کسٹمر یہ جوڑے سب سے زیادہ دیکھ رہے ہیں۔',
    delivery: (t) => `ڈیلیوری چارج ${pkr(t.delivery_charge)} فی جوڑا ہے جو پہلے دینا ہوتا ہے۔ جوتوں کی رقم پارسل ملنے پر نقد دیں۔`,
    payment: (t) => `ڈیلیوری چارج ${pkr(t.delivery_charge)} فی جوڑا پہلے، اور جوتوں کی رقم پارسل ملنے پر نقد۔`, wholesale: 'جی، ہول سیل بھی ہے۔ تفصیل ہول سیل کے صفحے پر دیکھیں۔',
    order: 'اپنے آرڈر ڈسکور میں "My orders" پر دیکھیں۔', team: 'اس کا جواب ہماری ٹیم واٹس ایپ پر دے گی۔ نیچے بٹن دبائیں۔',
  },
};
/** Filters of the shop page that show the same wish. */
export const paramsOf = (w) => Object.fromEntries(Object.entries({
  q: w.model?.join(' '), color: w.colours?.join(','), type: w.kind, size: / CM$/.test(w.size || '') ? '' : w.size, min: w.min, max: w.max, gender: w.gender, brand: w.brand, sort: ['low', 'popular'].includes(w.sort) ? w.sort : '',
}).filter(([, v]) => v));
/** An answer without AI. sure: false when hardly anything was understood, so the AI may do better. */
export function answer(text, products, { terms, popular = [] } = {}) {
  const w = understand(text, products);
  const say = SAY[w.lang];
  const reply = (r, o = {}) => ({ reply: r, skus: [], params: null, exact: false, sure: true, lang: w.lang, ...o });
  if (w.asks.length && w.found <= 1) {
    const a = w.asks[0];
    if (['delivery', 'payment'].includes(a) && terms?.delivery_charge) return reply(say[a](terms), { chat: true });
    if (a === 'wholesale') return reply(say.wholesale, { link: '#/wholesale' });
    if (a === 'order') return reply(say.order, { link: '#/me', chat: true });
    return reply(say.team, { chat: true });
  }
  if (w.outfit) {
    const list = shoesFor(products, { clothes: w.colours.length ? w.colours : ['black'], style: /kurta|shalwar|کرتا|شلوار/i.test(text) ? 'desi' : 'casual', gender: w.gender, size: w.size }, 4);
    return reply(say.outfit, { skus: list.map((p) => p.sku), link: '#/outfit', exact: true, sure: false });
  }
  if (!w.found) return reply(say.hello, { sure: false });
  if (w.found === 1 && w.sort) {
    const list = w.sort === 'low' ? [...products].filter((p) => p.price).sort((a, b) => a.price - b.price) : w.sort === 'popular' && popular.length ? popular.map((s) => products.find((p) => p.sku === s)).filter(Boolean) : products;
    return reply(w.sort === 'low' ? say.cheap : w.sort === 'popular' && popular.length ? say.hot : say.fresh, { skus: list.slice(0, 4).map((p) => p.sku), params: paramsOf(w), exact: true });
  }
  const r = pick(products, w, { popular });
  if (!r.list.length) return reply(say.none, { chat: true, params: paramsOf(w) });
  const miss = [...new Set(r.list.flatMap((x) => x.miss))].map((k) => say.miss[k]).filter(Boolean);
  return reply(r.exact ? say.hit(r.total, '') : say.near('', say.is(miss.join(say.and))), { skus: r.list.map((x) => x.p.sku), params: paramsOf(w), exact: r.exact });
}

/** The matchmaker: up to six pairs, each with its reasons and with what does not fit. */
export const matchQuiz = (products, prefs, popular) => pick(products.filter((p) => suits(p, prefs.gender)), { colours: [], ...prefs }, { popular, limit: 6 }).list;

// ---------------------------------------------------------------- comparing
export function diff(pairs) {
  const row = (label, of) => { const values = pairs.map((p) => of(p) || 'Not stated'); return { label, values, differs: new Set(values).size > 1 }; };
  return [row('Price', priceText), row('Size', (p) => sizeLabel(p.sizes)), row('Brand', (p) => p.brand), row('Type', (p) => p.type), row('Colour', (p) => p.color), row('Grade', (p) => p.condition),
    row('Condition', (p) => p.condition_notes), row('Material', (p) => p.material), row('For', (p) => ({ men: 'Men', women: 'Women', unisex: 'Men and women' })[p.gender])];
}

// ---------------------------------------------------------------- size help
/** From the length of a foot in centimetres, or from a size the customer wears now. Null when the chart does not have it. */
export function sizeHelp({ cm, size, gender, fit }) {
  const women = gender === 'women';
  const rows = (women ? WOMEN : MEN).map(([us, uk, eu]) => ({ us, uk, eu, cm: us + (women ? CM.women : CM.men) }));
  let i = -1;
  if (size) {
    const [, system, n] = /^(?:(UK|US) )?([\d.]+)/.exec(normSize(size)) || [];
    i = rows.findIndex((r) => r[system ? system.toLowerCase() : 'eu'] === Number(n));
  } else {
    // A shoe shorter than the foot hurts: always the next size up.
    if (!(cm >= rows[0].cm - 1)) return null;
    i = rows.findIndex((r) => r.cm >= Number(cm) - 0.05);
  }
  if (i < 0) return null;
  return rows[i + (fit === 'roomy' ? 1 : 0)] || null;
}

// ---------------------------------------------------------------- outfits (advice only: no clothes are sold here)
const NEUTRAL = ['black', 'white', 'grey', 'cream', 'brown'];
export const STYLES = {
  casual: { label: 'Casual', kinds: ['casual', 'running', 'walking'], top: 'plain t-shirt or open shirt', bottom: 'straight jeans or chinos', extra: 'a simple watch' },
  street: { label: 'Streetwear', kinds: ['casual', 'running', 'sport'], top: 'loose hoodie or boxy t-shirt', bottom: 'cargo trousers or relaxed joggers', extra: 'a cap' },
  sport: { label: 'Sport and gym', kinds: ['running', 'training', 'trail', 'walking'], top: 'light training shirt', bottom: 'tapered track pants or shorts', extra: 'ankle socks in the same colour' },
  smart: { label: 'Smart casual', kinds: ['casual', 'formal'], top: 'button-down or polo shirt', bottom: 'slim chinos', extra: 'a belt close to the colour of the shoe' },
  desi: { label: 'Kurta', kinds: ['casual', 'running'], top: 'plain kurta', bottom: 'straight trousers or shalwar', extra: 'a waistcoat for the evening' },
};
/** Clothes colours that go with a main colour of a shoe: [top, bottom, why]. */
const GOES = {
  black: ['white or grey', 'black or dark denim', 'Black goes with every colour, so one light piece on top keeps the look fresh.'],
  white: ['any colour you like', 'blue denim or beige', 'White shoes keep the look clean and let the clothes speak.'],
  cream: ['olive, brown or white', 'beige or washed denim', 'Warm, soft colours look best together with cream.'],
  grey: ['white, navy or black', 'black or dark grey', 'Grey is calm: two dark tones and one light one are enough.'],
  blue: ['white or light grey', 'dark denim or grey', 'Repeat the blue once in the outfit, not more.'],
  green: ['white, cream or black', 'black or khaki', 'Earth tones let the green look natural.'],
  red: ['white or black', 'black or dark denim', 'The red is the accent: keep everything else plain.'],
  orange: ['navy, white or grey', 'dark denim or grey', 'Blue tones sit opposite orange and make it glow.'],
  yellow: ['white, black or navy', 'black or grey', 'A bright shoe needs quiet clothes.'],
  pink: ['white, grey or black', 'light denim or grey', 'Light, plain clothes keep the pink soft.'],
  purple: ['white, grey or black', 'black or dark denim', 'Plain clothes let the purple stand out.'],
  brown: ['white, cream or olive', 'beige or dark denim', 'Brown belongs to warm colours.'],
};
export function outfitFor(p, style) {
  const s = STYLES[style];
  const [top, bottom, why] = GOES[coloursOf(p)[0]] || GOES.black;
  return { top: `${s.top}, ${top}`, bottom: `${s.bottom}, ${bottom}`, extra: s.extra, why, usual: !kindOf(p) || s.kinds.includes(kindOf(p)) };
}
/** Shoes for clothes of these colours. */
export function shoesFor(products, { clothes, style, gender, size }, limit = 6) {
  const s = STYLES[style];
  const loud = clothes.some((c) => !NEUTRAL.includes(c));
  const score = (p) => {
    const own = coloursOf(p);
    if (!own.length) return -1;
    let n = Math.max(0, 3 - 2 * s.kinds.indexOf(kindOf(p))) * (s.kinds.includes(kindOf(p)) ? 1 : -1);
    if (NEUTRAL.includes(own[0])) n += loud ? 3 : 1;
    else if (!loud) n += 2; // plain clothes carry one coloured shoe well
    else n += clothes.includes(own[0]) ? 1 : -3;
    if (own.slice(1).some((c) => clothes.includes(c))) n += 2; // the shoe picks up a colour of the clothes
    return n;
  };
  return products.filter((p) => suits(p, gender) && (!size || hasSize(p, size))).map((p) => [score(p), p]).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, p]) => p);
}

// ---------------------------------------------------------------- news about saved pairs and searches
/** wish: { sku: { name, price } } as it was when it was saved or last shown. searches: [{ id, params, seen }]. */
export function news(products, { wish = {}, searches = [] }, filter) {
  const now = new Map(products.map((p) => [p.sku, p]));
  const saved = Object.entries(wish);
  return {
    cheaper: saved.filter(([sku, w]) => w.price && now.get(sku)?.price && now.get(sku).price < w.price).map(([sku, w]) => ({ sku, name: now.get(sku).name, was: w.price, price: now.get(sku).price })),
    sold: saved.filter(([sku]) => !now.has(sku)).map(([sku, w]) => ({ sku, name: w.name })),
    searches: searches.map((s) => ({ id: s.id, skus: filter(products, s.params).map((p) => p.sku).filter((k) => !s.seen.includes(k)) })).filter((s) => s.skus.length),
  };
}
export const searchName = (params) => [params.q && `"${params.q}"`, params.gender && ({ men: 'Men', women: 'Women', new: 'New arrivals' })[params.gender], params.brand, ...String(params.type || '').split(',').map((k) => KINDS[k]), ...String(params.color || '').split(',').map((c) => COLOURS[c]?.[0]),
  ...String(params.size || '').split(',').map((s) => s && sizeText(s)), params.min && `from ${pkr(params.min)}`, params.max && `up to ${pkr(params.max)}`, params.offer && 'Price drops'].filter(Boolean).join(', ') || 'All shoes';
