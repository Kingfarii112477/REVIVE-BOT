/** Studio photos: sort a pile of photos into pairs, and turn each pair into a draft for the owner to price. */
import { one } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { generateJson, isGeminiConfigured } from './gemini.js';
import { analyzeFootwearImages } from './imageAnalysis.js';
import { createProduct, getProduct } from './products.js';
import { getSettings } from './settings.js';
import { ANGLE_ORDER } from './spotlight.js';

export const MAX_STUDIO_PHOTOS = 100;
const PROBLEMS = ['none', 'hand', 'one_shoe', 'cut_off', 'blurry', 'not_a_shoe'];

const GROUP_SCHEMA = {
  type: 'OBJECT',
  properties: {
    products: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          looks: { type: 'STRING', description: 'What tells this pair from the others: brand, colours, sole, wear' },
          photos: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                index: { type: 'INTEGER' },
                angle: { type: 'STRING', enum: ANGLE_ORDER },
                problem: { type: 'STRING', enum: PROBLEMS },
              },
              required: ['index', 'angle', 'problem'],
            },
          },
          sure: { type: 'BOOLEAN', description: 'false when any photo might belong to another pair' },
        },
        required: ['looks', 'photos', 'sure'],
      },
    },
  },
  required: ['products'],
};

const GROUP_SYSTEM = `You sort the photos of a second-hand shoe shop. Every pair is one product and was photographed from several sides.
Put all photos of the same pair together, using only what you can see: brand, model, colours of upper, laces, lining and sole, and wear.

Rules:
- Every photo belongs to exactly one product. Use each photo number once.
- The photos are numbered in the order they were taken, so photos of one pair are normally next to each other.
- The same model in another colour is another product. Two pairs of the same model and colour are different products when marks or wear differ.
- A sole or back photo belongs to the pair whose sole, heel and colours fit it.
- Set sure to false when you had to guess for any photo of the product.
- angle: sole = the underside of at least one shoe is turned to the camera, even when the other shoe stands normally beside it; pair = the main view of both shoes together, standing, showing their side at an angle; front = toes towards the camera; back = heels towards the camera; top = from above;
  side = straight from the side; inside = lining or insole; detail = close-up; label = size label; box = shoe box.
- problem: hand = a hand or fingers are visible; one_shoe = only one shoe instead of both; cut_off = part of the shoe is outside the picture; blurry; not_a_shoe; otherwise none.`;

/** Clean the model's answer: each photo once, in the order customers see them; whatever is missing goes to `left`. */
export function normalizeGroups(raw, count) {
  const owner = new Map();
  const products = [];
  for (const g of Array.isArray(raw?.products) ? raw.products : []) {
    const product = { looks: String(g?.looks || '').slice(0, 200), sure: g?.sure === true, photos: [] };
    for (const p of Array.isArray(g?.photos) ? g.photos : []) {
      if (!Number.isInteger(p?.index) || p.index < 0 || p.index >= count) continue;
      if (owner.has(p.index)) {
        if (owner.get(p.index) !== product) { product.sure = false; owner.get(p.index).sure = false; }
        continue;
      }
      owner.set(p.index, product);
      product.photos.push({
        index: p.index,
        angle: ANGLE_ORDER.includes(p.angle) ? p.angle : 'other',
        problem: PROBLEMS.includes(p.problem) ? p.problem : 'none',
      });
    }
    product.photos.sort((a, b) => ANGLE_ORDER.indexOf(a.angle) - ANGLE_ORDER.indexOf(b.angle) || a.index - b.index);
    if (product.photos.length) products.push(product);
  }
  return { products, left: Array.from({ length: count }, (_, i) => i).filter((i) => !owner.has(i)) };
}

export async function groupPhotos(images) {
  if (!isGeminiConfigured()) throw new HttpError(400, 'Sorting photos needs GEMINI_API_KEY. Add it in Netlify → Environment variables.');
  const settings = await getSettings();
  const raw = await generateJson({
    model: settings.ai_model || undefined,
    systemInstruction: GROUP_SYSTEM,
    parts: [
      ...images.flatMap((img, i) => [{ text: `Photo ${i}:` }, { inlineData: { mimeType: img.mimeType, data: img.buffer.toString('base64') } }]),
      { text: `Sort these ${images.length} photos (numbers 0 to ${images.length - 1}) into pairs.` },
    ],
    schema: GROUP_SCHEMA,
    temperature: 0,
    maxOutputTokens: 16384, // 100 photos make a long list
    timeoutMs: 50000,
  });
  return normalizeGroups(raw, images.length);
}

/**
 * The AI writes the listing from the photos; price and size stay empty because photos cannot show them.
 * `check` lists photos the owner should look at again. `key` names this set of photos, so a repeated request finds its draft instead of making another.
 */
export async function draftFromPhotos(images, { key, check = [], actor }) {
  const known = await one(`select id from products where source->>'platform' = 'studio' and source->>'key' = $1`, [key]);
  if (known) return { product: await getProduct(known.id), existing: true };
  const { analysis: a, suggested: s, warnings } = await analyzeFootwearImages(images);
  if (!a.is_footwear) throw new HttpError(422, 'The AI does not see a shoe in these photos');
  const product = await createProduct({
    name: (s.name || [s.color, s.shoe_type].filter(Boolean).join(' ') || 'New pair').slice(0, 200),
    brand: s.brand, model: s.model, category: s.category, shoe_type: s.shoe_type, gender: s.gender, color: s.color, material: s.material,
    condition_grade: a.condition.suggested_grade, condition_notes: s.condition_notes, description: s.description,
    selling_points: s.selling_points, tags: s.tags, content: s.content, ai_analysis: a,
    price: null, sizes: [], quantity: 1, is_retail: true, is_wholesale: false, active: false, is_draft: true,
    source: { platform: 'studio', key, check },
  }, { reason: 'created', actor });
  return { product, existing: false, warnings };
}
