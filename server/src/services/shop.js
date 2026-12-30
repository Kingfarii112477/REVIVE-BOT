/**
 * Public shop app (netlify/public/shop): the read-only view of the same inventory the AI agent sells from.
 * Only fields a customer may see leave this file. Never add: purchase_price, wholesale prices per product,
 * exact quantities, internal notes, payment account numbers.
 */
import { logger } from '../lib/logger.js';
import { businessWhatsAppNumber } from './marketing.js';
import { searchProducts } from './products.js';
import { getSettings, tokenChoices } from './settings.js';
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
  return {
    sku: p.sku,
    name: p.brand && p.model ? `${p.brand} ${p.model}` : p.name,
    brand: text(p.brand, 100),
    gender: p.gender || null,
    type: text(p.shoe_type || p.category, 100),
    color: text(p.color, 100),
    material: text(p.material, 120),
    sizes: p.sizes || [],
    condition: text(p.condition_grade, 60),
    condition_notes: text(p.condition_notes, 500),
    description: text(p.content?.short_description || p.description, 700),
    price: p.price == null ? null : Number(p.price),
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
  const products = items.map(publicProduct).filter((p) => p.images.length).sort((a, b) => new Date(b.added_at) - new Date(a.added_at));
  const [feed, channel] = await Promise.all([publicFeed(products), getFeedSettings().then((s) => s.channel_url)]).catch((err) => {
    logger.warn('shop.feed_failed', { error: err.message });
    return [[], DEFAULT_CHANNEL];
  });
  return { home: publicHome(home), terms: publicTerms(settings, whatsapp), channel: channel || null, feed, products, at: new Date().toISOString() };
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
