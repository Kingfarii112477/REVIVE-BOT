import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { asyncHandler, HttpError, jsonField } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { analyzeFootwearImages, fetchImageForAnalysis } from '../services/imageAnalysis.js';
import {
  CONTENT_TYPES, deleteMarketing, generateMarketing, LANGUAGES, listMarketing, PLATFORMS, saveMarketing, STYLES,
  updateMarketing,
} from '../services/marketing.js';
import { getProduct } from '../services/products.js';
import { checkPhotos, comparePhotos, draftFromPhotos, groupPhotos, MAX_CHECK_PHOTOS, MAX_STUDIO_PHOTOS } from '../services/studio.js';
import { AI_FIXES, fixResult, startFix } from '../services/studioFix.js';

const idParam = (v) => {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n) || n <= 0) throw new HttpError(400, 'Invalid id');
  return n;
};

// ---------------------------------------------------------------- AI image analyzer
export const aiRouter = express.Router();
aiRouter.use(requireAuth, requirePermission('inventory'));

const photos = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 6 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(jpeg|png|webp|heic|heif)$/.test(file.mimetype)) return cb(null, true);
    cb(new HttpError(400, `${file.originalname}: only JPEG, PNG, WebP or HEIC photos can be analysed`));
  },
});

/** Analyse freshly picked photos (not stored). The owner reviews the result before anything is saved. */
aiRouter.post('/analyze-images', photos.array('files', 6), asyncHandler(async (req, res) => {
  if (!req.files?.length) throw new HttpError(400, 'Add 1 to 6 photos of the same pair');
  const hint = z.string().max(500).optional().parse(req.body?.hint || undefined);
  const result = await analyzeFootwearImages(req.files.map((f) => ({ buffer: f.buffer, mimeType: f.mimetype })), { hint });
  logger.info('ai.analyze_images', { admin: req.admin.id, photos: req.files.length });
  res.json(result);
}));

/** Analyse the photos already saved on a product. */
aiRouter.post('/analyze-product/:id', asyncHandler(async (req, res) => {
  const product = await getProduct(idParam(req.params.id));
  if (!product) throw new HttpError(404, 'Product not found');
  if (!product.images.length) throw new HttpError(400, 'This product has no photos yet. Upload photos first.');
  const images = [];
  for (const img of product.images.slice(0, 4)) images.push(await fetchImageForAnalysis(img.url));
  const result = await analyzeFootwearImages(images, { hint: z.string().max(500).optional().parse(req.body?.hint || undefined) });
  logger.info('ai.analyze_product', { admin: req.admin.id, product: product.sku });
  res.json(result);
}));

// ---------------------------------------------------------------- studio photos → drafts
const small = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024, files: MAX_STUDIO_PHOTOS } });
const asImages = (files) => (files || []).map((f) => ({ buffer: f.buffer, mimeType: 'image/jpeg' }));

/** Which way up each photo is, and what to put right first (open laces, a tag, dirt). Nothing is saved. */
aiRouter.post('/studio/check', small.fields(['files', 'sheets', 'again'].map((name) => ({ name, maxCount: MAX_CHECK_PHOTOS }))), asyncHandler(async (req, res) => {
  const { files = [], sheets = [], again = [] } = req.files || {};
  if (!files.length || files.length !== sheets.length || files.length !== again.length) throw new HttpError(400, 'Add photos first');
  res.json({ photos: await checkPhotos(asImages(files), asImages(sheets), asImages(again)) });
}));

/** The picture AI puts one photo right. The owner compares both pictures before the new one is used. */
aiRouter.post('/studio/fix', small.array('files', 1), asyncHandler(async (req, res) => {
  let what;
  try { what = JSON.parse(req.body.what); } catch { /* said below */ }
  if (!req.files?.length || !Array.isArray(what) || !what.length || !what.every((w) => AI_FIXES.includes(w))) throw new HttpError(400, 'Say what to put right');
  res.status(202).json(await startFix(asImages(req.files)[0], [...new Set(what)]));
}));

aiRouter.get('/studio/fix/:task', asyncHandler(async (req, res) => {
  res.json(await fixResult(req.params.task, String(req.query.ref || '')));
}));

/** A picture the owner made in Google Flow, next to the real photo: what changed on the shoes? Nothing is saved. */
aiRouter.post('/studio/compare', small.array('files', 2), asyncHandler(async (req, res) => {
  if (req.files?.length !== 2) throw new HttpError(400, 'Add the real photo and the new picture');
  const allowed = z.array(z.enum(AI_FIXES)).max(AI_FIXES.length).parse(jsonField(req.body?.allowed) ?? []);
  res.json(await comparePhotos(asImages(req.files), allowed));
}));

/** Which photos show the same pair, and from which side. Nothing is saved. */
aiRouter.post('/studio/groups', small.array('files', MAX_STUDIO_PHOTOS), asyncHandler(async (req, res) => {
  if (!req.files?.length) throw new HttpError(400, 'Add photos first');
  const out = await groupPhotos(asImages(req.files));
  logger.info('ai.studio_groups', { admin: req.admin.id, photos: req.files.length, products: out.products.length });
  res.json(out);
}));

/** One pair becomes one draft: never live, without price and size. The photos are added afterwards. */
aiRouter.post('/studio/draft', photos.array('files', 6), asyncHandler(async (req, res) => {
  if (!req.files?.length) throw new HttpError(400, 'Add photos first');
  const key = z.string().regex(/^[0-9a-f]{64}$/).parse(req.body?.key);
  const check = z.array(z.string().max(200)).max(MAX_STUDIO_PHOTOS).parse(jsonField(req.body?.check) ?? []);
  const out = await draftFromPhotos(asImages(req.files), { key, check, actor: req.admin.email });
  res.status(out.existing ? 200 : 201).json(out);
}));

// ---------------------------------------------------------------- marketing agent
export const marketingRouter = express.Router();
marketingRouter.use(requireAuth, requirePermission('inventory', 'marketing'));

marketingRouter.get('/options', (_req, res) => {
  res.json({
    platforms: PLATFORMS,
    content_types: Object.entries(CONTENT_TYPES).map(([value, t]) => ({ value, label: t.label, needs_products: t.needsProducts, audience: t.audience || null })),
    languages: Object.entries(LANGUAGES).map(([value, label]) => ({ value, label })),
    styles: STYLES,
  });
});

const generateBody = z.object({
  product_ids: z.array(z.coerce.number().int().positive()).max(10).default([]),
  platform: z.enum(PLATFORMS),
  content_type: z.enum(Object.keys(CONTENT_TYPES)),
  language: z.enum(Object.keys(LANGUAGES)),
  style: z.enum(STYLES),
  audience: z.enum(['retail', 'wholesale', 'general']).default('retail'),
  variations: z.coerce.number().int().min(1).max(3).default(2),
  include_price: z.boolean().default(true),
  account_id: z.coerce.number().int().min(1).max(5).nullish(), // whose number goes in the WhatsApp link
  instructions: z.string().trim().max(1000).optional(),
});

marketingRouter.post('/generate', asyncHandler(async (req, res) => {
  const input = generateBody.parse(req.body);
  input.product_ids = [...new Set(input.product_ids)];
  const out = await generateMarketing(input);
  logger.info('marketing.generate', { admin: req.admin.id, type: input.content_type, platform: input.platform, products: input.product_ids.length });
  res.json(out);
}));

const saveBody = z.object({
  title: z.string().trim().min(1).max(200),
  platform: z.enum(PLATFORMS),
  content_type: z.enum(Object.keys(CONTENT_TYPES)),
  language: z.enum(Object.keys(LANGUAGES)),
  style: z.enum(STYLES),
  audience: z.enum(['retail', 'wholesale', 'general']).default('retail'),
  product_ids: z.array(z.coerce.number().int().positive()).max(10).default([]),
  body: z.string().trim().min(1).max(8000),
  hashtags: z.array(z.string().max(60)).max(30).default([]),
  call_to_action: z.string().trim().max(500).nullish(),
});

marketingRouter.get('/contents', asyncHandler(async (req, res) => {
  const platform = PLATFORMS.includes(req.query.platform) ? req.query.platform : null;
  res.json(await listMarketing({ q: String(req.query.q || '').slice(0, 100) || null, platform, limit: req.query.limit, offset: req.query.offset }));
}));
marketingRouter.post('/contents', asyncHandler(async (req, res) => {
  res.status(201).json(await saveMarketing(saveBody.parse(req.body)));
}));
marketingRouter.patch('/contents/:id', asyncHandler(async (req, res) => {
  const patch = saveBody.pick({ title: true, body: true, hashtags: true, call_to_action: true }).partial().parse(req.body);
  res.json(await updateMarketing(idParam(req.params.id), patch));
}));
marketingRouter.delete('/contents/:id', asyncHandler(async (req, res) => {
  await deleteMarketing(idParam(req.params.id));
  res.json({ ok: true });
}));
