/**
 * The product list for the catalogue of the WhatsApp Business app. Meta (Commerce Manager) fetches it every hour, so the
 * inventory here stays the only place where a price, size or stock is changed. Public, like the shop page: only what
 * customers may see. Fields: https://developers.facebook.com/docs/marketing-api/catalog/reference/
 */
import { HttpError } from '../lib/errors.js';
import { whatsappImageUrl } from '../lib/media.js';
import { csvEscape } from './productImport.js';
import { searchProducts } from './products.js';
import { sizeLine } from './share.js';
import { publicProduct } from './shop.js';
import { orderedPhotos } from './spotlight.js';

const COLUMNS = ['id', 'title', 'description', 'availability', 'condition', 'price', 'link', 'image_link', 'additional_image_link', 'brand', 'color', 'size', 'gender'];
const MAX_PRODUCTS = 2000;
const MAX_PHOTOS = 8;
// A sold pair is named "out of stock" for this long. After that it leaves the list, and Meta removes it.
const SOLD_DAYS = 30;
const GENDERS = { men: 'male', women: 'female', unisex: 'unisex' };

function row(p, origin) {
  const seen = publicProduct(p);
  const photos = orderedPhotos(p.images, MAX_PHOTOS).photos.map((i) => whatsappImageUrl(i.url));
  const sizes = seen.sizes.join(', ');
  return {
    id: seen.sku,
    title: `${seen.name}${sizes ? `, size ${sizes}` : ''}`.slice(0, 200),
    description: [
      seen.description,
      sizeLine(p)?.replace('📏 ', ''),
      seen.condition && `Condition: ${seen.condition}`,
      `Product ID: ${seen.sku}`,
    ].filter(Boolean).join('\n'),
    availability: p.quantity > 0 ? 'in stock' : 'out of stock',
    condition: 'used', // the shop sells pre-loved pairs only
    price: `${seen.price.toFixed(2)} PKR`,
    link: `${origin}/shop/#/p/${encodeURIComponent(seen.sku)}`,
    image_link: photos[0],
    // Separated by commas, so a comma inside an address has to be written as %2C.
    additional_image_link: photos.slice(1).map((u) => u.replaceAll(',', '%2C')).join(','),
    brand: seen.brand || 'REVIVE PK',
    color: seen.color,
    size: sizes,
    gender: GENDERS[seen.gender],
  };
}

export async function catalogueCsv(origin) {
  const { items } = await searchProducts({ purpose: 'retail', limit: MAX_PRODUCTS, maxLimit: MAX_PRODUCTS });
  const soldSince = Date.now() - SOLD_DAYS * 86400_000;
  const rows = items
    .filter((p) => Number(p.price) > 0 && (p.quantity > 0 || new Date(p.updated_at) > soldSince) && p.images?.some((i) => !i.excluded))
    .map((p) => row(p, origin));
  // Meta deletes what is missing in the list. An empty one would clear the customer's catalogue, so it is an error.
  if (!rows.length) throw new HttpError(503, 'There is no product for the WhatsApp catalogue.');
  return `${COLUMNS.join(',')}\r\n${rows.map((r) => COLUMNS.map((c) => csvEscape(r[c])).join(',')).join('\r\n')}\r\n`;
}
