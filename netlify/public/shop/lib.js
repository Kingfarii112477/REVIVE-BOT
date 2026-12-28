// Pure helpers of the shop app (no page access), covered by server/test/shop-app.test.js.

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

/** "EU 42" is "42"; "uk7.5" is "UK 7.5": a UK or US size must never look like a EUR size. */
export const normSize = (s) => String(s || '').toUpperCase().replace(/\s+/g, '').replace(/^(EUR|EU)/, '').replace(/^(UK|US)(?=\d)/, '$1 ');
const isEur = (n) => /^\d/.test(n);
export const sizeText = (s) => (isEur(normSize(s)) ? `EUR ${normSize(s)}` : normSize(s));
export function sizeLabel(sizes) {
  const all = [...new Set((sizes || []).map(normSize))].filter(Boolean);
  const eur = all.filter(isEur);
  return [eur.length ? `EUR ${eur.join(', ')}` : '', ...all.filter((n) => !isEur(n))].filter(Boolean).join(', ') || 'Ask for size';
}

export function allSizes(products) {
  return [...new Set(products.flatMap((p) => p.sizes.map(normSize)))].filter(Boolean)
    .sort((a, b) => isEur(b) - isEur(a) || a.slice(0, 2).localeCompare(b.slice(0, 2)) * !isEur(a) || parseFloat(a.replace(/^\D+/, '')) - parseFloat(b.replace(/^\D+/, '')) || a.localeCompare(b));
}

/** Brands with the most pairs first. */
export function allBrands(products) {
  const n = new Map();
  for (const p of products) if (p.brand) n.set(p.brand, (n.get(p.brand) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([b]) => b);
}

const NEWEST = 20;
export function filterProducts(products, { q, gender, brand, size, max, sort } = {}) {
  let list = products;
  if (gender === 'new') list = list.slice(0, NEWEST); // the catalogue arrives newest first
  else if (gender) list = list.filter((p) => p.gender === gender || p.gender === 'unisex');
  if (brand) list = list.filter((p) => p.brand?.toLowerCase() === brand.toLowerCase());
  if (size) list = list.filter((p) => p.sizes.some((s) => normSize(s) === normSize(size)));
  if (max) list = list.filter((p) => p.price != null && p.price <= Number(max));
  for (const w of String(q || '').toLowerCase().split(/\s+/).filter(Boolean)) {
    list = list.filter((p) => [p.name, p.brand, p.color, p.type, p.sku, ...p.sizes].join(' ').toLowerCase().includes(w));
  }
  const last = (v) => v ?? Infinity;
  if (sort === 'low') list = [...list].sort((a, b) => last(a.price) - last(b.price));
  if (sort === 'high') list = [...list].sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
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
const line = (i) => `${i.sku} - ${i.name}${i.size ? `, ${sizeText(i.size)}` : ''}, ${priceText(i)}`;

export const productMessage = (item) => `Assalam o Alaikum! Mujhe yeh pair order karna hai:\n${line(item)}`;

export function bagTotals(items, terms) {
  const shoes = items.reduce((n, i) => n + (Number(i.price) || 0), 0);
  return { shoes, delivery: terms.delivery_charge * items.length, unpriced: items.some((i) => i.price == null) };
}

export function orderMessage(items, d, terms) {
  const t = bagTotals(items, terms);
  return [
    `Assalam o Alaikum! Mujhe ${items.length === 1 ? 'yeh pair' : `yeh ${items.length} pairs`} order karn${items.length === 1 ? 'a hai' : 'e hain'}:`,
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
