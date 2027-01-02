// Pure helpers of the shop app (no page access), covered by server/test/shop-app.test.js and shop-brain.test.js.
import { COLOURS, KINDS, coloursOf, kindOf } from './traits.js';

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const pkr = (n) => `PKR ${Math.round(Number(n)).toLocaleString('en-US')}`;
export const priceText = (p) => (p.price == null ? 'Price on WhatsApp' : pkr(p.price));

/**
 * The picture of a video, as a picture. Without f_jpg our Cloudinary account answers the .jpg address of a video
 * with the whole video (4 MB and more), which an <img> or a poster cannot show.
 */
export const still = (url) => String(url || '').replace(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/video\/upload\/)(so_[^/]+)(\/.+\.jpg)$/,
  (all, host, how, file) => (/(^|,)f_/.test(how) ? all : `${host}${how},f_jpg${file}`));

/** Ask the image host for a phone-sized picture instead of the original. */
export function img(url, width) {
  const u = String(url || '');
  if (/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//.test(u)) {
    return u.replace('/image/upload/', `/image/upload/f_auto,q_auto,c_limit,w_${width}/`);
  }
  // The first picture of a video of the feed.
  if (/^https:\/\/res\.cloudinary\.com\/[^/]+\/video\/upload\/so_0,c_limit,w_\d+,/.test(u)) return still(u.replace(/w_\d+,(h_\d+,)?/, `w_${width},`));
  if (/^https:\/\/lh3\.googleusercontent\.com\/d\/[\w-]+$/.test(u)) return `${u}=w${width}`;
  return /^(https:\/\/|\/shop\/)/.test(u) ? u : '';
}

/** "EU 42" is "42"; "uk7.5" is "UK 7.5": a UK or US size must never look like a EUR size. "44 2/3" keeps its space. */
export const normSize = (s) => String(s || '').toUpperCase().replace(/\s+/g, '').replace(/^(EUR|EU)/, '').replace(/^(UK|US)(?=\d)/, '$1 ').replace(/^(\d{2})([12]\/3)$/, '$1 $2');
const isEur = (n) => /^\d/.test(n);
export const sizeText = (s) => (isEur(normSize(s)) ? `EUR ${normSize(s)}` : normSize(s));
export function sizeLabel(sizes) {
  const all = [...new Set((sizes || []).map(normSize))].filter(Boolean);
  const eur = all.filter(isEur);
  return [eur.length ? `EUR ${eur.join(', ')}` : '', ...all.filter((n) => !isEur(n))].filter(Boolean).join(', ') || 'Ask for size';
}

const number = (s) => { const [, n, third] = /(\d+(?:\.\d+)?)(?: ([12])\/3)?/.exec(s) || []; return Number(n || 0) + (third ? third / 3 : 0); };
/** "A" is a grade that needs the word; "A-grade" and longer texts stay as they are. */
export const gradeText = (p) => String(p.condition || 'A-grade').trim().replace(/^([A-Z])$/, '$1-grade').replace(/^([A-Z][+-])$/, '$1 grade');

export function allSizes(products) {
  return [...new Set(products.flatMap((p) => p.sizes.map(normSize)))].filter(Boolean)
    .sort((a, b) => isEur(b) - isEur(a) || a.slice(0, 2).localeCompare(b.slice(0, 2)) * !isEur(a) || number(a) - number(b) || a.localeCompare(b));
}

/** Brands with the most pairs first. "PUMA" and "Puma" are one brand, in the spelling used most. */
export function allBrands(products) {
  const n = new Map();
  for (const { brand } of products) {
    if (!brand) continue;
    const spellings = n.get(brand.toLowerCase()) || new Map();
    n.set(brand.toLowerCase(), spellings.set(brand, (spellings.get(brand) || 0) + 1));
  }
  return [...n.values()].map((m) => [[...m].sort((a, b) => b[1] - a[1])[0][0], [...m.values()].reduce((x, y) => x + y)])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([b]) => b);
}

/** Does a pair have this size? A pair labelled UK also counts with its European size from the chart. */
export const hasSize = (p, size) => [...p.sizes, ...(p.eur || [])].some((s) => normSize(s) === normSize(size));
const some = (v) => String(v || '').split(',').filter(Boolean);

const NEWEST = 20;
/** popular: IDs of the pairs customers look at most, first one first. */
export function filterProducts(products, { q, gender, brand, size, color, type, offer, min, max, sort } = {}, popular = []) {
  let list = products;
  if (gender === 'new') list = list.slice(0, NEWEST); // the catalogue arrives newest first
  else if (gender) list = list.filter((p) => p.gender === gender || p.gender === 'unisex');
  if (brand) list = list.filter((p) => some(brand.toLowerCase()).includes(p.brand?.toLowerCase()));
  if (size) list = list.filter((p) => some(size).some((s) => hasSize(p, s)));
  if (color) list = list.filter((p) => coloursOf(p).some((c) => some(color).includes(c)));
  if (type) list = list.filter((p) => some(type).includes(kindOf(p)));
  if (offer) list = list.filter((p) => p.was > p.price);
  if (min) list = list.filter((p) => p.price != null && p.price >= Number(min));
  if (max) list = list.filter((p) => p.price != null && p.price <= Number(max));
  for (const w of String(q || '').toLowerCase().split(/\s+/).filter(Boolean)) {
    list = list.filter((p) => [p.name, p.brand, p.color, p.type, p.sku, ...p.sizes].join(' ').toLowerCase().includes(w));
  }
  const last = (v) => v ?? Infinity;
  const rank = (p) => (popular.indexOf(p.sku) + 1 || Infinity);
  if (sort === 'low') list = [...list].sort((a, b) => last(a.price) - last(b.price));
  if (sort === 'high') list = [...list].sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
  if (sort === 'popular') list = [...list].sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)));
  return list;
}

/** Pairs of a "products" section of the home page: hand-picked ones in the chosen order, or a filter. Sold pairs are gone. */
export function sectionProducts(products, s) {
  if (s.source === 'pick') return s.skus.map((k) => products.find((p) => p.sku === k)).filter(Boolean);
  return filterProducts(products, s).slice(0, s.limit);
}
/** Shop filters behind "View all" of such a section; null when there is nothing more to see. */
export function sectionParams(s) {
  if (s.source === 'pick') return null;
  return Object.fromEntries(['gender', 'brand', 'size', 'max'].filter((k) => s[k]).map((k) => [k, s[k]]));
}

/** 03XX XXXXXXX, +92 3XX XXXXXXX or 0092...: returns 03XXXXXXXXX, or null. */
export function phone(v) {
  const d = String(v || '').replace(/\D/g, '').replace(/^00/, '').replace(/^92/, '0');
  return /^03\d{9}$/.test(d) ? d : null;
}

export const waLink = (number, text) => (number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : null);
// The product ID in the message is what lets the AI agent find the pair in the inventory.
const many = (i) => i.qty || 1;
const line = (i) => `${i.sku} - ${i.name}${i.size ? `, ${sizeText(i.size)}` : ''}, ${priceText(i)}${many(i) > 1 ? ` x ${many(i)}${i.price == null ? '' : ` = ${pkr(i.price * many(i))}`}` : ''}`;

export const productMessage = (item) => `Assalam o Alaikum! Mujhe yeh pair order karna hai:\n${line(item)}`;

export function bagTotals(items, terms) {
  const shoes = items.reduce((n, i) => n + (Number(i.price) || 0) * many(i), 0);
  return { shoes, delivery: terms.delivery_charge * items.reduce((n, i) => n + many(i), 0), unpriced: items.some((i) => i.price == null) };
}

export function orderMessage(items, d, terms) {
  const t = bagTotals(items, terms);
  const pairs = items.reduce((n, i) => n + many(i), 0);
  return [
    `Assalam o Alaikum! Mujhe ${pairs === 1 ? 'yeh pair' : `yeh ${pairs} pairs`} order karn${pairs === 1 ? 'a hai' : 'e hain'}:`,
    ...items.map((i, n) => `${n + 1}. ${line(i)}`),
    t.unpriced ? null : `Total: ${pkr(t.shoes)}`,
    '',
    `Naam: ${d.name}`,
    `Phone: ${d.phone}`,
    `Address: ${d.address}`,
    `City: ${d.city}`,
    `Province: ${d.province}`,
  ].filter((x) => x !== null).join('\n');
}

export function wholesaleMessage({ pairs, name, city }) {
  return `Assalam o Alaikum! Mujhe wholesale mein ${pairs} pairs chahiye.\nNaam: ${name}\nCity: ${city}`;
}

/** About a video of the feed: the pair in it when it is in the shop, otherwise the video itself so the team can look it up. */
export function videoMessage(v, item, url) {
  if (item) return productMessage(item);
  const words = String(v.caption || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return `Assalam o Alaikum! Mujhe is video wala pair chahiye${words ? `: ${words}` : '.'}\n${url}`;
}

// ---------------------------------------------------------------- news about saved pairs and searches
/** wish: { sku: { name, price } } as it was when it was saved or last shown. searches: [{ id, params, seen }]. */
export function news(products, { wish = {}, searches = [] }) {
  const now = new Map(products.map((p) => [p.sku, p]));
  const saved = Object.entries(wish);
  return {
    cheaper: saved.filter(([sku, w]) => w.price && now.get(sku)?.price && now.get(sku).price < w.price).map(([sku, w]) => ({ sku, name: now.get(sku).name, was: w.price, price: now.get(sku).price })),
    sold: saved.filter(([sku]) => !now.has(sku)).map(([sku, w]) => ({ sku, name: w.name })),
    searches: searches.map((s) => ({ id: s.id, skus: filterProducts(products, s.params).map((p) => p.sku).filter((k) => !s.seen.includes(k)) })).filter((s) => s.skus.length),
  };
}
export const searchName = (params) => [params.q && `"${params.q}"`, params.gender && ({ men: 'Men', women: 'Women', new: 'New arrivals' })[params.gender], params.brand, ...String(params.type || '').split(',').map((k) => KINDS[k]), ...String(params.color || '').split(',').map((c) => COLOURS[c]?.[0]),
  ...String(params.size || '').split(',').map((s) => s && sizeText(s)), params.min && `from ${pkr(params.min)}`, params.max && `up to ${pkr(params.max)}`, params.offer && 'Price drops'].filter(Boolean).join(', ') || 'All shoes';
