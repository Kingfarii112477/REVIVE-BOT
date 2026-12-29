/**
 * What a post says and shows. The AI writes only the lines above the facts and never learns the price. Name, size, price,
 * condition and product ID come from the inventory at the moment a post goes out, so they cannot be invented or out of date.
 */
import { config } from '../../config.js';
import { many } from '../../db/pool.js';
import { HttpError } from '../../lib/errors.js';
import { formatPKRCode } from '../../lib/format.js';
import { normalizeDigits, textSimilarity } from '../../lib/language.js';
import { logger } from '../../lib/logger.js';
import { generateJson } from '../gemini.js';
import { businessWhatsAppNumber } from '../marketing.js';
import { searchProducts } from '../products.js';
import { getSettings } from '../settings.js';
import { sizeLine } from '../share.js';
import { publicProduct } from '../shop.js';
import { orderedPhotos } from '../spotlight.js';
import { brandScores } from './learn.js';

const DAY_MS = 86400000;
const REST_DAYS = 30; // a pair is not shown again within this time while others are waiting
const MAX_HOOK = 600;
const MAX_CAPTION = 2200; // Instagram's limit
const MAX_PICTURES = 5;

/* ---------------------------------------------------------------- which pairs */

const showable = (p) => p.active && p.is_retail && p.quantity > 0 && Number(p.price) > 0 && p.sizes?.length > 0 && orderedPhotos(p.images, 1).photos.length > 0;

/** The products of a post, in its order. Throws when one of them cannot be bought right now. */
export async function loadProducts(ids) {
  if (!ids.length) return [];
  const { items } = await searchProducts({ ids, includeInactive: true, limit: ids.length, maxLimit: 20 });
  return ids.map((id) => {
    const p = items.find((x) => Number(x.id) === Number(id));
    if (!p) throw new HttpError(400, 'This product does not exist any more');
    if (p.quantity <= 0) throw new HttpError(400, `${p.sku} is out of stock`);
    if (!showable(p)) throw new HttpError(400, `${p.sku} cannot be posted: it needs to be live in the retail shop with a price, a size and a photo`);
    return p;
  });
}

/** Pairs in the best order for the next post: long not shown first, then brands that people react to, then the newest. */
export async function candidates(now) {
  const { items } = await searchProducts({ purpose: 'retail', inStockOnly: true, limit: 2000, maxLimit: 2000 });
  const posts = await many(`select product_ids, publish_at from autopilot_posts where status <> 'cancelled' and cardinality(product_ids) > 0 order by publish_at desc, id desc limit 1500`);
  const shown = new Map();
  for (const post of posts) for (const id of post.product_ids) if (!shown.has(Number(id))) shown.set(Number(id), new Date(post.publish_at).getTime());
  const last = items.find((p) => Number(p.id) === Number(posts[0]?.product_ids[0]))?.brand;
  const scores = await brandScores(now);
  const score = (p) => (scores.get(p.brand) ?? 1) - (p.brand && p.brand === last ? 0.5 : 0);
  const seen = (p) => shown.get(Number(p.id)) || 0;
  const rested = (p) => seen(p) < now.getTime() - REST_DAYS * DAY_MS;
  return items.filter(showable).sort((a, b) => Number(rested(b)) - Number(rested(a))
    || (rested(a) ? score(b) - score(a) : seen(a) - seen(b))
    || new Date(b.created_at) - new Date(a.created_at) || b.id - a.id);
}

/** Two pairs of different brands to compare, or a small collection. */
function several(list, count) {
  const picked = [];
  for (const p of list) if (picked.length < count && !picked.some((x) => x.brand === p.brand)) picked.push(p);
  for (const p of list) if (picked.length < count && !picked.includes(p)) picked.push(p);
  return picked;
}

/** A real video that was not posted before: of a pair in stock, or one that shows no particular pair. */
async function nextVideo(list) {
  const rows = await many(
    `select url, product_id::int as product_id, created_at from shop_videos where not hidden and coalesce(duration_sec, 10) between 3 and 90
     union all select url, product_id::int, created_at from product_videos where coalesce(duration_sec, 10) between 3 and 90
     order by created_at desc`);
  const used = new Set((await many(`select video_url from autopilot_posts where video_url is not null and status <> 'cancelled'`)).map((r) => r.video_url));
  for (const v of rows) {
    if (used.has(v.url)) continue;
    if (!v.product_id) return { url: v.url, products: [] };
    const p = list.find((x) => Number(x.id) === v.product_id);
    if (p) return { url: v.url, products: [p] };
  }
  return null;
}

/** What the next post of this kind shows. Without a video a reel becomes a collection. Null when nothing is in stock. */
export async function choose(kind, now) {
  const list = await candidates(now);
  if (kind === 'reel') {
    const video = await nextVideo(list);
    if (video) return { kind, products: video.products, video: video.url };
    kind = 'campaign';
  }
  if (!list.length) return null;
  if (list.length === 1) kind = 'product'; // nothing to compare or collect
  return { kind, products: kind === 'product' ? [list[0]] : several(list, kind === 'engagement' ? 2 : 4), video: null };
}

/* ---------------------------------------------------------------- the text above the facts */

const LANGUAGE = {
  roman_urdu: 'Roman Urdu (Urdu in English letters, the way Pakistani shops write on Instagram, with common English words)',
  urdu: 'Urdu, every word completely in Urdu script', english: 'simple English',
};
const TASK = {
  product: 'Two or three short lines that make people look at this pair.',
  engagement: 'One or two short lines with a question that invites people to comment which pair they like: A or B.',
  campaign: 'One or two short lines that introduce this small collection.',
  reel: 'One or two short lines for a short video.',
};
// Whatever could be a promise or a fact the inventory has to give.
const FORBIDDEN = new RegExp([
  /\b(discounts?|sale|offers?|deals?|off|free|muft|cheap|sast[aiey]+|guarantee[ds]?|warranty|original|authentic|genuine|orignal|asli|replica|copy)\b/,
  // The shoes are pre-loved, so "new" in any form would be false.
  /\b(new|newest|na[iy][aiey]+|unused|never[\s-]?worn|limited|last|a?akhri|sirf\s+(?:ek|aik)|only|hurry|jaldi|foran|grab|before\s+(?:it|they)|\w*stock\w*)\b/,
  /\b(deliver\w*|shipping|cod|cash\s+on|refund\w*|returns?|exchange\w*|waterproof|medical|orthop\w*|doctor|number\s*one|no\.?\s*1|best\s+price)\b/,
  /(مفت|رعایت|ڈسکاؤنٹ|سیل|آفر|گارنٹی|وارنٹی|اصلی|اوریجنل|آخری|جلدی|فوراً|ڈلیوری|ڈیلیوری|واپسی|اسٹاک|سٹاک|نیا|نئے|نئی)/,
  /(https?:|www\.|\.com|\.pk|wa\.me|@|#)/,
].map((r) => r.source).join('|'), 'i');

/** Why a text of the AI must not be used, or null. brands: all brands of the shop. */
export function hookProblem(text, products, { brands = [], earlier = [] } = {}) {
  if (text.length < 10 || text.length > MAX_HOOK) return 'length';
  if (/[؀-ۿ][a-z]|[a-z][؀-ۿ]|[ऀ-ॿ]/i.test(text)) return 'mixed or wrong letters';
  let rest = normalizeDigits(text).toLowerCase();
  const names = products.flatMap((p) => [p.name, `${p.brand || ''} ${p.model || ''}`, p.model, p.brand]).filter(Boolean).map((n) => n.toLowerCase().trim());
  for (const n of names.sort((a, b) => b.length - a.length)) rest = rest.split(n).join(' ');
  if (/\d/.test(rest)) return 'a number';
  const bad = FORBIDDEN.exec(rest);
  if (bad) return `"${bad[0].trim()}"`;
  const own = products.map((p) => (p.brand || '').toLowerCase());
  const other = brands.find((b) => b.length > 3 && !own.some((o) => o.includes(b.toLowerCase())) && new RegExp(`(^|[^\\p{L}])${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'iu').test(rest));
  if (other) return `another brand (${other})`;
  if (earlier.some((e) => textSimilarity(e, text) > 0.8)) return 'almost the same as an earlier post';
  return null;
}

/** Texts of our own, for when the AI does not answer. They promise nothing. */
const PLAIN = {
  roman_urdu: {
    product: ['Aaj ka pick 👟 Look bhi, comfort bhi.', 'Apne style ko ek naya andaaz dein ✨', 'Yeh pair kaisa laga? Comment mein batayein 👇', 'Roz ke outfit ke sath perfect match 👌'],
    engagement: ['Aap kaunsa chunenge: A ya B? Comment karein 👇', 'Dil kis par aaya: A ya B? 😍', 'Weekend ke liye kaunsa: A ya B? 👇'],
    campaign: ['Aaj ki collection aap ke liye 👟 Kaunsa pasand aaya?', 'Kuch chuninda pairs, ek hi jagah ✨', 'Apna favourite batayein 👇'],
    reel: ['Dekhein aur batayein kaisa laga 👇', 'Kuch khaas aap ke liye 👟✨', 'Poori video dekhein 🎥'],
  },
  urdu: {
    product: ['آج کا انتخاب 👟 انداز بھی، آرام بھی۔', 'یہ جوڑا کیسا لگا؟ کمنٹ میں بتائیں 👇', 'اپنے انداز کو نیا رنگ دیں ✨'],
    engagement: ['آپ کون سا چنیں گے: A یا B؟ کمنٹ کریں 👇', 'دل کس پر آیا: A یا B؟ 😍'],
    campaign: ['آج کی کلیکشن آپ کے لیے 👟', 'اپنا پسندیدہ جوڑا بتائیں 👇'],
    reel: ['دیکھیں اور بتائیں کیسا لگا 👇', 'پوری ویڈیو دیکھیں 🎥'],
  },
  english: {
    product: ['Pick of the day 👟 Style and comfort in one.', 'What do you think of this pair? Tell us below 👇', 'An easy match for your everyday outfit 👌'],
    engagement: ['Which one is yours: A or B? Comment below 👇', 'Tough choice: A or B? 😍'],
    campaign: ['A small collection for you 👟 Which one do you like?', 'Tell us your favourite 👇'],
    reel: ['Watch and tell us what you think 👇', 'Something special for you 👟✨'],
  },
};

const SCHEMA = { type: 'OBJECT', properties: { text: { type: 'STRING' } }, required: ['text'] };

/** The lines above the facts: from the AI when they pass every check, else one of our own. */
export async function writeHook({ kind, products, language }) {
  const earlier = (await many('select hook from autopilot_posts order by id desc limit 40')).map((r) => r.hook);
  const brands = (await many(`select distinct brand from products where brand is not null`)).map((r) => r.brand);
  const facts = products.map((p) => ({ name: publicProduct(p).name, type: p.shoe_type || p.category || undefined, colour: p.color || undefined, material: p.material || undefined, for: p.gender || undefined }));
  const systemInstruction = `You write for the Facebook Page and Instagram of REVIVE PK, a Pakistani shop for imported pre-loved shoes. Friendly, honest, short.
Write in ${LANGUAGE[language]}. At most 300 characters, one to three fitting emojis.
The shoes were worn before (pre-loved). Never call them or the collection new, and never promise what they do for health or sport.
The size, price, condition, product ID and order details are added below your text by the shop. Never write any of these yourself.
Never write: numbers, prices, sizes, stock, discounts, offers, delivery, returns, guarantees, "original", "new", "naya", "stock", scarcity or hurry, links, hashtags, phone numbers, other brands.`;
  let problem = '';
  for (let tries = 0; tries < 2; tries++) {
    try {
      const answer = await generateJson({
        model: (await getSettings()).ai_model || undefined, systemInstruction, schema: SCHEMA, temperature: 0.9, maxOutputTokens: 2048,
        parts: [{ text: `${TASK[kind]}\n${facts.length ? `Shown: ${JSON.stringify(facts)}` : 'The video shows shoes of the shop. No particular pair.'}
Do not repeat these earlier texts: ${JSON.stringify(earlier.slice(0, 12))}${problem ? `\nYour last text was refused because of: ${problem}. Write another one.` : ''}` }],
      });
      const text = String(answer?.text || '').replace(/\*/g, '').trim();
      problem = hookProblem(text, products, { brands, earlier });
      if (!problem) return { hook: text, written_by: 'ai' };
      logger.info('autopilot: a text of the AI was refused', { why: problem });
    } catch (err) {
      logger.warn('autopilot: the AI wrote no text, one of our own is used', { error: err.message });
      break;
    }
  }
  const plain = PLAIN[language][kind];
  const last = (x) => (earlier.includes(x) ? earlier.length - earlier.indexOf(x) : 0); // the one not used for longest
  return { hook: [...plain].sort((a, b) => last(a) - last(b))[0], written_by: 'template' };
}

/* ---------------------------------------------------------------- the finished post */

const WORDS = {
  roman_urdu: { price: 'Price', order: 'Order ke liye WhatsApp karein', id: 'aur Product ID bhejein', shop: 'Poori dukaan' },
  urdu: { price: 'قیمت', order: 'آرڈر کے لیے واٹس ایپ کریں', id: 'اور پروڈکٹ آئی ڈی بھیجیں', shop: 'پوری دکان' },
  english: { price: 'Price', order: 'To order, WhatsApp us', id: 'and send the product ID', shop: 'All pairs' },
};
/** 923001112233 → 0300 1112233 */
export const localNumber = (digits) => String(digits || '').replace(/^92(\d{3})(\d+)$/, '0$1 $2');
const tag = (s) => String(s || '').replace(/[^\p{L}\p{N}]/gu, '');

function hashtags(products) {
  const own = products.flatMap((p) => [tag(p.brand), products.length === 1 ? tag(`${p.brand || ''}${p.model || ''}`) : '']);
  return [...new Set(['RevivePK', ...own, 'PreLovedShoes', 'ImportedShoes', 'ShoesPakistan', 'SneakersPakistan'].filter((x) => x && x.length <= 40))].slice(0, 12).map((x) => `#${x}`).join(' ');
}

function facts(kind, products, words, showPrice) {
  const price = (p) => (showPrice ? formatPKRCode(p.price) : null);
  if (products.length === 1) {
    const [p] = products;
    const seen = publicProduct(p);
    return [`👟 ${seen.name}`, sizeLine(p), showPrice && `💰 ${words.price}: ${price(p)}`, seen.condition && `📦 Condition: ${seen.condition}`, `🆔 Product ID: ${p.sku}`].filter(Boolean).join('\n');
  }
  return products.map((p, i) => [`${kind === 'engagement' ? 'AB'[i] : i + 1}) ${publicProduct(p).name}`, [p.sizes.join(', '), price(p), `ID ${p.sku}`].filter(Boolean).join(' | ')].join('\n')).join('\n\n');
}

/** The text of one platform. Links work on Facebook only, so Instagram gets the WhatsApp number. */
export function caption(platform, { hook, kind, products }, { language, showPrice, number }) {
  const words = WORDS[language];
  const shop = `${config.appBaseUrl}/shop/`;
  const link = products.length === 1 ? `${shop}#/p/${encodeURIComponent(products[0].sku)}` : shop;
  const order = [
    number && `📲 ${words.order}: ${localNumber(number)}${products.length ? ` ${words.id}` : ''}`,
    platform === 'facebook' && `🛒 ${products.length === 1 ? 'Order' : words.shop}: ${link}`,
  ].filter(Boolean).join('\n');
  const rest = [products.length && facts(kind, products, words, showPrice), order, hashtags(products)].filter(Boolean).join('\n\n');
  return `${hook.slice(0, MAX_CAPTION - rest.length - 2)}\n\n${rest}`.trim();
}

const layerText = (s) => encodeURIComponent(s.replace(/[%,/]/g, (c) => encodeURIComponent(c)));
/** A product photo as both platforms take it: JPEG, 4:5, the whole shoe visible, with an optional line of facts on it. */
export function picture(url, text) {
  const { deliveryBase, cloudName } = config.cloudinary;
  if (!cloudName) throw new HttpError(400, 'Cloudinary is not set up, so the photos cannot be prepared');
  const change = ['c_pad,w_1080,h_1350,b_auto',
    text && `l_text:Arial_54_bold:${layerText(text)},co_white,b_rgb:111827,bo_24px_solid_rgb:111827/c_limit,w_980/fl_layer_apply,g_south,y_60`,
    'q_auto:good,f_jpg'].filter(Boolean).join('/');
  const own = /^https:\/\/res\.cloudinary\.com\/([^/]+)\/image\/upload\/(.+)$/.exec(url);
  if (own) return `${deliveryBase}/${own[1]}/image/upload/${change}/${own[2]}`;
  const source = /^https:\/\/lh3\.googleusercontent\.com\/d\/[\w-]+$/.test(url) ? `${url}=w1600` : url;
  return `${deliveryBase}/${cloudName}/image/fetch/${change}/${encodeURIComponent(source)}`;
}

function pictures(kind, products, showPrice) {
  const line = (p) => [showPrice && `Rs ${Number(p.price).toLocaleString('en-US')}`, `Size ${p.sizes.slice(0, 4).join(', ')}`].filter(Boolean).join('  |  ');
  if (products.length === 1) return orderedPhotos(products[0].images, MAX_PICTURES).photos.map((x, i) => picture(x.url, i === 0 ? line(products[0]) : null));
  return products.map((p, i) => picture(orderedPhotos(p.images, 1).photos[0].url, kind === 'engagement' ? 'AB'[i] : line(p)));
}

/** Everything that is sent, from today's inventory: { facebook: { caption }, instagram: { caption }, pictures, video }. */
export async function finished({ kind, hook, products, video }, settings) {
  const options = { language: settings.language, showPrice: settings.show_price, number: await businessWhatsAppNumber() };
  return {
    facebook: { caption: caption('facebook', { hook, kind, products }, options) },
    instagram: { caption: caption('instagram', { hook, kind, products }, options) },
    pictures: video ? [] : pictures(kind, products, settings.show_price),
    video: video || null,
  };
}
