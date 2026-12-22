/**
 * Compare a customer's shoe photo with real inventory photos (Gemini vision), so the AI only says
 * "this is our item" when the photos actually match. Also used to suggest viewing angles for product photos.
 */
import { generateJson, isGeminiConfigured } from './gemini.js';
import { fetchImageForAnalysis } from './imageAnalysis.js';
import { orderedPhotos } from './spotlight.js';
import { ExternalApiError } from '../lib/errors.js';

const MATCH_SCHEMA = {
  type: 'OBJECT',
  properties: {
    customer_photo_shows: { type: 'STRING', description: 'What the customer photo shows, in a few words' },
    is_footwear: { type: 'BOOLEAN' },
    matches: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          product_id: { type: 'STRING' },
          same_model: { type: 'STRING', enum: ['yes', 'no', 'unsure'] },
          same_colour: { type: 'STRING', enum: ['yes', 'no', 'unsure'] },
          confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
          reason: { type: 'STRING', description: 'Visible evidence, e.g. "same sole pattern and logo"' },
        },
        required: ['product_id', 'same_model', 'same_colour', 'confidence', 'reason'],
      },
    },
  },
  required: ['customer_photo_shows', 'is_footwear', 'matches'],
};

const MATCH_SYSTEM = `You compare a customer's shoe photo with a shop's own product photos.
For each candidate say whether it is the SAME model and the SAME colourway as the customer's photo, using only visible evidence
(silhouette, sole, logo placement, panels, colours). Say "unsure" when the photos do not show enough. Never guess brands you cannot see.`;

/** candidates: products (with images). Returns { customer_photo_shows, is_footwear, matches: [...] } */
export async function matchCustomerPhoto({ image, candidates, model }) {
  if (!isGeminiConfigured()) throw new ExternalApiError('Gemini', 0, 'GEMINI_API_KEY is not configured');
  const parts = [{ text: 'Customer photo:' }, { inlineData: { mimeType: image.mimeType, data: image.buffer.toString('base64') } }];
  const used = [];
  for (const p of candidates.slice(0, 4)) {
    const { photos } = orderedPhotos(p.images, 2);
    const fetched = [];
    for (const ph of photos) {
      try {
        fetched.push(await fetchImageForAnalysis(ph.url));
      } catch {
        // a missing photo only weakens the comparison
      }
    }
    if (!fetched.length) continue;
    used.push(p.sku);
    parts.push({ text: `Candidate ${p.sku}: ${p.name}${p.color ? `, colour ${p.color}` : ''}` });
    for (const f of fetched) parts.push({ inlineData: { mimeType: f.mimeType, data: f.buffer.toString('base64') } });
  }
  if (!used.length) return { customer_photo_shows: null, is_footwear: null, matches: [], note: 'No candidate photos could be loaded' };
  const out = await generateJson({ model, systemInstruction: MATCH_SYSTEM, parts, schema: MATCH_SCHEMA, temperature: 0, maxOutputTokens: 1200 });
  out.matches = (out.matches || []).filter((m) => used.includes(String(m.product_id).toUpperCase()) || used.includes(m.product_id));
  return out;
}

const ANGLE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    photos: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          index: { type: 'INTEGER' },
          angle: { type: 'STRING', enum: ['pair', 'side', 'front', 'back', 'top', 'sole', 'inside', 'detail', 'label', 'box', 'other'] },
          shows_this_product: { type: 'STRING', enum: ['yes', 'no', 'unsure'] },
          duplicate_of_index: { type: 'INTEGER', nullable: true, description: 'Index of an earlier photo that is the same shot, or null' },
          note: { type: 'STRING' },
        },
        required: ['index', 'angle', 'shows_this_product', 'duplicate_of_index', 'note'],
      },
    },
  },
  required: ['photos'],
};

/** Suggest the viewing angle of each product photo and flag photos of another item or repeated shots. */
export async function detectPhotoAngles({ product, model }) {
  const parts = [{ text: `Product: ${product.name}${product.color ? `, colour ${product.color}` : ''}. Classify each photo.` }];
  const indexed = [];
  for (const img of product.images.slice(0, 12)) {
    try {
      const f = await fetchImageForAnalysis(img.url);
      parts.push({ text: `Photo ${indexed.length}:` }, { inlineData: { mimeType: f.mimeType, data: f.buffer.toString('base64') } });
      indexed.push(img);
    } catch {
      // skipped photo
    }
  }
  if (!indexed.length) return [];
  const out = await generateJson({
    model,
    systemInstruction: 'You label shoe product photos by viewing angle for an online shop. pair = both shoes together. Only use visible evidence.',
    parts,
    schema: ANGLE_SCHEMA,
    temperature: 0,
    maxOutputTokens: 1500,
  });
  return (out.photos || [])
    .filter((x) => Number.isInteger(x.index) && indexed[x.index])
    .map((x) => ({
      image_id: indexed[x.index].id,
      angle: x.angle,
      shows_this_product: x.shows_this_product,
      duplicate_of_image_id: Number.isInteger(x.duplicate_of_index) && indexed[x.duplicate_of_index] && x.duplicate_of_index !== x.index
        ? indexed[x.duplicate_of_index].id : null,
      note: x.note,
    }));
}
