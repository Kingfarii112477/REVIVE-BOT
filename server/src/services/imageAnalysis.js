import { config } from '../config.js';
import { ExternalApiError, HttpError } from '../lib/errors.js';
import { analysisImageUrl } from '../lib/media.js';
import { generateJson, isGeminiConfigured } from './gemini.js';
import { getSettings } from './settings.js';

const S = (description, extra = {}) => ({ type: 'STRING', description, ...extra });
const LIST = (description, max = 10) => ({ type: 'ARRAY', items: { type: 'STRING' }, description, maxItems: max });
const CONFIDENCE = { type: 'STRING', enum: ['high', 'medium', 'low', 'unknown'] };
const GUESS = (what) => ({
  type: 'OBJECT',
  properties: {
    value: S(`${what}, or null when it cannot be read from the photos`, { nullable: true }),
    confidence: CONFIDENCE,
    evidence: S('What in the photo shows this, e.g. "logo on tongue", or why it is unknown'),
  },
  required: ['value', 'confidence', 'evidence'],
});

export const CATEGORIES = ['sneakers', 'running', 'joggers', 'sports', 'casual', 'formal', 'loafers', 'boots', 'sandals',
  'slippers', 'heels', 'flats', 'kids', 'other'];

const ANALYSIS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    is_footwear: { type: 'BOOLEAN', description: 'false when the photos do not show shoes, sandals or boots' },
    title: S('Professional product title, e.g. "Nike Air Max 90 – White/Grey Men\'s Sneaker". Only name a brand/model you can read.'),
    brand: GUESS('Brand'),
    model: GUESS('Model name'),
    shoe_type: S('e.g. low-top sneaker, running shoe, chelsea boot, loafer, slide'),
    category: { type: 'STRING', enum: CATEGORIES },
    gender_suggestion: { type: 'STRING', enum: ['men', 'women', 'unisex', 'kids', 'unknown'] },
    primary_color: S('Main colour in plain words'),
    colors: LIST('All visible colours', 6),
    material: {
      type: 'OBJECT',
      properties: {
        value: S('Visible upper material, e.g. "leather", "mesh", "suede", or null', { nullable: true }),
        confidence: CONFIDENCE,
        note: S('Say it is a visual guess; materials cannot be confirmed from photos'),
      },
      required: ['value', 'confidence', 'note'],
    },
    design_features: LIST('Visible design and construction details (sole type, lacing, stitching, cushioning units...)', 8),
    style: S('Style in a few words, e.g. "retro streetwear runner"'),
    condition: {
      type: 'OBJECT',
      properties: {
        summary: S('Honest visible condition, e.g. "light creasing on toe box, clean sole"'),
        suggested_grade: S('A-grade, B-grade or C-grade from visible wear only'),
        defects: LIST('Each visible defect: scuffs, creases, stains, sole wear, peeling, missing insole. Empty if none visible.', 10),
        confidence: CONFIDENCE,
      },
      required: ['summary', 'suggested_grade', 'defects', 'confidence'],
    },
    selling_points: LIST('4-6 short, true selling points based only on what is visible', 6),
    audience: LIST('Who would buy this (e.g. "college students", "gym goers", "office wear")', 5),
    description: S('Detailed product description, 80-140 words, factual and honest about pre-loved condition'),
    short_description: S('One or two lines for WhatsApp, max 200 characters'),
    marketing_description: S('Catchy marketing paragraph, 40-80 words'),
    retail_copy: S('Selling copy for a single-pair retail buyer, 2-4 lines'),
    wholesale_copy: S('Selling copy for resellers/shop owners buying in bulk, 2-4 lines, no prices'),
    tags: LIST('Short lowercase search tags', 12),
    keywords: LIST('SEO keywords and phrases customers search for', 12),
    uncertain_notes: LIST('Anything you are not sure about and the owner must check (brand, size, material, authenticity...)', 8),
  },
  required: ['is_footwear', 'title', 'brand', 'model', 'shoe_type', 'category', 'gender_suggestion', 'primary_color', 'colors',
    'material', 'design_features', 'style', 'condition', 'selling_points', 'audience', 'description', 'short_description',
    'marketing_description', 'retail_copy', 'wholesale_copy', 'tags', 'keywords', 'uncertain_notes'],
};

const SYSTEM = `You are the product photo analyst of REVIVE PK, a Pakistani shop selling imported pre-loved (second-hand) footwear.
Analyse the shoe photos and write listing content in clear English.

Rules you must follow:
- Describe ONLY what is visible. Never invent anything.
- Brand/model: give a value only if a logo, name or very distinctive design is clearly visible; otherwise null with confidence "unknown". Use "low" when unsure.
- Never state or imply authenticity ("100% original", "genuine", "authentic"): it cannot be verified from photos. Never mention where the item was imported from or its country of origin.
- Material is a visual guess: say "appears to be" in text, and use low confidence unless it is obvious (e.g. clearly mesh).
- Never state a size, price, quantity, discount or delivery time: you cannot know them.
- Condition: be honest. List every visible defect. Do not hide wear to make the item sound better.
- A white round REVIVE logo in the top right corner of a photo is our shop's own mark. It is not on the shoe: never use it as brand, model or design feature.
- Put everything the owner must double-check in uncertain_notes.`;

const AUTH_CLAIM = /\b(100\s*%\s*)?(authentic|genuine|original)\b/i;
const ORIGIN_CLAIM = /\b(imported from|made in|from (the )?(uk|usa|us|china|vietnam|indonesia|europe|japan|korea|italy|thailand))\b/i;

const str = (v, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v, n, max = 200) => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);
const conf = (v) => (['high', 'medium', 'low', 'unknown'].includes(v) ? v : 'unknown');
const guess = (g) => ({ value: str(g?.value, 120) || null, confidence: g?.value ? conf(g?.confidence) : 'unknown', evidence: str(g?.evidence, 300) });

/** Clean the model's answer, flag unsafe claims, and map it onto product fields for the owner to review. */
export function normalizeAnalysis(raw) {
  const a = {
    is_footwear: raw?.is_footwear !== false,
    title: str(raw?.title, 200),
    brand: guess(raw?.brand),
    model: guess(raw?.model),
    shoe_type: str(raw?.shoe_type, 100),
    category: CATEGORIES.includes(raw?.category) ? raw.category : 'other',
    gender_suggestion: ['men', 'women', 'unisex', 'kids'].includes(raw?.gender_suggestion) ? raw.gender_suggestion : 'unknown',
    primary_color: str(raw?.primary_color, 60),
    colors: list(raw?.colors, 6, 40),
    material: {
      value: str(raw?.material?.value, 120) || null,
      confidence: raw?.material?.value ? conf(raw?.material?.confidence) : 'unknown',
      note: str(raw?.material?.note, 300),
    },
    design_features: list(raw?.design_features, 8),
    style: str(raw?.style, 120),
    condition: {
      summary: str(raw?.condition?.summary, 500),
      suggested_grade: str(raw?.condition?.suggested_grade, 30) || 'A-grade',
      defects: list(raw?.condition?.defects, 10),
      confidence: conf(raw?.condition?.confidence),
    },
    selling_points: list(raw?.selling_points, 6, 200),
    audience: list(raw?.audience, 5, 120),
    description: str(raw?.description, 3000),
    short_description: str(raw?.short_description, 300),
    marketing_description: str(raw?.marketing_description, 2000),
    retail_copy: str(raw?.retail_copy, 2000),
    wholesale_copy: str(raw?.wholesale_copy, 2000),
    tags: list(raw?.tags, 15, 40).map((t) => t.toLowerCase()),
    keywords: list(raw?.keywords, 15, 60),
    uncertain_notes: list(raw?.uncertain_notes, 8, 300),
  };

  const warnings = [];
  if (!a.is_footwear) warnings.push('These photos do not look like footwear. Check the photos before saving.');
  const texts = [a.title, a.description, a.short_description, a.marketing_description, a.retail_copy, a.wholesale_copy, ...a.selling_points];
  if (texts.some((t) => AUTH_CLAIM.test(t))) {
    warnings.push('The AI text mentions authenticity ("original/genuine/authentic"). It cannot be verified from photos: edit it unless you have verified the pair yourself.');
  }
  if (texts.some((t) => ORIGIN_CLAIM.test(t))) {
    warnings.push('The AI text mentions where the item comes from. That cannot be seen in photos: edit it or confirm it yourself.');
  }
  if (a.brand.value && a.brand.confidence !== 'high') warnings.push(`Brand "${a.brand.value}" is a ${a.brand.confidence}-confidence guess: confirm it.`);
  if (a.material.value) warnings.push('Material is a visual guess: confirm it before publishing.');
  warnings.push('Size, price and quantity are never read from photos: fill them in yourself.');

  const sure = (g) => (g.value && ['high', 'medium'].includes(g.confidence) ? g.value : null);
  const tags = [...new Set([...a.tags, ...a.colors.map((c) => c.toLowerCase()), a.category].filter(Boolean))].slice(0, 30);
  const conditionNotes = [a.condition.summary, a.condition.defects.length ? `Visible: ${a.condition.defects.join(', ')}` : '']
    .filter(Boolean).join('. ').slice(0, 500);

  // Suggested product fields. Uncertain facts are left empty for the owner to fill.
  const suggested = {
    name: a.title || null,
    brand: sure(a.brand),
    model: sure(a.model),
    category: a.category === 'other' ? null : a.category,
    shoe_type: a.shoe_type || null,
    gender: a.gender_suggestion === 'unknown' ? null : a.gender_suggestion,
    color: a.primary_color || (a.colors.length ? a.colors.join(' / ') : null),
    material: a.material.value && a.material.confidence === 'high' ? a.material.value : null,
    condition_notes: conditionNotes || null,
    description: a.description || null,
    selling_points: a.selling_points,
    tags,
    content: {
      short_description: a.short_description || null,
      marketing_description: a.marketing_description || null,
      retail_copy: a.retail_copy || null,
      wholesale_copy: a.wholesale_copy || null,
      audience: a.audience,
      keywords: a.keywords,
    },
  };
  return { analysis: a, suggested, warnings };
}

/**
 * Analyse 1-6 photos of one product. images: [{ buffer, mimeType }].
 * Nothing is saved: the owner reviews the suggestion and saves it themselves.
 */
export async function analyzeFootwearImages(images, { hint } = {}) {
  if (!isGeminiConfigured()) throw new HttpError(400, 'AI image analysis needs GEMINI_API_KEY. Add it in Netlify → Environment variables.');
  if (!images?.length) throw new HttpError(400, 'Add at least one photo');
  const settings = await getSettings();
  const parts = [
    ...images.slice(0, 6).map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.buffer.toString('base64') } })),
    { text: `Analyse these ${images.length} photo(s) of ONE footwear item for our listing.${hint ? `\nOwner's note: ${str(hint, 500)}` : ''}` },
  ];
  const raw = await generateJson({
    model: settings.ai_model || undefined,
    systemInstruction: SYSTEM,
    parts,
    schema: ANALYSIS_SCHEMA,
    temperature: 0.3,
  });
  return { ...normalizeAnalysis(raw), model: settings.ai_model || config.gemini.model, analyzed_at: new Date().toISOString(), photo_count: images.length };
}

/** Download a stored product photo (https only, size-capped), by default in the size for analysis. */
export async function fetchImageForAnalysis(url, sized = analysisImageUrl) {
  if (!/^https:\/\//.test(url || '')) throw new HttpError(400, 'Only https image links can be used');
  let res;
  try {
    res = await fetch(sized(url), { signal: AbortSignal.timeout(15000), redirect: 'follow' });
  } catch (err) {
    throw new ExternalApiError('Image host', 0, `could not download a product photo (${err.message})`);
  }
  if (!res.ok) throw new ExternalApiError('Image host', res.status, 'could not download a product photo');
  const mimeType = (res.headers.get('content-type') || '').split(';')[0].trim();
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(mimeType)) throw new HttpError(400, 'A product photo link is not a JPEG/PNG/WebP image');
  if (Number(res.headers.get('content-length') || 0) > 8 * 1024 * 1024) throw new HttpError(400, 'A product photo is larger than 8 MB');
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > 8 * 1024 * 1024) throw new HttpError(400, 'A product photo is larger than 8 MB');
  return { buffer, mimeType };
}
