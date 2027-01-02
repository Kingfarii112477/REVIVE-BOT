// What a shoe is (its colours and its kind, from the words in the inventory) and which shoes are alike.

/** Colour families in the order customers ask for them: [name, colour of the dot, English words, Urdu and Roman Urdu words]. */
export const COLOURS = {
  black: ['Black', '#111', 'black', 'kal[aei]|kaal[aei]|siyah|کال[اےی]|سیاہ'],
  white: ['White', '#fff', 'white', 'saf[ae]+[dt]|سفید'],
  cream: ['Cream', '#eadfc8', 'off[ -]?white|cream|beige|ivory|sail|bone|sand', 'کریم'],
  grey: ['Grey', '#8d8f94', 'gr[ae]y|charcoal|silver|slate(?! blue)', 'surma[iy]+|سرمئی'],
  blue: ['Blue', '#2f5fd0', 'blue|navy|indigo|denim', 'neel[aei]|نیل[اےی]'],
  green: ['Green', '#3f8f54', 'green|olive|sage|mint|lime|teal|khaki', 'har[aei]|sabz|ہر[اےی]|سبز'],
  red: ['Red', '#d0312d', 'red|burgundy|maroon|crimson', 'laal|lal|surkh|لال|سرخ'],
  orange: ['Orange', '#ee7b30', 'orange|rust|coral|peach', 'narangi|نارنجی'],
  yellow: ['Yellow', '#f0c93a', 'yellow|volt|(?<!rose )gold|neon', 'peel[aei]|zard|پیل[اےی]'],
  pink: ['Pink', '#ee9bb5', 'pink|rose(?: gold)?|magenta', 'gulabi|گلابی'],
  purple: ['Purple', '#8158b8', 'purple|violet|lilac|lavender', 'jam[un]+[iy]|جامنی'],
  brown: ['Brown', '#7b5433', 'brown|tan|camel|chocolate', 'bhoor[aei]|بھور[اےی]'],
};
const ENGLISH = Object.entries(COLOURS).map(([k, [, , en]]) => [k, new RegExp(`\\b(?:${en})\\b`, 'i')]);
/** Its colours, main one first. The colour of the sole does not count. */
export function coloursOf(p) {
  const out = [];
  for (const part of String(p.color || '').split(/[/,&+]|\band\b/i)) {
    if (/\bsole\b/i.test(part)) continue;
    // "Off White" is cream and "Rose Gold" is pink: the longest name wins.
    const hit = ENGLISH.map(([k, r]) => [k, r.exec(part)?.[0].length || 0]).sort((a, b) => b[1] - a[1])[0];
    if (hit[1] && !out.includes(hit[0])) out.push(hit[0]);
  }
  return out;
}

export const KINDS = { running: 'Running', casual: 'Casual', trail: 'Trail', training: 'Gym & training', walking: 'Walking', sport: 'Court, turf & golf', formal: 'Formal' };
// The first line that fits decides: a "Daily Neutral Trainer" is a running shoe, a "Turf Trainer" is not.
const KIND = [
  ['trail', /trail|hik/], ['sport', /golf|turf|cricket|court|tennis|basketball|football|futsal/], ['walking', /walk/], ['running', /run|cushion|neutral|stability/],
  ['formal', /formal|oxford|derby|loafer|dress/], ['training', /train|weight|gym|crossfit/], ['casual', /casual|lifestyle|street|sneaker|retro|skate/],
];
export const kindOf = (p) => KIND.find(([, r]) => r.test(String(p.type || '').toLowerCase()))?.[0] || null;

/** Can this pair be worn by someone who looks for `gender`? */
export const suits = (p, gender) => !gender || !p.gender || p.gender === 'unisex' || gender === 'unisex' || p.gender === gender;

/** How alike two pairs are: kind, colours, brand, price. 0 to about 10. */
export function likeness(a, b) {
  const [ca, cb] = [coloursOf(a), coloursOf(b)];
  let n = 0;
  if (kindOf(a) && kindOf(a) === kindOf(b)) n += 3;
  if (ca[0] && ca[0] === cb[0]) n += 3;
  else if (ca.some((c) => cb.includes(c))) n += 1.5;
  if (a.brand && a.brand.toLowerCase() === b.brand?.toLowerCase()) n += 1;
  if (a.price && b.price) n += 2 * Math.max(0, 1 - Math.abs(a.price - b.price) / Math.max(a.price, b.price) / 0.4);
  if (a.sizes.some((s) => b.sizes.includes(s))) n += 1;
  return n;
}
export const similar = (p, list, limit = 8) => list.filter((x) => x.sku !== p.sku && suits(x, p.gender)).map((x) => [likeness(p, x), x])
  .filter(([n]) => n >= 3).sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, x]) => x);

/** Pairs for a customer, from what they looked at (recent), saved (wish) and chose in the matchmaker. Empty when nothing is known. */
export function forYou(products, { recent = [], wish = [], size = null }, limit = 8) {
  const known = [...wish.map((p) => [1.5, p]), ...recent.map((p, i) => [1 - i * 0.08, p])].slice(0, 12);
  if (!known.length) return [];
  const seen = new Set(known.map(([, p]) => p.sku));
  return products.filter((p) => !seen.has(p.sku) && known.some(([, k]) => suits(p, k.gender)))
    .map((p) => [known.reduce((n, [w, k]) => n + w * likeness(k, p), 0) / known.length + (size && p.sizes.includes(size) ? 2 : 0), p])
    .sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, p]) => p);
}
