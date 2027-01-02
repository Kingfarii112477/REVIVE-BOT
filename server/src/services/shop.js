/**
 * Public shop app (netlify/public/shop): the read-only view of the same inventory the AI agent sells from.
 * Only fields a customer may see leave this file. Never add: purchase_price, wholesale prices per product,
 * exact quantities, internal notes, payment account numbers.
 */
import { many } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { eurSizes, joinThirds } from '../lib/sizes.js';
import { businessWhatsAppNumber } from './marketing.js';
import { searchProducts } from './products.js';
import { getSettings, tokenChoices } from './settings.js';
import { popularSkus } from './shopEvents.js';
import { getFeatures, publicFeatures } from './shopFeatures.js';
import { DEFAULT_CHANNEL, getFeedSettings, publicFeed } from './shopFeed.js';
import { DEFAULT_HOME, getShopHome, publicHome } from './shopHome.js';

const MAX_PRODUCTS = 400;
const MAX_IMAGES = 8;
const CACHE_MS = 30_000;

const text = (v, max) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};

/** The 360° view without the storage name. */
const publicSpin = (s) => (s?.url && s.frames ? { url: s.url, frames: s.frames, cols: s.cols, width: s.width, height: s.height } : null);

/** One product as customers see it. */
export function publicProduct(p) {
  const sizes = joinThirds(p.sizes);
  return {
    sku: p.sku,
    name: p.brand && p.model ? `${p.brand} ${p.model}` : p.name,
    brand: text(p.brand, 100),
    gender: p.gender || null,
    type: text(p.shoe_type || p.category, 100),
    color: text(p.color, 100),
    material: text(p.material, 120),
    sizes,
    eur: eurSizes(sizes, p.gender), // about the same in EUR, for a pair labelled UK or US
    condition: text(p.condition_grade, 60),
    condition_notes: text(p.condition_notes, 500),
    description: text(p.content?.short_description || p.description, 700),
    price: p.price == null ? null : Number(p.price),
    was: null, // a real earlier price, see earlierPrices
    several: p.quantity > 1, // more than one pair; the number itself stays inside
    images: (p.images || []).filter((i) => !i.excluded).slice(0, MAX_IMAGES).map((i) => i.url),
    video: p.videos?.[0]?.url || null,
    spin: publicSpin(p.spin),
    studio: p.source?.platform === 'studio', // its photos have the shop logo in the corner
    added_at: p.created_at,
  };
}

/** Delivery and wholesale terms, from the same settings the AI agent quotes. */
export function publicTerms(settings, whatsapp) {
  const price = Number(settings.wholesale_price);
  return {
    whatsapp: whatsapp || null,
    delivery_charge: Number(settings.advance_delivery_charge) || 0,
    payment_method: text(settings.payment_method_name, 40),
    wholesale: {
      price: price > 0 ? price : null,
      min_pairs: Number(settings.wholesale_min_pairs),
      max_pairs: Number(settings.wholesale_max_pairs),
      tokens: tokenChoices(settings),
      lot_info: text(settings.wholesale_lot_info, 1200),
    },
  };
}

/**
 * Earlier prices that are true: the last change was a reduction in the past 30 days, and the higher price had stood for
 * at least a week. Raising a price for a moment never makes an offer. Returns { product id: price }.
 */
export async function earlierPrices() {
  const rows = await many(
    `select distinct on (c.product_id) c.product_id, c.old_price, c.new_price, c.changed_at,
            coalesce((select max(b.changed_at) from product_price_changes b where b.product_id = c.product_id and b.id < c.id), p.created_at) as since
       from product_price_changes c join products p on p.id = c.product_id order by c.product_id, c.id desc`);
  const DAY = 86_400_000;
  return Object.fromEntries(rows.filter((r) => Number(r.old_price) > Number(r.new_price) && Date.now() - r.changed_at < 30 * DAY && r.changed_at - r.since >= 7 * DAY)
    .map((r) => [r.product_id, Number(r.old_price)]));
}

/** Parts that may fail without taking the shoes with them. */
const orElse = (name, work, fallback) => work.catch((err) => {
  logger.warn(`shop.${name}_failed`, { error: err.message });
  return fallback;
});

let cache = null;
let cacheAt = 0;
let loading = null;

async function load() {
  const [{ items }, settings, home] = await Promise.all([
    searchProducts({ purpose: 'retail', inStockOnly: true, limit: MAX_PRODUCTS, maxLimit: MAX_PRODUCTS }),
    getSettings(),
    getShopHome().then((r) => r.home).catch((err) => {
      logger.warn('shop.home_failed', { error: err.message });
      return DEFAULT_HOME; // the shoes matter more than the decoration
    }),
  ]);
  const whatsapp = await businessWhatsAppNumber().catch((err) => {
    logger.warn('shop.number_lookup_failed', { error: err.message });
    return null;
  });
  // A pair without a photo is not shown: customers buy these from the photos.
  const features = await orElse('features', getFeatures(), null);
  const [was, popular] = await Promise.all([
    features?.earlier_price ? orElse('earlier_prices', earlierPrices(), {}) : {},
    orElse('popular', popularSkus(), []),
  ]);
  const products = items.map((p) => ({ ...publicProduct(p), was: was[p.id] || null })).filter((p) => p.images.length).sort((a, b) => new Date(b.added_at) - new Date(a.added_at));
  const [feed, channel] = await Promise.all([publicFeed(products), getFeedSettings().then((s) => s.channel_url)]).catch((err) => {
    logger.warn('shop.feed_failed', { error: err.message });
    return [[], DEFAULT_CHANNEL];
  });
  return { home: publicHome(home), terms: publicTerms(settings, whatsapp), channel: channel || null, feed, features: features ? publicFeatures(features) : {},
    popular: popular.filter((sku) => products.some((p) => p.sku === sku)), products, at: new Date().toISOString() };
}

/** In-stock retail pairs plus terms. Shared by all visitors for 30 seconds, so shop traffic never loads the database. */
export async function getShopCatalog() {
  if (cache && Date.now() - cacheAt < CACHE_MS) return cache;
  loading ??= load().then((r) => {
    cache = r;
    cacheAt = Date.now();
    return r;
  }).finally(() => { loading = null; });
  return loading;
}

export function clearShopCache() {
  cache = null;
}
