import bcrypt from 'bcryptjs';
import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { config, integrationStatus } from '../config.js';
import { many, one, query } from '../db/pool.js';
import { asyncHandler, HttpError, jsonField } from '../lib/errors.js';
import { ORDER_STATUS_LABELS } from '../lib/format.js';
import { logger } from '../lib/logger.js';
import { requireAuth } from '../middleware/auth.js';
import {
  assertPermission, effectivePermissions, hasPermission, PERMISSION_KEYS, PERMISSIONS, ROLE_DEFAULTS, ROLES, requireOwner, requirePermission,
} from '../middleware/permissions.js';
import { summarizeConversation } from '../agent/agent.js';
import { inBackground } from '../lib/runtime.js';
import { scheduleAgent, whenIdle } from '../webhook/processor.js';
import { compareAccounts, getAnalytics, getOverview } from '../services/analytics.js';
import { ANGLE_ORDER } from '../services/spotlight.js';
import {
  deleteImage, deleteMedia, isCloudinaryConfigured, signVideoUpload, spinFolder, uploadImage, videoFolder,
} from '../services/cloudinary.js';
import { cloudinaryVideoUrls, VIDEO_FORMATS, VIDEO_TRANSFORMATION } from '../lib/media.js';
import { publishDraft } from './social.js';
import { productPatchSchema, productSchema } from '../services/productSchema.js';
import { getCustomer, listCustomers, updateCustomer, within24hWindow } from '../services/customers.js';
import { activateHandover, countPaused, listHandovers, resolveAllHandovers, resolveHandover } from '../services/handover.js';
import { sendBusinessInitiated, sendToCustomer } from '../services/messaging.js';
import { countUnread, listNotifications, markNotificationsRead, notifyAdmin } from '../services/notifications.js';
import {
  afterPaymentRejected, afterPaymentVerified, confirmByTeam, notifyOrder, notifyStatusChange, orderMessage, sendOrderSummary,
} from '../services/orderFlow.js';
import { createManualOrder, findOrderCustomers, quoteOrder } from '../services/manualOrders.js';
import {
  ADMIN_TRANSITIONS, changeOrderStatus, DISPATCH_STATUSES, getOrder, listOrders, orderCounts, PRE_CONFIRM_STATUSES,
  setPaymentStatus, updateOrderDetails,
} from '../services/orders.js';
import { getProofImage, paymentQueue, proofWarnings, rejectPayment, verifyPayment } from '../services/payments.js';
import { fetchImageForAnalysis } from '../services/imageAnalysis.js';
import { detectPhotoAngles } from '../services/photoMatch.js';
import {
  addProductImage, addProductVideo, createProduct, deleteProduct, getProduct, productFiltersFromQuery, removeProductImage, setProductSpin,
  searchProducts, setPrimaryImage, updateProduct,
} from '../services/products.js';
import {
  compareVersion, currentVersion, DEFAULT_SETTINGS, getSettings, listSettingsAudit, listVersions, PAYMENT_KEYS, settingPermission, updateSettings, validateSettingsPatch, VOICE_NAMES,
} from '../services/settings.js';
import { languageTests, READY_LANGUAGES, speechModels, TEST_SAMPLES, testLanguage, ttsModels } from '../services/voice.js';
import { shareContent, shareImageUrl, shareSeveral } from '../services/share.js';
import { clearShopCache } from '../services/shop.js';
import { isUpliftConfigured, UPLIFT_VOICES } from '../services/upliftVoice.js';
import { LANGUAGES, VOICE_LANGUAGES } from '../lib/language.js';
import { opusStatus } from '../lib/audio.js';
import { paymentDetailsText } from '../services/orderMessages.js';
import {
  addWholesaleVideo, decideWholesalePayment, listWholesaleLeads, listWholesaleVideos, removeWholesaleVideo, sendSelectedVideo, sendTracking, updateWholesaleLead,
} from '../services/wholesale.js';
import { whatsappFor } from '../services/whatsapp.js';
import { accountSql, canUseAccount, getAccount, isActive, listAccounts, publicAccount, requestAccounts } from '../services/accounts.js';
import { audit, listAudit } from '../services/audit.js';
import { createBackup } from '../services/backup.js';
import { adjustStock, alertLowStock, listMovements, stockReport } from '../services/stock.js';

export const adminRouter = express.Router();
adminRouter.use(requireAuth);

const id = (v) => {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n) || n <= 0) throw new HttpError(400, 'Invalid id');
  return n;
};

/**
 * Every address below that names one chat, customer, order or lead: a member without access to its WhatsApp
 * account gets "not found", for reading and for changing. One gate, so no route can forget the check.
 */
const OWNER_OF = {
  conversations: 'select account_id from conversations where id = $1',
  customers: 'select account_id from customers where id = $1',
  orders: 'select account_id from orders where id = $1',
  'wholesale-leads': 'select c.account_id from wholesale_leads l join customers c on c.id = l.customer_id where l.id = $1',
};
for (const [path, sql] of Object.entries(OWNER_OF)) {
  adminRouter.use(`/${path}/:id`, asyncHandler(async (req, _res, next) => {
    // Same parsing as id() in the routes, so "12abc" is checked as 12. Words such as /orders/counts pass through.
    const n = Number.parseInt(req.params.id, 10);
    if (!req.admin.account_ids || !Number.isFinite(n)) return next();
    const row = await one(sql, [n]);
    if (row && !canUseAccount(req.admin, row.account_id)) throw new HttpError(404, 'Not found');
    next();
  }));
}

// ---------------------------------------------------------------- overview
adminRouter.get('/overview', asyncHandler(async (req, res) => res.json(await getOverview({ accounts: requestAccounts(req), days: req.query.days }))));
adminRouter.get('/analytics', requirePermission('analytics'), asyncHandler(async (req, res) => res.json(await getAnalytics(req.query.days, { accounts: requestAccounts(req) }))));
adminRouter.get('/analytics/accounts', requirePermission('analytics'), asyncHandler(async (req, res) => {
  res.json(await compareAccounts(req.query.days, { accounts: requestAccounts(req) }));
}));

// ---------------------------------------------------------------- stock (one stock for all accounts)
adminRouter.get('/stock/report', requirePermission('inventory', 'analytics', 'orders'), asyncHandler(async (req, res) => res.json(await stockReport({ accounts: req.admin.account_ids }))));
adminRouter.get('/stock/movements', requirePermission('inventory', 'analytics', 'orders'), asyncHandler(async (req, res) => {
  const q = z.object({
    product_id: z.coerce.number().int().positive().optional(), sku: z.string().trim().max(60).optional(),
    reason: z.enum(['', 'opening', 'created', 'sale', 'order_cancelled', 'order_returned', 'adjustment', 'import', 'social_import']).optional(),
    limit: z.coerce.number().int().optional(), offset: z.coerce.number().int().optional(),
  }).parse({ product_id: req.query.product_id, sku: req.query.sku, reason: req.query.reason, limit: req.query.limit, offset: req.query.offset });
  res.json(await listMovements({ productId: q.product_id, sku: q.sku, reason: q.reason, limit: q.limit, offset: q.offset, accounts: req.admin.account_ids }));
}));
adminRouter.post('/products/:id/stock', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const body = z.object({
    change: z.coerce.number().int().min(-100000).max(100000).refine((n) => n !== 0, 'Enter how many pairs were added or removed'),
    note: z.string().trim().min(3, 'Write the reason').max(300),
  }).parse(req.body);
  await adjustStock(id(req.params.id), { ...body, actor: req.admin.email });
  await alertLowStock();
  res.json(await getProduct(id(req.params.id)));
}));

// ---------------------------------------------------------------- products
adminRouter.get('/products', asyncHandler(async (req, res) => {
  const result = await searchProducts({ ...productFiltersFromQuery(req.query), limit: req.query.limit || 50, offset: req.query.offset });
  res.json(result);
}));
adminRouter.get('/products/categories', asyncHandler(async (_req, res) => {
  res.json(await many(`select category, count(*)::int as count from products where category is not null group by category order by count desc`));
}));
adminRouter.get('/products/:id', asyncHandler(async (req, res) => {
  const p = await getProduct(id(req.params.id));
  if (!p) throw new HttpError(404, 'Product not found');
  res.json(p);
}));
/** Text and photos of one product, to share from the phone or computer to any app. */
adminRouter.get('/products/:id/share', asyncHandler(async (req, res) => {
  const p = await getProduct(id(req.params.id));
  if (!p) throw new HttpError(404, 'Product not found');
  res.json(shareContent(p, config.publicUrl || config.appBaseUrl));
}));
adminRouter.get('/inventory/share', asyncHandler(async (req, res) => {
  const ids = z.string().transform((s) => [...new Set(s.split(','))]).pipe(z.array(z.coerce.number().int().positive()).min(1).max(30, 'Share at most 30 pairs at a time')).parse(req.query.ids);
  const { items } = await searchProducts({ ids, includeInactive: true, limit: ids.length });
  const products = ids.map((x) => items.find((p) => Number(p.id) === x)).filter(Boolean);
  const result = shareSeveral(products, config.publicUrl || config.appBaseUrl);
  if (!result.groups.length) throw new HttpError(400, 'None of these pairs can be shared: they are sold out or not published');
  res.json(result);
}));
/** One photo through our own address: the browser may not read files from the photo hosts directly. */
adminRouter.get('/products/:id/images/:imageId/file', asyncHandler(async (req, res) => {
  const img = await one('select url from product_images where id = $1 and product_id = $2', [id(req.params.imageId), id(req.params.id)]);
  if (!img) throw new HttpError(404, 'Photo not found');
  const { buffer, mimeType } = await fetchImageForAnalysis(img.url, shareImageUrl);
  res.set({ 'content-type': mimeType, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' });
  res.send(buffer);
}));
const PRICE_FIELDS = ['price', 'wholesale_price', 'purchase_price', 'wholesale_min_qty'];
adminRouter.post('/products', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const data = productSchema.parse(req.body);
  if (PRICE_FIELDS.some((k) => data[k] != null)) assertPermission(req.admin, 'pricing', 'set prices');
  res.status(201).json(await createProduct(data, { reason: 'created', actor: req.admin.email }));
}));
adminRouter.patch('/products/:id', requirePermission('inventory', 'pricing'), asyncHandler(async (req, res) => {
  const { quantity_was: quantityWas, ...patch } = req.body || {};
  const data = productPatchSchema.parse(patch);
  // A pair may have been sold while the form was open: never write an old number over the real stock.
  if (data.quantity !== undefined && quantityWas !== undefined && quantityWas !== null) {
    const cur = await one('select quantity from products where id = $1', [id(req.params.id)]);
    if (cur && cur.quantity !== Number(quantityWas)) {
      throw new HttpError(409, `The stock changed while you were editing (now ${cur.quantity}). Reload the product and try again.`);
    }
  }
  const priceChange = PRICE_FIELDS.some((k) => data[k] !== undefined);
  const otherChange = Object.keys(data).some((k) => !PRICE_FIELDS.includes(k));
  if (priceChange) assertPermission(req.admin, 'pricing', 'change prices');
  if (otherChange) assertPermission(req.admin, 'inventory', 'edit products');
  if (data.active === true) {
    const cur = await one('select is_draft from products where id = $1', [id(req.params.id)]);
    if (cur?.is_draft) throw new HttpError(400, 'This is a draft: use Publish to make it live.');
  }
  res.json(await updateProduct(id(req.params.id), data, { reason: 'adjustment', actor: req.admin.email, note: 'Edited in the product form' }));
}));
adminRouter.post('/products/:id/publish', requirePermission('inventory'), asyncHandler(async (req, res) => {
  res.json(await publishDraft(id(req.params.id)));
}));
adminRouter.delete('/products/:id', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const r = await deleteProduct(id(req.params.id));
  for (const pid of r.images || []) await deleteImage(pid).catch((e) => logger.error('cloudinary.delete', e));
  for (const pid of r.videos || []) await deleteMedia(pid, 'video').catch((e) => logger.error('cloudinary.delete', e));
  res.json(r);
}));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 10 },
  fileFilter: (_req, file, cb) => cb(null, /^image\/(jpeg|png|webp|heic|heif)$/.test(file.mimetype)),
});
adminRouter.post('/products/:id/images', requirePermission('inventory'), upload.array('files', 10), asyncHandler(async (req, res) => {
  const productId = id(req.params.id);
  const added = [];
  const angles = z.array(z.enum(ANGLE_ORDER).nullable()).max(10).parse(jsonField(req.body?.angles) ?? []);
  if (req.files?.length) {
    if (!isCloudinaryConfigured()) throw new HttpError(400, 'Cloudinary is not configured. Add an image URL instead, or set CLOUDINARY_* variables.');
    for (const [i, f] of req.files.entries()) {
      const up = await uploadImage(f.buffer, f.mimetype, f.originalname);
      added.push(await addProductImage(productId, up.url, up.publicId, angles[i] ?? null));
    }
  } else if (req.body?.url) {
    const url = z.string().url().startsWith('https://').parse(req.body.url);
    added.push(await addProductImage(productId, url, null));
  } else {
    throw new HttpError(400, 'Send image files (JPEG/PNG/WebP/HEIC up to 8 MB) or an https image URL');
  }
  res.status(201).json({ added, product: await getProduct(productId) });
}));
adminRouter.delete('/products/:id/images/:imageId', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const img = await removeProductImage(id(req.params.id), id(req.params.imageId));
  if (!img) throw new HttpError(404, 'Image not found');
  if (img.public_id) await deleteImage(img.public_id).catch((e) => logger.error('cloudinary.delete', e));
  res.json({ ok: true });
}));

adminRouter.post('/products/:id/images/:imageId/primary', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const productId = id(req.params.id);
  await setPrimaryImage(productId, id(req.params.imageId));
  res.json(await getProduct(productId));
}));
// Viewing angle (photos are sent in angle order) and "do not send" for photos of another item or repeats.
adminRouter.patch('/products/:id/images/:imageId', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const productId = id(req.params.id);
  const body = z.object({
    angle: z.enum(ANGLE_ORDER).nullable().optional(),
    excluded: z.boolean().optional(),
  }).strict().parse(req.body);
  const sets = Object.keys(body);
  if (!sets.length) throw new HttpError(400, 'Nothing to change');
  const img = await one(
    `update product_images set ${sets.map((k, i) => `${k} = $${i + 3}`).join(', ')} where id = $1 and product_id = $2 returning *`,
    [id(req.params.imageId), productId, ...sets.map((k) => body[k])],
  );
  if (!img) throw new HttpError(404, 'Image not found');
  res.json(await getProduct(productId));
}));
/** AI suggestion of each photo's angle, plus photos that look like another item or a repeat. Nothing is saved. */
adminRouter.post('/products/:id/images/detect-angles', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const product = await getProduct(id(req.params.id));
  if (!product) throw new HttpError(404, 'Product not found');
  if (!product.images.length) throw new HttpError(400, 'This product has no photos yet');
  const settings = await getSettings();
  try {
    res.json({ suggestions: await detectPhotoAngles({ product, model: settings.ai_model || undefined }) });
  } catch (err) {
    throw new HttpError(502, `Photo check failed: ${err.message}`);
  }
}));

// Videos go straight from the browser to Cloudinary with a short-lived signature, then get recorded here.
const signVideo = () => {
  if (!isCloudinaryConfigured()) {
    throw new HttpError(400, 'Video upload needs Cloudinary. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in Netlify.');
  }
  return signVideoUpload({ eager: `${VIDEO_TRANSFORMATION}/mp4` });
};
const uploadedVideo = (input) => {
  const body = z.object({
    public_id: z.string().max(300).regex(/^[A-Za-z0-9_\-/.]+$/),
    format: z.string().toLowerCase().refine((f) => VIDEO_FORMATS.includes(f), 'Unsupported video format'),
    duration: z.coerce.number().min(0).max(36000).nullish(),
    bytes: z.coerce.number().int().min(0).max(2_000_000_000).nullish(),
  }).parse(input);
  // Only accept assets from our own signed folder; URLs are built here, not taken from the browser.
  if (!body.public_id.startsWith(`${videoFolder()}/`) || body.public_id.includes('..')) {
    throw new HttpError(400, 'This video was not uploaded through REVIVE PK');
  }
  const urls = cloudinaryVideoUrls(config.cloudinary.cloudName, body.public_id, body.format);
  return { ...urls, public_id: body.public_id, duration_sec: body.duration ?? null, bytes: body.bytes ?? null };
};
adminRouter.post('/products/:id/videos/sign', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const sig = signVideo();
  if (!(await getProduct(id(req.params.id)))) throw new HttpError(404, 'Product not found');
  res.json(sig);
}));
adminRouter.post('/products/:id/videos', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const productId = id(req.params.id);
  const video = await addProductVideo(productId, uploadedVideo(req.body));
  res.status(201).json({ video, product: await getProduct(productId) });
}));
adminRouter.post('/products/:id/videos/url', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const productId = id(req.params.id);
  const url = z.string().url().startsWith('https://', 'Video link must start with https://').max(1000).parse(req.body?.url);
  const video = await addProductVideo(productId, { url, original_url: url });
  res.status(201).json({ video, product: await getProduct(productId) });
}));
adminRouter.delete('/products/:id/videos/:videoId', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const productId = id(req.params.id);
  const v = await one('delete from product_videos where id = $1 and product_id = $2 returning *', [id(req.params.videoId), productId]);
  if (!v) throw new HttpError(404, 'Video not found');
  if (v.public_id) await deleteMedia(v.public_id, 'video').catch((e) => logger.error('cloudinary.delete', e));
  res.json({ ok: true, product: await getProduct(productId) });
}));

// 360° view: the browser takes the steps out of the turning video and sends them as one picture.
const spinSchema = z.object({
  frames: z.coerce.number().int().min(12).max(72), cols: z.coerce.number().int().min(1).max(12),
  width: z.coerce.number().int().min(100).max(1200), height: z.coerce.number().int().min(100).max(1200),
}).refine((s) => s.frames % s.cols === 0, 'The picture must have full rows');
const removeStored = (publicId) => publicId && deleteImage(publicId).catch((e) => logger.error('cloudinary.delete', e));
adminRouter.post('/products/:id/spin', requirePermission('inventory'), upload.single('file'), asyncHandler(async (req, res) => {
  const productId = id(req.params.id);
  if (!isCloudinaryConfigured()) throw new HttpError(400, 'The 360° view needs Cloudinary. Add the CLOUDINARY_ settings first.');
  if (!req.file) throw new HttpError(400, 'The 360° picture is missing');
  const spin = spinSchema.parse(req.body);
  if (!(await one('select 1 from products where id = $1', [productId]))) throw new HttpError(404, 'Product not found');
  const up = await uploadImage(req.file.buffer, req.file.mimetype, req.file.originalname, spinFolder());
  if (up.width && (up.width !== spin.cols * spin.width || up.height !== (spin.frames / spin.cols) * spin.height)) {
    await removeStored(up.publicId);
    throw new HttpError(400, 'The 360° picture has the wrong size. Make it again from the video.');
  }
  await removeStored(await setProductSpin(productId, { url: up.url, public_id: up.publicId, ...spin }));
  clearShopCache();
  res.status(201).json(await getProduct(productId));
}));
adminRouter.delete('/products/:id/spin', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const productId = id(req.params.id);
  await removeStored(await setProductSpin(productId, null));
  clearShopCache();
  res.json(await getProduct(productId));
}));

// ---------------------------------------------------------------- customers
adminRouter.get('/customers', requirePermission('customers'), asyncHandler(async (req, res) => {
  res.json(await listCustomers({ q: req.query.q, type: req.query.type, tag: req.query.tag, accounts: requestAccounts(req), limit: req.query.limit, offset: req.query.offset }));
}));
adminRouter.get('/customers/:id', requirePermission('customers'), asyncHandler(async (req, res) => {
  const customer = await getCustomer(id(req.params.id));
  if (!customer) throw new HttpError(404, 'Customer not found');
  const [conversation, orders, leads] = await Promise.all([
    one('select * from conversations where customer_id = $1', [customer.id]),
    many('select * from orders where customer_id = $1 order by created_at desc limit 50', [customer.id]),
    many('select * from wholesale_leads where customer_id = $1 order by created_at desc', [customer.id]),
  ]);
  res.json({ customer, conversation, orders, leads, within24h: within24hWindow(customer) });
}));
adminRouter.patch('/customers/:id', requirePermission('customers'), asyncHandler(async (req, res) => {
  const body = z.object({
    name: z.string().max(200).nullish(), phone: z.string().max(30).nullish(), city: z.string().max(100).nullish(),
    address: z.string().max(500).nullish(), customer_type: z.enum(['unknown', 'retail', 'wholesale', 'general']).optional(),
    language: z.string().max(30).nullish(), tags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(30).optional(),
    notes: z.string().max(4000).nullish(), opted_out: z.boolean().optional(),
    marketing_opt_in: z.string().trim().min(3).max(200).nullable().optional(), // how the customer agreed; null = no consent
  }).parse(req.body);
  const c = await updateCustomer(id(req.params.id), body);
  if (!c) throw new HttpError(404, 'Customer not found');
  res.json(c);
}));

// ---------------------------------------------------------------- conversations
adminRouter.get('/conversations', requirePermission('customers'), asyncHandler(async (req, res) => {
  const where = [accountSql(requestAccounts(req), 'conv.account_id')];
  const params = [];
  const p = (v) => { params.push(v); return `$${params.length}`; };
  if (req.query.assigned === 'me') where.push(`conv.assigned_to = ${p(req.admin.id)}`);
  else if (req.query.assigned === 'none') where.push('conv.assigned_to is null');
  if (req.query.unread === 'true') where.push('conv.unread_count > 0');
  if (req.query.mode) where.push(`conv.mode = ${p(req.query.mode)}`);
  if (req.query.attention === 'true') where.push('conv.needs_attention');
  if (req.query.intent) where.push(`conv.intent = ${p(req.query.intent)}`);
  if (req.query.q) where.push(`lower(coalesce(c.name,'') || ' ' || coalesce(c.profile_name,'') || ' ' || c.wa_id) like ${p(`%${String(req.query.q).toLowerCase()}%`)}`);
  const rows = await many(
    `select conv.*, u.name as assigned_name, c.wa_id, c.name, c.profile_name, c.customer_type, c.tags, c.last_inbound_at as customer_last_inbound,
            (select json_build_object('body', m.body, 'direction', m.direction, 'sender', m.sender, 'type', m.type, 'created_at', m.created_at)
               from messages m where m.conversation_id = conv.id order by m.created_at desc, m.id desc limit 1) as last_message
       from conversations conv join customers c on c.id = conv.customer_id left join admin_users u on u.id = conv.assigned_to
      where ${where.join(' and ')}
      order by conv.needs_attention desc, conv.last_message_at desc nulls last limit ${Math.min(Number(req.query.limit) || 100, 300)}`,
    params,
  );
  res.json(rows);
}));
/** Search inside all messages of the accounts this member may see. */
adminRouter.get('/messages/search', requirePermission('customers'), asyncHandler(async (req, res) => {
  const q = z.string().trim().min(2, 'Type at least 2 letters').max(100).parse(req.query.q);
  res.json(await many(
    `select m.id, m.conversation_id, m.body, m.direction, m.sender, m.created_at, conv.account_id, c.name, c.profile_name, c.wa_id
       from messages m join conversations conv on conv.id = m.conversation_id join customers c on c.id = m.customer_id
      where lower(m.body) like $1 and ${accountSql(requestAccounts(req), 'conv.account_id')} order by m.id desc limit 50`,
    [`%${q.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`],
  ));
}));
/** Team members who can take a chat of this account. */
adminRouter.get('/conversations/assignees', requirePermission('customers'), asyncHandler(async (req, res) => {
  const accountId = z.coerce.number().int().min(1).max(5).parse(req.query.account_id);
  if (!canUseAccount(req.admin, accountId)) throw new HttpError(404, 'Not found');
  const rows = await many('select id, name, role, permissions, account_ids from admin_users where active order by name');
  res.json(rows.map((m) => ({ ...m, permissions: effectivePermissions(m), account_ids: m.role === 'owner' ? null : m.account_ids }))
    .filter((m) => hasPermission(m, 'customers') && canUseAccount(m, accountId)).map((m) => ({ id: m.id, name: m.name, role: m.role })));
}));
adminRouter.get('/conversations/paused', requirePermission('customers'), asyncHandler(async (req, res) => {
  res.json(await countPaused({ accounts: requestAccounts(req) }));
}));
adminRouter.post('/conversations/resume-all', requirePermission('customers'), asyncHandler(async (req, res) => {
  res.json({ resumed: await resolveAllHandovers(req.admin.id, { accounts: requestAccounts(req) }) });
}));
adminRouter.get('/conversations/:id', requirePermission('customers'), asyncHandler(async (req, res) => {
  const convId = id(req.params.id);
  const conversation = await one('select conv.*, u.name as assigned_name from conversations conv left join admin_users u on u.id = conv.assigned_to where conv.id = $1', [convId]);
  if (!conversation) throw new HttpError(404, 'Conversation not found');
  const customer = await getCustomer(conversation.customer_id);
  const before = req.query.before ? id(req.query.before) : null;
  const messages = (await many(
    `select * from messages where conversation_id = $1 ${before ? 'and id < $2' : ''} order by id desc limit 100`,
    before ? [convId, before] : [convId],
  )).reverse();
  const handover = await one(`select * from human_handover where conversation_id = $1 and status = 'active'`, [convId]);
  const orders = await many('select id, order_number, status, payment_status, total, created_at from orders where conversation_id = $1 order by created_at desc limit 10', [convId]);
  const notes = await many('select * from conversation_notes where conversation_id = $1 order by id desc limit 50', [convId]);
  const assignments = await many(
    `select a.id, a.created_at, u.name as assigned_name, b.name as assigned_by_name from conversation_assignments a
       left join admin_users u on u.id = a.assigned_to left join admin_users b on b.id = a.assigned_by where a.conversation_id = $1 order by a.id desc limit 10`, [convId]);
  const account = publicAccount(await getAccount(conversation.account_id), { credentials: false });
  res.json({ conversation, customer, messages, handover, orders, notes, assignments, account, within24h: within24hWindow(customer) });
}));
adminRouter.post('/conversations/:id/notes', requirePermission('customers'), asyncHandler(async (req, res) => {
  const { body } = z.object({ body: z.string().trim().min(1).max(4000) }).parse(req.body);
  const { conversation } = await loadConv(id(req.params.id));
  res.status(201).json(await one('insert into conversation_notes (conversation_id, author_id, author_name, body) values ($1, $2, $3, $4) returning *', [
    conversation.id, req.admin.id, req.admin.name, body,
  ]));
}));
adminRouter.delete('/conversations/:id/notes/:noteId', requirePermission('customers'), asyncHandler(async (req, res) => {
  const r = await query('delete from conversation_notes where id = $1 and conversation_id = $2 and (author_id = $3 or $4)', [
    id(req.params.noteId), id(req.params.id), req.admin.id, req.admin.role === 'owner',
  ]);
  if (!r.rowCount) throw new HttpError(404, 'You can only delete your own notes');
  res.json({ ok: true });
}));
adminRouter.post('/conversations/:id/assign', requirePermission('customers'), asyncHandler(async (req, res) => {
  const { admin_id: to } = z.object({ admin_id: z.number().int().positive().nullable() }).parse(req.body);
  const { conversation, customer } = await loadConv(id(req.params.id));
  if (to) {
    const m = await one('select id, role, permissions, account_ids, active from admin_users where id = $1', [to]);
    const member = m && { ...m, permissions: effectivePermissions(m), account_ids: m.role === 'owner' ? null : m.account_ids };
    if (!member?.active || !hasPermission(member, 'customers') || !canUseAccount(member, conversation.account_id)) {
      throw new HttpError(400, 'This team member has no access to chats of this WhatsApp account');
    }
  }
  if ((conversation.assigned_to || null) !== to) {
    await query('update conversations set assigned_to = $2 where id = $1', [conversation.id, to]);
    await query('insert into conversation_assignments (conversation_id, assigned_to, assigned_by) values ($1, $2, $3)', [conversation.id, to, req.admin.id]);
    if (to && to !== req.admin.id) {
      const who = await one('select name from admin_users where id = $1', [to]);
      await notifyAdmin({ type: 'chat_assigned', title: `Chat assigned to ${who.name}`, body: customer.name || customer.profile_name || customer.wa_id, conversationId: conversation.id });
    }
  }
  res.json({ ok: true, assigned_to: to });
}));
/** Products in stock that fit what this customer asked for, to send with one tap. */
adminRouter.get('/conversations/:id/recommendations', requirePermission('customers'), asyncHandler(async (req, res) => {
  const { conversation, customer } = await loadConv(id(req.params.id));
  const pref = customer.preferences || {};
  const base = { inStockOnly: true, purpose: customer.customer_type === 'wholesale' ? 'wholesale' : 'retail', limit: 4, maxLimit: 4 };
  const size = pref.sizes?.at(-1);
  const brand = pref.brands?.at(-1);
  const selected = conversation.context?.selected_product?.sku;
  let items = [];
  for (const f of [{ size, brand }, { size }, { brand }, {}]) {
    if (Object.keys(f).length && !Object.values(f).some(Boolean)) continue;
    ({ items } = await searchProducts({ ...base, ...f }));
    if (items.length) break;
  }
  res.json({
    based_on: { size: size || null, brand: brand || null, selected: selected || null },
    items: items.map((p) => ({ id: p.id, sku: p.sku, name: p.name, sizes: p.sizes, quantity: p.quantity, price: base.purpose === 'wholesale' ? p.wholesale_price : p.price, image: p.images[0]?.url || null })),
  });
}));
adminRouter.post('/conversations/:id/read', requirePermission('customers'), asyncHandler(async (req, res) => {
  await query('update conversations set unread_count = 0 where id = $1', [id(req.params.id)]);
  await query('update admin_notifications set read_at = now() where conversation_id = $1 and read_at is null', [id(req.params.id)]);
  res.json({ ok: true });
}));

async function loadConv(convId) {
  const conversation = await one('select * from conversations where id = $1', [convId]);
  if (!conversation) throw new HttpError(404, 'Conversation not found');
  const customer = await getCustomer(conversation.customer_id);
  return { conversation, customer };
}

adminRouter.post('/conversations/:id/messages', requirePermission('customers'), asyncHandler(async (req, res) => {
  const body = z.object({
    text: z.string().trim().min(1).max(4096).optional(),
    template_name: z.string().trim().min(1).max(512).optional(),
    template_language: z.string().trim().max(20).optional(),
    template_params: z.array(z.string().max(1000)).max(10).optional(),
    image_url: z.string().url().startsWith('https://').optional(),
  }).parse(req.body);
  const { conversation, customer } = await loadConv(id(req.params.id));
  let r;
  if (body.template_name) {
    r = await sendToCustomer({ conversation, customer, sender: 'admin', kind: 'template',
      template: { name: body.template_name, language: body.template_language || 'en', params: body.template_params || [] } });
  } else {
    if (!within24hWindow(customer)) {
      throw new HttpError(409, 'The 24-hour customer service window is closed. Send an approved template instead.');
    }
    if (!body.text && !body.image_url) throw new HttpError(400, 'Message text is required');
    r = body.image_url
      ? await sendToCustomer({ conversation, customer, sender: 'admin', kind: 'image', imageUrl: body.image_url, text: body.text })
      : await sendToCustomer({ conversation, customer, sender: 'admin', text: body.text });
  }
  await query('update conversations set unread_count = 0, needs_attention = false where id = $1', [conversation.id]);
  if (!r.ok) throw new HttpError(502, `WhatsApp did not accept the message: ${r.error}`);
  res.status(201).json(r);
}));
adminRouter.post('/conversations/:id/takeover', requirePermission('customers'), asyncHandler(async (req, res) => {
  const { conversation, customer } = await loadConv(id(req.params.id));
  await activateHandover({ conversation, customer, reason: `Taken over by ${req.admin.email}`, category: 'admin', triggeredBy: 'admin' });
  await query('update conversations set needs_attention = false where id = $1', [conversation.id]);
  res.json({ ok: true, mode: 'human' });
}));
adminRouter.post('/conversations/:id/resume', requirePermission('customers'), asyncHandler(async (req, res) => {
  const convId = id(req.params.id);
  const conv = await resolveHandover(convId, req.admin.id);
  if (!conv) throw new HttpError(404, 'Conversation not found');
  // If the customer is waiting on an unanswered message, let the AI pick it up.
  if (req.body?.reply_now) {
    inBackground('reply', { conversationId: convId }, () => {
      scheduleAgent(convId);
      return whenIdle();
    });
  }
  res.json({ ok: true, mode: 'ai' });
}));
adminRouter.post('/conversations/:id/summarize', requirePermission('customers'), asyncHandler(async (req, res) => {
  try {
    res.json({ summary: await summarizeConversation(id(req.params.id)) });
  } catch (err) {
    throw new HttpError(502, `Could not summarise: ${err.message}`);
  }
}));
/**
 * Play a voice note / show a photo of this chat in the dashboard. Streamed from WhatsApp for signed-in
 * team members only; nothing is stored (WhatsApp keeps media for about 30 days).
 */
adminRouter.get('/conversations/:id/messages/:messageId/media', requirePermission('customers'), asyncHandler(async (req, res) => {
  const m = await one('select m.media_id, m.type, m.metadata, c.account_id from messages m join conversations c on c.id = m.conversation_id where m.id = $1 and m.conversation_id = $2', [id(req.params.messageId), id(req.params.id)]);
  if (!m?.media_id || !['audio', 'image', 'video', 'document', 'sticker'].includes(m.type)) throw new HttpError(404, 'No media on this message');
  // Our own voice replies are uploaded by us: WhatsApp gives them a media id we can fetch the same way.
  let media;
  try {
    media = await (await whatsappFor(m.account_id)).downloadMedia(m.media_id, { maxBytes: 16 * 1024 * 1024 });
  } catch (err) {
    throw new HttpError(502, `WhatsApp no longer has this file (${err.message})`);
  }
  res.setHeader('content-type', media.mimeType || 'application/octet-stream');
  res.setHeader('cache-control', 'private, no-store');
  res.setHeader('content-disposition', 'inline');
  res.setHeader('x-content-type-options', 'nosniff');
  res.send(media.buffer);
}));

// ---------------------------------------------------------------- orders
const ORDER_GROUPS = {
  open: PRE_CONFIRM_STATUSES,
  payments: ['payment_pending', 'payment_verification'],
  approval: ['payment_verified', 'summary_sent', 'awaiting_approval'],
  dispatch: ['confirmed', 'preparing_dispatch'],
  shipping: ['dispatched', 'in_transit'],
  done: ['delivered', 'cancelled', 'returned'],
};
const canSeeOrders = requirePermission('orders', 'approve_payments', 'dispatch');

adminRouter.get('/orders', canSeeOrders, asyncHandler(async (req, res) => {
  const statuses = ORDER_GROUPS[req.query.group] || null;
  res.json(await listOrders({
    status: req.query.status, statuses, q: req.query.q, customerId: req.query.customer_id, accounts: requestAccounts(req), limit: req.query.limit, offset: req.query.offset,
  }));
}));
adminRouter.get('/orders/counts', canSeeOrders, asyncHandler(async (req, res) => {
  const counts = await orderCounts({ accounts: requestAccounts(req) });
  const groups = Object.fromEntries(Object.entries(ORDER_GROUPS).map(([g, list]) => [g, list.reduce((n, st) => n + (counts[st] || 0), 0)]));
  res.json({ counts, groups });
}));
adminRouter.get('/orders/payment-queue', requirePermission('approve_payments'), asyncHandler(async (req, res) => res.json(await paymentQueue({ accounts: requestAccounts(req) }))));
const orderItems = z.array(z.object({
  sku: z.string().trim().min(1).max(60), size: z.string().trim().max(20).nullish(), quantity: z.number().int().min(1).max(100),
  unit_price: z.number().min(1).max(10_000_000).nullish(),
})).min(1).max(30);
const summaryLanguage = z.enum(['en', 'roman_urdu', 'ur']).optional();
/** Known customers with this number, to fill in a new order. */
adminRouter.get('/orders/customer', requirePermission('orders'), asyncHandler(async (req, res) => {
  const customerId = req.query.customer_id ? id(req.query.customer_id) : null;
  res.json({ items: await findOrderCustomers({ phone: String(req.query.phone || ''), customerId, accounts: requestAccounts(req) }) });
}));
/** Amounts and problems of an order before it is saved. */
adminRouter.post('/orders/quote', requirePermission('orders'), asyncHandler(async (req, res) => {
  res.json(await quoteOrder(z.object({ items: orderItems }).parse(req.body).items, await getSettings()));
}));
/** An order the team writes itself. Nothing is sent to the customer. */
adminRouter.post('/orders', requirePermission('orders'), asyncHandler(async (req, res) => {
  const body = z.object({
    account_id: z.number().int().min(1).max(5), items: orderItems, whatsapp_number: z.string().max(30), phone: z.string().max(30).nullish(),
    customer_name: z.string().max(200), address: z.string().max(500), city: z.string().max(100), province: z.string().max(60).nullish(),
    postal_code: z.string().max(10).nullish(), notes: z.string().max(1000).nullish(), language: summaryLanguage,
  }).strict().parse(req.body);
  if (!canUseAccount(req.admin, body.account_id)) throw new HttpError(403, 'You do not have access to this WhatsApp account. Ask the owner.');
  const order = await createManualOrder({ accountId: body.account_id, input: body, settings: await getSettings({ fresh: true }), by: req.admin.email });
  await audit(req.admin, 'order_created', { accountId: body.account_id, target: order.order_number, detail: { total: order.total } });
  res.status(201).json(order);
}));
adminRouter.get('/orders/:id/message', canSeeOrders, asyncHandler(async (req, res) => {
  res.json(await orderMessage(id(req.params.id), { language: summaryLanguage.parse(req.query.lang || undefined) }));
}));
/** "Notify customer": the summary as it stands now, on WhatsApp. */
adminRouter.post('/orders/:id/notify', requirePermission('orders'), asyncHandler(async (req, res) => {
  const { lang } = z.object({ lang: summaryLanguage }).parse(req.body || {});
  res.json(await notifyOrder(id(req.params.id), { by: req.admin.email, language: lang }));
}));
/** The customer agreed on the phone to an order the team wrote. */
adminRouter.post('/orders/:id/confirm', requirePermission('orders'), asyncHandler(async (req, res) => {
  const { note } = z.object({ note: z.string().trim().min(3).max(300) }).parse(req.body);
  res.json(await confirmByTeam(id(req.params.id), { by: req.admin.email, note }));
}));
adminRouter.get('/orders/:id', canSeeOrders, asyncHandler(async (req, res) => {
  const o = await getOrder(id(req.params.id));
  if (!o) throw new HttpError(404, 'Order not found');
  const transitions = (ADMIN_TRANSITIONS[o.status] || []).filter((st) => (st === 'cancelled' ? hasPermission(req.admin, 'orders') : hasPermission(req.admin, 'dispatch')));
  res.json({ ...o, warnings: o.payment ? proofWarnings(o.payment, o.proofs) : [], transitions });
}));
/** The payment screenshot, only for team members who handle payments or orders. */
adminRouter.get('/orders/:id/proofs/:proofId/image', requirePermission('approve_payments', 'orders'), asyncHandler(async (req, res) => {
  const proof = await getProofImage(id(req.params.proofId));
  if (!proof || Number(proof.order_id) !== id(req.params.id)) throw new HttpError(404, 'Screenshot not found');
  if (!proof.image) throw new HttpError(410, 'This screenshot was deleted after the retention period');
  res.setHeader('content-type', /^image\/(jpeg|png|webp)$/.test(proof.mime_type) ? proof.mime_type : 'application/octet-stream');
  res.setHeader('cache-control', 'private, no-store');
  res.setHeader('content-disposition', 'inline');
  res.setHeader('x-content-type-options', 'nosniff');
  res.send(proof.image);
}));
adminRouter.patch('/orders/:id', requirePermission('orders', 'dispatch'), asyncHandler(async (req, res) => {
  const body = z.object({
    notes: z.string().max(4000).nullish(), courier: z.string().max(100).nullish(), tracking_number: z.string().max(100).nullish(),
    delivery_charge: z.coerce.number().min(0).max(100000).nullish(), address: z.string().max(500).optional(),
    city: z.string().max(100).optional(), province: z.string().max(60).optional(), postal_code: z.string().max(10).nullish(),
    phone: z.string().max(30).optional(), whatsapp_number: z.string().max(30).optional(), customer_name: z.string().max(200).optional(),
  }).strict().parse(req.body);
  const detailKeys = Object.keys(body).filter((k) => !['courier', 'tracking_number', 'notes'].includes(k));
  if (detailKeys.length) assertPermission(req.admin, 'orders', 'change order details');
  res.json(await updateOrderDetails(id(req.params.id), body));
}));
/** Dispatch steps (dispatch permission) and cancellations (orders permission). */
adminRouter.post('/orders/:id/status', requirePermission('orders', 'dispatch'), asyncHandler(async (req, res) => {
  const body = z.object({
    status: z.enum(Object.keys(ORDER_STATUS_LABELS)),
    note: z.string().max(1000).optional(),
    courier: z.string().max(100).optional(),
    tracking_number: z.string().max(100).optional(),
    notify_customer: z.boolean().default(true),
  }).parse(req.body);
  if (body.status === 'cancelled') {
    assertPermission(req.admin, 'orders', 'cancel orders');
    // Money was sent for this order: cancelling it is a refund decision.
    const pay = await one(
      'select p.status, o.status as order_status from payments p join orders o on o.id = p.order_id where p.order_id = $1', [id(req.params.id)],
    );
    if (pay && ['submitted', 'verified'].includes(pay.status) && (ADMIN_TRANSITIONS[pay.order_status] || []).includes('cancelled')) {
      assertPermission(req.admin, 'approve_payments', 'cancel an order whose advance payment was sent (refund decision)');
      if (!body.note?.trim()) throw new HttpError(400, 'Write the reason and the refund plan to cancel an order that has a payment');
    }
  } else assertPermission(req.admin, 'dispatch', 'update dispatch status');
  if (['dispatched', 'in_transit'].includes(body.status) && !body.courier && !body.tracking_number) {
    const cur = await one('select courier, tracking_number from orders where id = $1', [id(req.params.id)]);
    if (cur && !cur.courier) throw new HttpError(400, 'Enter the courier (and tracking number) before marking the order dispatched');
  }
  const order = await changeOrderStatus(id(req.params.id), body.status, {
    by: req.admin.email, note: body.note, courier: body.courier, trackingNumber: body.tracking_number,
  });
  let notification = { ok: false, reason: 'not requested' };
  if (body.notify_customer && (DISPATCH_STATUSES.includes(order.status) || order.status === 'cancelled')) {
    notification = await notifyStatusChange(order);
  }
  res.json({ order, notification });
}));
/** Verify the advance payment after checking the Easypaisa account (transaction ID required). Sends the order summary. */
adminRouter.post('/orders/:id/payment/verify', requirePermission('approve_payments'), asyncHandler(async (req, res) => {
  const body = z.object({
    transaction_ref: z.string().trim().min(6).max(40),
    amount: z.coerce.number().min(0).max(1_000_000),
    note: z.string().trim().max(500).optional(),
  }).parse(req.body);
  const orderId = id(req.params.id);
  await verifyPayment({ orderId, adminId: req.admin.id, adminName: req.admin.email, transactionRef: body.transaction_ref, amount: body.amount, note: body.note });
  let summary;
  try {
    summary = await afterPaymentVerified(orderId);
  } catch (err) {
    await logger.error('order.summary_after_verify', err, { orderId });
    summary = { sent: false, reason: err.message };
  }
  res.json({ order: await getOrder(orderId), summary });
}));
adminRouter.post('/orders/:id/payment/reject', requirePermission('approve_payments'), asyncHandler(async (req, res) => {
  const body = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
  const orderId = id(req.params.id);
  await rejectPayment({ orderId, adminId: req.admin.id, adminName: req.admin.email, reason: body.reason });
  const notification = await afterPaymentRejected(orderId, body.reason).catch((err) => ({ ok: false, reason: err.message }));
  res.json({ order: await getOrder(orderId), notification });
}));
/** Refunds, and the manual payment status of orders from before the advance-payment workflow. */
adminRouter.post('/orders/:id/payment', requirePermission('approve_payments'), asyncHandler(async (req, res) => {
  const body = z.object({ payment_status: z.enum(['unpaid', 'awaiting_verification', 'paid', 'refunded']) }).parse(req.body);
  res.json(await setPaymentStatus(id(req.params.id), body.payment_status, { adminId: req.admin.id, by: req.admin.email }));
}));
/** Send the order summary again (e.g. after the team corrected the address). Only after payment verification. */
adminRouter.post('/orders/:id/summary', requirePermission('orders'), asyncHandler(async (req, res) => {
  const r = await sendOrderSummary(id(req.params.id), { by: req.admin.email });
  if (!r.sent && !r.queued) throw new HttpError(409, r.reason || 'The summary could not be sent');
  res.json({ ...r, order: await getOrder(id(req.params.id)) });
}));

// ---------------------------------------------------------------- wholesale & handover
adminRouter.get('/wholesale-leads', requirePermission('customers'), asyncHandler(async (req, res) => res.json(await listWholesaleLeads({ status: req.query.status, accounts: requestAccounts(req) }))));
adminRouter.patch('/wholesale-leads/:id', requirePermission('customers'), asyncHandler(async (req, res) => {
  const body = z.object({
    status: z.enum(['new', 'contacted', 'negotiating', 'won', 'lost']).optional(), notes: z.string().max(4000).nullish(),
    business_name: z.string().max(200).nullish(), contact_name: z.string().max(200).nullish(), city: z.string().max(100).nullish(),
    approx_quantity: z.coerce.number().int().positive().nullish(), categories: z.string().max(500).nullish(), contact_number: z.string().max(30).nullish(),
  }).parse(req.body);
  const lead = await updateWholesaleLead(id(req.params.id), body);
  if (!lead) throw new HttpError(404, 'Lead not found');
  res.json(lead);
}));
/** The team looked at the real account: the token or the remaining payment arrived, did not arrive, or was sent back. */
adminRouter.post('/wholesale-leads/:id/payment', requirePermission('approve_payments'), asyncHandler(async (req, res) => {
  const { stage, action, amount } = z.object({
    stage: z.enum(['token', 'balance']), action: z.enum(['received', 'rejected', 'refunded']),
    amount: z.coerce.number().positive('Enter the amount that arrived').max(1_000_000).optional(),
  }).parse(req.body);
  res.json(await decideWholesalePayment(id(req.params.id), stage, action, req.admin.email, amount));
}));
/** Booked with TCS: the customer gets the tracking ID and is asked for the remaining payment. */
adminRouter.post('/wholesale-leads/:id/tracking', requirePermission('approve_payments'), upload.single('receipt'), asyncHandler(async (req, res) => {
  const body = z.object({
    tracking_number: z.string().trim().regex(/^[A-Za-z0-9-]{5,40}$/, 'Enter the TCS tracking ID (letters and digits only)'),
    total: z.coerce.number({ error: 'Enter the total price. If you see no field for it, reload the page.' }).positive('Enter the total price').max(100_000_000),
  }).parse(req.body);
  if (req.file && !/^image\/(jpeg|png)$/.test(req.file.mimetype)) throw new HttpError(400, 'The receipt must be a JPEG or PNG photo');
  if (req.file && req.file.size > 5 * 1024 * 1024) throw new HttpError(400, 'The receipt photo is larger than 5 MB');
  const receipt = req.file ? { buffer: req.file.buffer, mimeType: req.file.mimetype } : null;
  res.json(await sendTracking(id(req.params.id), { trackingNumber: body.tracking_number, total: body.total, receipt }, req.admin.email));
}));
/** The video of the pairs the team selected for this buyer: uploaded and recorded first, then sent once WhatsApp can fetch it. */
adminRouter.post('/wholesale-leads/:id/videos/sign', requirePermission('customers'), asyncHandler(async (_req, res) => res.json(signVideo())));
adminRouter.post('/wholesale-leads/:id/videos', requirePermission('customers'), asyncHandler(async (req, res) => {
  const leadId = id(req.params.id);
  if (!(await one('select 1 from wholesale_leads where id = $1', [leadId]))) throw new HttpError(404, 'Lead not found');
  res.status(201).json(await addWholesaleVideo(uploadedVideo(req.body), leadId));
}));
adminRouter.post('/wholesale-leads/:id/videos/:videoId/send', requirePermission('customers'), asyncHandler(async (req, res) => {
  res.json(await sendSelectedVideo(id(req.params.id), id(req.params.videoId)));
}));
// Videos of the wholesale lot. The AI sends the newest ones to wholesale buyers.
adminRouter.get('/wholesale-videos', requirePermission('customers'), asyncHandler(async (_req, res) => res.json(await listWholesaleVideos())));
adminRouter.post('/wholesale-videos/sign', requirePermission('inventory'), asyncHandler(async (_req, res) => res.json(signVideo())));
adminRouter.post('/wholesale-videos', requirePermission('inventory'), asyncHandler(async (req, res) => {
  res.status(201).json(await addWholesaleVideo(uploadedVideo(req.body)));
}));
adminRouter.delete('/wholesale-videos/:id', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const v = await removeWholesaleVideo(id(req.params.id));
  if (!v) throw new HttpError(404, 'Video not found');
  if (v.public_id) await deleteMedia(v.public_id, 'video').catch((e) => logger.error('cloudinary.delete', e));
  res.json({ ok: true });
}));
adminRouter.get('/handovers', requirePermission('customers'), asyncHandler(async (req, res) => res.json(await listHandovers(req.query.status === 'all' ? null : req.query.status || 'active', { accounts: requestAccounts(req) }))));

// ---------------------------------------------------------------- settings & integrations
adminRouter.get('/settings', asyncHandler(async (_req, res) => {
  res.json({ settings: await getSettings({ fresh: true }), defaults: DEFAULT_SETTINGS, envModel: config.gemini.model, version: await currentVersion() });
}));
adminRouter.patch('/settings', asyncHandler(async (req, res) => {
  const { confirm_password: password, expected_version: expectedVersion, ...patch } = req.body || {};
  const { clean, errors } = validateSettingsPatch(patch);
  if (errors.length) throw new HttpError(400, errors.join('; '));
  for (const key of Object.keys(clean)) {
    const perm = settingPermission(key);
    if (!hasPermission(req.admin, perm)) throw new HttpError(403, `You do not have permission to change ${key.replace(/_/g, ' ')} (${perm.replace(/_/g, ' ')}). Ask the owner.`);
  }
  const current = await getSettings({ fresh: true });
  const paymentChanged = Object.keys(clean).filter((k) => PAYMENT_KEYS.includes(k) && JSON.stringify(clean[k]) !== JSON.stringify(current[k]));
  // Changing where customers send money needs the password again, so an open session alone cannot redirect payments.
  if (paymentChanged.length) {
    if (!password) throw new HttpError(428, 'Enter your password to change payment details');
    const me = await one('select password_hash from admin_users where id = $1', [req.admin.id]);
    if (!(await bcrypt.compare(String(password), me.password_hash))) throw new HttpError(403, 'Password is wrong; payment details were not changed');
  }
  const settings = await updateSettings(clean, req.admin.id, { expectedVersion: Number.isInteger(expectedVersion) ? expectedVersion : undefined });
  if (paymentChanged.length) {
    await notifyAdmin({
      type: 'payment_settings_changed',
      title: 'Payment details changed',
      body: `${req.admin.email} changed ${paymentChanged.map((k) => k.replace(/_/g, ' ')).join(', ')}. New orders use the new details.`,
    });
  }
  res.json({ settings, version: await currentVersion() });
}));
/** Versions of the shared configuration (AI, automation, voice). Bringing one back changes all accounts at once. */
adminRouter.get('/settings/versions', requirePermission('ai_settings'), asyncHandler(async (req, res) => res.json(await listVersions({ limit: req.query.limit }))));
adminRouter.get('/settings/versions/:id', requirePermission('ai_settings'), asyncHandler(async (req, res) => res.json(await compareVersion(id(req.params.id)))));
adminRouter.post('/settings/versions/:id/restore', requirePermission('ai_settings'), asyncHandler(async (req, res) => {
  const versionId = id(req.params.id);
  const diff = await compareVersion(versionId);
  if (!diff.length) throw new HttpError(409, 'The settings are already the same as in this version');
  for (const { key } of diff) {
    const perm = settingPermission(key);
    if (!hasPermission(req.admin, perm)) throw new HttpError(403, `This version also changes ${key.replace(/_/g, ' ')}, which needs the permission ${perm.replace(/_/g, ' ')}. Ask the owner.`);
  }
  const settings = await updateSettings(Object.fromEntries(diff.map((d) => [d.key, d.then])), req.admin.id, { note: `Restored version ${versionId}` });
  await audit(req.admin, 'settings_restored', { target: `version ${versionId}`, detail: { keys: diff.map((d) => d.key) } });
  res.json({ settings, version: await currentVersion(), restored: diff.map((d) => d.key) });
}));
/** The exact message customers get after I AGREE, rendered from unsaved form values. Nothing is saved or sent. */
adminRouter.post('/settings/payment-preview', requirePermission('payment_settings', 'ai_settings'), asyncHandler(async (req, res) => {
  const b = z.object({
    method: z.string().max(40).default(''), bank: z.string().max(60).default(''), title: z.string().max(80).default(''),
    number: z.string().max(34).default(''), amount: z.coerce.number().min(0).max(10000).default(0),
    instructions: z.string().max(1000).default(''), language: z.enum(['en', 'roman_urdu', 'ur']).default('en'),
  }).parse(req.body);
  const sample = { order_number: 'ORD-1001', advance_amount: b.amount, cod_amount: 5500 };
  const account = { method: b.method.trim() || '—', bank: b.bank.trim(), title: b.title.trim() || '—', number: b.number.trim() || '—', instructions: b.instructions.trim() };
  res.json({ text: paymentDetailsText(sample, account, b.language), sample_cod: sample.cod_amount });
}));
adminRouter.get('/settings/audit', requirePermission('payment_settings', 'ai_settings', 'voice_settings'), asyncHandler(async (req, res) => {
  const keys = req.query.group === 'payment' ? PAYMENT_KEYS : undefined;
  if (keys) assertPermission(req.admin, 'payment_settings', 'see payment setting changes');
  res.json(await listSettingsAudit({ keys, limit: req.query.limit }));
}));

// ---------------------------------------------------------------- voice agent
adminRouter.get('/voice', asyncHandler(async (_req, res) => {
  const settings = await getSettings({ fresh: true });
  res.json({
    tests: await languageTests(),
    languages: VOICE_LANGUAGES.map((code) => ({ code, ...LANGUAGES[code], sample: TEST_SAMPLES[code] || null })),
    voices: VOICE_NAMES,
    tts_models: ttsModels(settings),
    speech_models: speechModels(settings),
    ready_languages: READY_LANGUAGES,
    stt_model: settings.voice_stt_model || config.voice.sttModel || settings.ai_model || config.gemini.model,
    gemini_configured: Boolean(config.gemini.apiKey),
    uplift: { configured: isUpliftConfigured(), voices: UPLIFT_VOICES },
    whatsapp_configured: (await listAccounts()).some(isActive),
    encoder: opusStatus(),
  });
}));
/** Real provider round trip for one language with the saved voice settings: speak → voice note → transcribe → compare. */
adminRouter.post('/voice/test', requirePermission('voice_settings'), asyncHandler(async (req, res) => {
  const body = z.object({ language: z.enum(VOICE_LANGUAGES), text: z.string().trim().max(300).optional() }).parse(req.body);
  const settings = await getSettings({ fresh: true });
  res.json(await testLanguage({ language: body.language, settings, sampleText: body.text, adminId: req.admin.id }));
}));

// ---------------------------------------------------------------- team (owner only)
const teamMember = (r) => ({
  id: r.id, email: r.email, name: r.name, role: r.role, active: r.active, permissions: effectivePermissions(r),
  account_ids: r.role === 'owner' ? null : r.account_ids, last_login_at: r.last_login_at, created_at: r.created_at,
});
adminRouter.get('/team', requireOwner, asyncHandler(async (_req, res) => {
  const rows = await many('select * from admin_users order by (role = \'owner\') desc, created_at');
  res.json({ members: rows.map(teamMember), permissions: PERMISSIONS, roles: ROLES, role_defaults: ROLE_DEFAULTS });
}));
// Not sent or null = all WhatsApp accounts.
const accountList = z.array(z.number().int().min(1).max(5)).min(1, 'Choose at least one WhatsApp account').max(5).nullable();
const ROLE_ENUM = z.enum(['admin', 'agent', 'support', 'inventory', 'marketing']);
const permList = z.array(z.enum(PERMISSION_KEYS)).max(PERMISSION_KEYS.length);
adminRouter.post('/team', requireOwner, asyncHandler(async (req, res) => {
  const body = z.object({
    email: z.string().trim().toLowerCase().email().max(200),
    name: z.string().trim().min(2).max(100),
    role: ROLE_ENUM,
    permissions: permList.min(1, 'Choose at least one permission'),
    account_ids: accountList.default(null),
    password: z.string().min(10, 'Password must be at least 10 characters').max(200),
  }).parse(req.body);
  const exists = await one('select 1 from admin_users where email = $1', [body.email]);
  if (exists) throw new HttpError(409, 'A team member with this email already exists');
  const row = await one(
    `insert into admin_users (email, password_hash, name, role, permissions, created_by, account_ids) values ($1,$2,$3,$4,$5,$6,$7) returning *`,
    [body.email, await bcrypt.hash(body.password, 12), body.name, body.role, [...new Set(body.permissions)], req.admin.id, body.account_ids && [...new Set(body.account_ids)].sort()],
  );
  await audit(req.admin, 'team_member_added', { target: row.email, detail: { role: row.role, permissions: row.permissions, account_ids: row.account_ids } });
  res.status(201).json(teamMember(row));
}));
adminRouter.patch('/team/:id', requireOwner, asyncHandler(async (req, res) => {
  const memberId = id(req.params.id);
  const body = z.object({
    name: z.string().trim().min(2).max(100).optional(),
    role: ROLE_ENUM.optional(),
    account_ids: accountList.optional(),
    permissions: permList.min(1, 'Choose at least one permission').optional(),
    active: z.boolean().optional(),
    password: z.string().min(10, 'Password must be at least 10 characters').max(200).optional(),
  }).strict().parse(req.body);
  const member = await one('select * from admin_users where id = $1', [memberId]);
  if (!member) throw new HttpError(404, 'Team member not found');
  if (member.role === 'owner') throw new HttpError(400, 'The owner account cannot be changed here (use Change password)');
  const set = {};
  for (const k of ['name', 'role', 'active']) if (body[k] !== undefined) set[k] = body[k];
  if (body.permissions) set.permissions = [...new Set(body.permissions)];
  if (body.account_ids !== undefined) set.account_ids = body.account_ids && [...new Set(body.account_ids)].sort();
  if (body.password) set.password_hash = await bcrypt.hash(body.password, 12);
  const cols = Object.keys(set);
  if (!cols.length) throw new HttpError(400, 'Nothing to change');
  const row = await one(`update admin_users set ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1 returning *`, [memberId, ...cols.map((k) => set[k])]);
  await audit(req.admin, 'team_member_changed', { target: row.email, detail: { changed: cols.map((c) => (c === 'password_hash' ? 'password' : c)), role: row.role, account_ids: row.account_ids, active: row.active } });
  res.json(teamMember(row));
}));
/** The whole database as one encrypted file. Without JWT_SECRET from the server settings nobody can open it. */
adminRouter.get('/backup/status', requireOwner, asyncHandler(async (_req, res) => {
  res.json(await one(`select created_at, target as name, detail->'bytes' as bytes from audit_log where action = 'backup_stored' order by id desc limit 1`) || {});
}));
adminRouter.post('/backup', requireOwner, asyncHandler(async (req, res) => {
  const b = await createBackup();
  await audit(req.admin, 'backup_downloaded', { target: b.name });
  res.type('application/octet-stream').set('content-disposition', `attachment; filename="${b.name}"`).send(b.file);
}));
adminRouter.get('/audit', requireOwner, asyncHandler(async (req, res) => res.json(await listAudit({ limit: req.query.limit }))));

adminRouter.get('/integrations', requirePermission('ai_settings'), asyncHandler(async (_req, res) => {
  res.json({
    status: integrationStatus(),
    webhookUrl: `${config.appBaseUrl}/webhook/whatsapp`,
    cronUrl: `${config.appBaseUrl}/api/cron/run`,
    whatsapp: {
      verifyTokenSet: Boolean(config.whatsapp.verifyToken),
      appSecretSet: Boolean(config.whatsapp.appSecret),
      apiVersion: config.whatsapp.apiVersion,
    },
    gemini: { model: config.gemini.model, keySet: Boolean(config.gemini.apiKey) },
    cloudinary: { cloudName: config.cloudinary.cloudName || null, folder: config.cloudinary.folder },
    supabase: { url: config.supabase.url || null },
  });
}));

// ---------------------------------------------------------------- notifications & logs
adminRouter.get('/notifications', asyncHandler(async (req, res) => {
  const items = await listNotifications({ unreadOnly: req.query.unread === 'true', accounts: req.admin.account_ids });
  res.json({ items, unread: await countUnread({ accounts: req.admin.account_ids }) });
}));
adminRouter.post('/notifications/read', asyncHandler(async (req, res) => {
  const ids = z.object({ ids: z.array(z.number().int()).optional() }).parse(req.body || {}).ids;
  await markNotificationsRead(ids, { accounts: req.admin.account_ids });
  res.json({ ok: true });
}));
adminRouter.get('/logs/errors', requirePermission('ai_settings'), asyncHandler(async (_req, res) => {
  res.json(await many('select * from error_logs order by created_at desc limit 200'));
}));
