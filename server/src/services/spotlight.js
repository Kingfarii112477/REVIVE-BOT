/**
 * Product media for WhatsApp: the "PRODUCT SPOTLIGHT" caption and the photo order.
 * Everything comes from verified inventory fields; nothing is invented, and authenticity or
 * performance claims are left out.
 */
import { formatPKRCode } from '../lib/format.js';

// Claims the shop cannot prove from a listing: never repeated in a caption.
const CLAIM_RE = /\b(100\s*%|authentic|genuine|guarantee[ds]?|waterproof|lifetime|best\s+in|unbreakable|brand\s*new)\b/i;
const cap = (s) => String(s || '').trim().replace(/^\p{Ll}/u, (c) => c.toUpperCase());

/** Up to `max` true selling points: the owner's own, then plain facts from the listing. */
export function sellingPoints(p, max = 3) {
  const points = [];
  const add = (s) => {
    const v = cap(String(s || '').replace(/\s+/g, ' ').trim().replace(/[.!]+$/, ''));
    if (v && v.length <= 90 && !CLAIM_RE.test(v) && !points.some((x) => x.toLowerCase() === v.toLowerCase())) points.push(v);
  };
  for (const s of p.selling_points || p.key_selling_points || []) add(s);
  if (p.color) add(`Colour: ${p.color}`);
  if (p.material) add(`${cap(p.material)} upper`);
  if (p.shoe_type) add(cap(p.shoe_type));
  if (p.condition_notes) add(p.condition_notes.length <= 90 ? p.condition_notes : '');
  return points.slice(0, max);
}

export function spotlightTitle(p) {
  if (p.brand && p.model) return `${p.brand} ${p.model}`;
  return p.name;
}

/** The PRODUCT SPOTLIGHT caption (WhatsApp image captions allow 1024 characters). */
export function spotlightCaption(p, { audience = 'retail' } = {}) {
  const points = sellingPoints(p);
  let price;
  if (audience === 'wholesale' && p.is_wholesale) {
    price = p.wholesale_price != null
      ? `${formatPKRCode(p.wholesale_price)} per pair (wholesale)${p.wholesale_min_qty ? `, minimum ${p.wholesale_min_qty} pairs` : ''}`
      : 'confirmed by our team';
  } else if (p.is_retail) {
    price = p.price != null ? formatPKRCode(p.price) : 'confirmed by our team';
  } else {
    price = 'wholesale only';
  }
  const availability = p.quantity <= 0 ? '❌ Currently out of stock' : p.stock_status === 'low_stock' ? `⚡ Only ${p.quantity} left in stock` : null;
  const lines = [
    '👟 *REVIVE PK – PRODUCT SPOTLIGHT*',
    '',
    `🔥 *${spotlightTitle(p)}*`,
    '',
    ...(points.length ? ['✨ *WHY YOU\'LL LOVE IT:*', ...points.map((x) => `✅ ${x}`), ''] : []),
    p.sizes?.length ? `📏 Size: ${p.sizes.join(', ')}` : null,
    `💰 Price: ${price}`,
    p.condition_grade ? `📦 Quality: ${p.condition_grade}` : null,
    `🆔 Product ID: ${p.sku}`,
    availability,
    '',
    '♻️ Premium Imported Pre-Loved Footwear.',
    '',
    p.quantity > 0 ? 'Would you like to reserve this pair?' : 'Would you like me to show similar pairs that are available?',
  ];
  return lines.filter((l) => l !== null).join('\n').slice(0, 1024);
}

export const ANGLE_ORDER = ['pair', 'front', 'side', 'back', 'top', 'sole', 'inside', 'detail', 'label', 'box', 'other'];

/**
 * The product's own photos to send: cover photo first, then by viewing angle; photos marked "do not send"
 * and duplicates (same file) are skipped. Returns { photos, remaining }.
 */
export function orderedPhotos(images, max = 10) {
  const seen = new Set();
  const list = (images || []).filter((img) => {
    if (img.excluded) return false;
    const key = img.public_id || img.url;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const rank = (img) => (img.position === 0 ? -1 : img.angle ? ANGLE_ORDER.indexOf(img.angle) : ANGLE_ORDER.length);
  list.sort((a, b) => rank(a) - rank(b) || a.position - b.position || a.id - b.id);
  return { photos: list.slice(0, max), remaining: Math.max(0, list.length - max) };
}
