/**
 * Sharing one product from the dashboard to WhatsApp, Instagram, Facebook or any other app: the text and the photos.
 * Only what customers may see: never the wholesale or purchase price.
 */
import { formatPKRCode } from '../lib/format.js';
import { sizeEquivalents, sizeText } from '../lib/sizes.js';
import { whatsappImageUrl } from '../lib/media.js';
import { publicProduct } from './shop.js';
import { orderedPhotos } from './spotlight.js';

const MAX_PHOTOS = 10;

export function sizeLine(p) {
  if (!p.sizes?.length) return null;
  const same = p.sizes.length === 1 && sizeEquivalents(p.sizes[0], p.gender, sizeText(p));
  return `📏 Size: ${same ? same.replace(/ \(.*\)$/, '') : p.sizes.join(', ')}`;
}

/** { text, photos: [{ id, url }], notes }. origin: the address of the dashboard and the shop. */
export function shareContent(p, origin) {
  const seen = publicProduct(p);
  const photos = orderedPhotos(p.images, MAX_PHOTOS).photos;
  const inShop = p.active && p.is_retail && p.quantity > 0 && photos.length > 0;
  // The size, the condition and the stock have their own lines (or change), so they are not repeated from the description.
  const about = (seen.description || '').replace(/\s*\b(Size:?\s[^\n]*?|EU size \d[\d.]*|Only \d+ pairs? available)\.(?=\s|$)/gi, '').trim();
  const text = [
    `👟 ${seen.name}`,
    sizeLine(p),
    p.is_retail && seen.price != null ? `💰 Price: ${formatPKRCode(seen.price)}` : null,
    seen.condition ? `📦 Condition: ${seen.condition}` : null,
    about ? `\n${about}` : null,
    `\n🆔 Product ID: ${seen.sku}`,
    inShop ? `🛒 Order: ${origin}/shop/#/p/${encodeURIComponent(seen.sku)}` : null,
  ].filter(Boolean).join('\n');
  const notes = [
    (p.is_draft || !p.active) && 'This product is not published, so the text has no shop link.',
    p.quantity <= 0 && 'This product is out of stock.',
    (!p.is_retail || p.price == null) && 'There is no retail price, so the text has no price.',
    !photos.length && 'This product has no photos.',
  ].filter(Boolean);
  return { text, notes, photos: photos.map((i) => ({ id: Number(i.id), url: i.url })) };
}

/** Cloudinary and Google Drive photos in a size that every app accepts; other addresses as they are. */
export function shareImageUrl(url) {
  return /^https:\/\/lh3\.googleusercontent\.com\/d\/[\w-]+$/.test(url) ? `${url}=w1600` : whatsappImageUrl(url);
}
