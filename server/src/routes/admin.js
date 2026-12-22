import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { config, integrationStatus } from '../config.js';
import { many, one, query } from '../db/pool.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { ORDER_STATUS_LABELS } from '../lib/format.js';
import { logger } from '../lib/logger.js';
import { requireAuth } from '../middleware/auth.js';
import { summarizeConversation } from '../agent/agent.js';
import { keepAlive } from '../lib/runtime.js';
import { scheduleAgent, whenIdle } from '../webhook/processor.js';
import { getAnalytics, getOverview } from '../services/analytics.js';
import {
  deleteImage, deleteMedia, isCloudinaryConfigured, signVideoUpload, uploadImage, videoFolder,
} from '../services/cloudinary.js';
import { cloudinaryVideoUrls, VIDEO_FORMATS, VIDEO_TRANSFORMATION } from '../lib/media.js';
import { productPatchSchema, productSchema } from '../services/productSchema.js';
import { getCustomer, listCustomers, updateCustomer, within24hWindow } from '../services/customers.js';
import { activateHandover, listHandovers, resolveHandover } from '../services/handover.js';
import { sendBusinessInitiated, sendToCustomer } from '../services/messaging.js';
import { listNotifications, markNotificationsRead } from '../services/notifications.js';
import {
  changeOrderStatus, getOrder, listOrders, orderStatusUpdateText, setPaymentStatus, updateOrderDetails,
} from '../services/orders.js';
import {
  addProductImage, addProductVideo, createProduct, deleteProduct, getProduct, productFiltersFromQuery, removeProductImage,
  searchProducts, setPrimaryImage, updateProduct,
} from '../services/products.js';
import { DEFAULT_SETTINGS, getSettings, updateSettings, validateSettingsPatch } from '../services/settings.js';
import { listWholesaleLeads, updateWholesaleLead } from '../services/wholesale.js';
import { whatsapp } from '../services/whatsapp.js';

export const adminRouter = express.Router();
adminRouter.use(requireAuth);

const id = (v) => {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n) || n <= 0) throw new HttpError(400, 'Invalid id');
  return n;
};

// ---------------------------------------------------------------- overview
adminRouter.get('/overview', asyncHandler(async (_req, res) => res.json(await getOverview())));
adminRouter.get('/analytics', asyncHandler(async (req, res) => res.json(await getAnalytics(req.query.days))));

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
adminRouter.post('/products', asyncHandler(async (req, res) => {
  res.status(201).json(await createProduct(productSchema.parse(req.body)));
}));
adminRouter.patch('/products/:id', asyncHandler(async (req, res) => {
  res.json(await updateProduct(id(req.params.id), productPatchSchema.parse(req.body)));
}));
adminRouter.delete('/products/:id', asyncHandler(async (req, res) => {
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
adminRouter.post('/products/:id/images', upload.array('files', 10), asyncHandler(async (req, res) => {
  const productId = id(req.params.id);
  const added = [];
  if (req.files?.length) {
    if (!isCloudinaryConfigured()) throw new HttpError(400, 'Cloudinary is not configured. Add an image URL instead, or set CLOUDINARY_* variables.');
    for (const f of req.files) {
      const up = await uploadImage(f.buffer, f.mimetype, f.originalname);
      added.push(await addProductImage(productId, up.url, up.publicId));
    }
  } else if (req.body?.url) {
    const url = z.string().url().startsWith('https://').parse(req.body.url);
    added.push(await addProductImage(productId, url, null));
  } else {
    throw new HttpError(400, 'Send image files (JPEG/PNG/WebP/HEIC up to 8 MB) or an https image URL');
  }
  res.status(201).json({ added, product: await getProduct(productId) });
}));
adminRouter.delete('/products/:id/images/:imageId', asyncHandler(async (req, res) => {
  const img = await removeProductImage(id(req.params.id), id(req.params.imageId));
  if (!img) throw new HttpError(404, 'Image not found');
  if (img.public_id) await deleteImage(img.public_id).catch((e) => logger.error('cloudinary.delete', e));
  res.json({ ok: true });
}));

adminRouter.post('/products/:id/images/:imageId/primary', asyncHandler(async (req, res) => {
  const productId = id(req.params.id);
  await setPrimaryImage(productId, id(req.params.imageId));
  res.json(await getProduct(productId));
}));

// Videos go straight from the browser to Cloudinary with a short-lived signature, then get recorded here.
adminRouter.post('/products/:id/videos/sign', asyncHandler(async (req, res) => {
  if (!isCloudinaryConfigured()) {
    throw new HttpError(400, 'Video upload needs Cloudinary. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in Netlify.');
  }
  const p = await getProduct(id(req.params.id));
  if (!p) throw new HttpError(404, 'Product not found');
  res.json(signVideoUpload({ eager: `${VIDEO_TRANSFORMATION}/mp4` }));
}));
adminRouter.post('/products/:id/videos', asyncHandler(async (req, res) => {
  const productId = id(req.params.id);
  const body = z.object({
    public_id: z.string().max(300).regex(/^[A-Za-z0-9_\-/.]+$/),
    format: z.string().toLowerCase().refine((f) => VIDEO_FORMATS.includes(f), 'Unsupported video format'),
    duration: z.coerce.number().min(0).max(36000).nullish(),
    bytes: z.coerce.number().int().min(0).max(2_000_000_000).nullish(),
  }).parse(req.body);
  // Only accept assets from our own signed folder; URLs are built here, not taken from the browser.
  if (!body.public_id.startsWith(`${videoFolder()}/`) || body.public_id.includes('..')) {
    throw new HttpError(400, 'This video was not uploaded through REVIVE PK');
  }
  const urls = cloudinaryVideoUrls(config.cloudinary.cloudName, body.public_id, body.format);
  const video = await addProductVideo(productId, {
    ...urls, public_id: body.public_id, duration_sec: body.duration ?? null, bytes: body.bytes ?? null,
  });
  res.status(201).json({ video, product: await getProduct(productId) });
}));
adminRouter.post('/products/:id/videos/url', asyncHandler(async (req, res) => {
  const productId = id(req.params.id);
  const url = z.string().url().startsWith('https://', 'Video link must start with https://').max(1000).parse(req.body?.url);
  const video = await addProductVideo(productId, { url, original_url: url });
  res.status(201).json({ video, product: await getProduct(productId) });
}));
adminRouter.delete('/products/:id/videos/:videoId', asyncHandler(async (req, res) => {
  const productId = id(req.params.id);
  const v = await one('delete from product_videos where id = $1 and product_id = $2 returning *', [id(req.params.videoId), productId]);
  if (!v) throw new HttpError(404, 'Video not found');
  if (v.public_id) await deleteMedia(v.public_id, 'video').catch((e) => logger.error('cloudinary.delete', e));
  res.json({ ok: true, product: await getProduct(productId) });
}));

// ---------------------------------------------------------------- customers
adminRouter.get('/customers', asyncHandler(async (req, res) => {
  res.json(await listCustomers({ q: req.query.q, type: req.query.type, tag: req.query.tag, limit: req.query.limit, offset: req.query.offset }));
}));
adminRouter.get('/customers/:id', asyncHandler(async (req, res) => {
  const customer = await getCustomer(id(req.params.id));
  if (!customer) throw new HttpError(404, 'Customer not found');
  const [conversation, orders, leads] = await Promise.all([
    one('select * from conversations where customer_id = $1', [customer.id]),
    many('select * from orders where customer_id = $1 order by created_at desc limit 50', [customer.id]),
    many('select * from wholesale_leads where customer_id = $1 order by created_at desc', [customer.id]),
  ]);
  res.json({ customer, conversation, orders, leads, within24h: within24hWindow(customer) });
}));
adminRouter.patch('/customers/:id', asyncHandler(async (req, res) => {
  const body = z.object({
    name: z.string().max(200).nullish(), phone: z.string().max(30).nullish(), city: z.string().max(100).nullish(),
    address: z.string().max(500).nullish(), customer_type: z.enum(['unknown', 'retail', 'wholesale', 'general']).optional(),
    language: z.string().max(30).nullish(), tags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(30).optional(),
    notes: z.string().max(4000).nullish(), opted_out: z.boolean().optional(),
  }).parse(req.body);
  const c = await updateCustomer(id(req.params.id), body);
  if (!c) throw new HttpError(404, 'Customer not found');
  res.json(c);
}));

// ---------------------------------------------------------------- conversations
adminRouter.get('/conversations', asyncHandler(async (req, res) => {
  const where = [];
  const params = [];
  const p = (v) => { params.push(v); return `$${params.length}`; };
  if (req.query.mode) where.push(`conv.mode = ${p(req.query.mode)}`);
  if (req.query.attention === 'true') where.push('conv.needs_attention');
  if (req.query.intent) where.push(`conv.intent = ${p(req.query.intent)}`);
  if (req.query.q) where.push(`lower(coalesce(c.name,'') || ' ' || coalesce(c.profile_name,'') || ' ' || c.wa_id) like ${p(`%${String(req.query.q).toLowerCase()}%`)}`);
  const rows = await many(
    `select conv.*, c.wa_id, c.name, c.profile_name, c.customer_type, c.tags, c.last_inbound_at as customer_last_inbound,
            (select json_build_object('body', m.body, 'direction', m.direction, 'sender', m.sender, 'type', m.type, 'created_at', m.created_at)
               from messages m where m.conversation_id = conv.id order by m.created_at desc, m.id desc limit 1) as last_message
       from conversations conv join customers c on c.id = conv.customer_id
       ${where.length ? `where ${where.join(' and ')}` : ''}
      order by conv.needs_attention desc, conv.last_message_at desc nulls last limit ${Math.min(Number(req.query.limit) || 100, 300)}`,
    params,
  );
  res.json(rows);
}));
adminRouter.get('/conversations/:id', asyncHandler(async (req, res) => {
  const convId = id(req.params.id);
  const conversation = await one('select * from conversations where id = $1', [convId]);
  if (!conversation) throw new HttpError(404, 'Conversation not found');
  const customer = await getCustomer(conversation.customer_id);
  const before = req.query.before ? id(req.query.before) : null;
  const messages = (await many(
    `select * from messages where conversation_id = $1 ${before ? 'and id < $2' : ''} order by id desc limit 100`,
    before ? [convId, before] : [convId],
  )).reverse();
  const handover = await one(`select * from human_handover where conversation_id = $1 and status = 'active'`, [convId]);
  const orders = await many('select id, order_number, status, payment_status, total, created_at from orders where conversation_id = $1 order by created_at desc limit 10', [convId]);
  res.json({ conversation, customer, messages, handover, orders, within24h: within24hWindow(customer) });
}));
adminRouter.post('/conversations/:id/read', asyncHandler(async (req, res) => {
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

adminRouter.post('/conversations/:id/messages', asyncHandler(async (req, res) => {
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
adminRouter.post('/conversations/:id/takeover', asyncHandler(async (req, res) => {
  const { conversation, customer } = await loadConv(id(req.params.id));
  await activateHandover({ conversation, customer, reason: `Taken over by ${req.admin.email}`, category: 'admin', triggeredBy: 'admin' });
  await query('update conversations set needs_attention = false where id = $1', [conversation.id]);
  res.json({ ok: true, mode: 'human' });
}));
adminRouter.post('/conversations/:id/resume', asyncHandler(async (req, res) => {
  const convId = id(req.params.id);
  const conv = await resolveHandover(convId, req.admin.id);
  if (!conv) throw new HttpError(404, 'Conversation not found');
  // If the customer is waiting on an unanswered message, let the AI pick it up.
  if (req.body?.reply_now) {
    scheduleAgent(convId);
    keepAlive(whenIdle());
  }
  res.json({ ok: true, mode: 'ai' });
}));
adminRouter.post('/conversations/:id/summarize', asyncHandler(async (req, res) => {
  try {
    res.json({ summary: await summarizeConversation(id(req.params.id)) });
  } catch (err) {
    throw new HttpError(502, `Could not summarise: ${err.message}`);
  }
}));

// ---------------------------------------------------------------- orders
adminRouter.get('/orders', asyncHandler(async (req, res) => {
  res.json(await listOrders({ status: req.query.status, q: req.query.q, customerId: req.query.customer_id, limit: req.query.limit, offset: req.query.offset }));
}));
adminRouter.get('/orders/:id', asyncHandler(async (req, res) => {
  const o = await getOrder(id(req.params.id));
  if (!o) throw new HttpError(404, 'Order not found');
  res.json(o);
}));
adminRouter.patch('/orders/:id', asyncHandler(async (req, res) => {
  const body = z.object({
    notes: z.string().max(4000).nullish(), courier: z.string().max(100).nullish(), tracking_number: z.string().max(100).nullish(),
    delivery_charge: z.coerce.number().min(0).max(100000).nullish(), address: z.string().min(5).max(500).optional(),
    city: z.string().min(2).max(100).optional(), phone: z.string().min(7).max(30).optional(), customer_name: z.string().min(2).max(200).optional(),
  }).parse(req.body);
  res.json(await updateOrderDetails(id(req.params.id), body));
}));
adminRouter.post('/orders/:id/status', asyncHandler(async (req, res) => {
  const body = z.object({
    status: z.enum(Object.keys(ORDER_STATUS_LABELS)),
    note: z.string().max(1000).optional(),
    courier: z.string().max(100).optional(),
    tracking_number: z.string().max(100).optional(),
    notify_customer: z.boolean().default(true),
  }).parse(req.body);
  const order = await changeOrderStatus(id(req.params.id), body.status, {
    by: req.admin.email, note: body.note, courier: body.courier, trackingNumber: body.tracking_number,
  });
  let notification = { ok: false, reason: 'not requested' };
  const settings = await getSettings();
  const text = orderStatusUpdateText(order);
  if (body.notify_customer && settings.order_update_notifications && text) {
    const { conversation, customer } = await loadConvByCustomer(order.customer_id);
    if (customer.opted_out && !['dispatched', 'delivered', 'cancelled'].includes(order.status)) {
      notification = { ok: false, reason: 'customer opted out' };
    } else {
      notification = await sendBusinessInitiated({
        conversation, customer, sender: 'system', text,
        templateName: settings.order_update_template_name, templateLanguage: settings.order_update_template_language,
        templateParams: [order.customer_name, order.order_number, ORDER_STATUS_LABELS[order.status]],
        metadata: { order_number: order.order_number, order_status: order.status },
      });
    }
  }
  res.json({ order, notification });
}));
adminRouter.post('/orders/:id/payment', asyncHandler(async (req, res) => {
  const body = z.object({ payment_status: z.enum(['unpaid', 'awaiting_verification', 'paid', 'refunded']) }).parse(req.body);
  res.json(await setPaymentStatus(id(req.params.id), body.payment_status, { adminId: req.admin.id, by: req.admin.email }));
}));

async function loadConvByCustomer(customerId) {
  const customer = await getCustomer(customerId);
  const conversation = await one('select * from conversations where customer_id = $1', [customerId]);
  return { customer, conversation };
}

// ---------------------------------------------------------------- wholesale & handover
adminRouter.get('/wholesale-leads', asyncHandler(async (req, res) => res.json(await listWholesaleLeads({ status: req.query.status }))));
adminRouter.patch('/wholesale-leads/:id', asyncHandler(async (req, res) => {
  const body = z.object({
    status: z.enum(['new', 'contacted', 'negotiating', 'won', 'lost']).optional(), notes: z.string().max(4000).nullish(),
    business_name: z.string().max(200).nullish(), contact_name: z.string().max(200).nullish(), city: z.string().max(100).nullish(),
    approx_quantity: z.coerce.number().int().positive().nullish(), categories: z.string().max(500).nullish(), contact_number: z.string().max(30).nullish(),
  }).parse(req.body);
  const lead = await updateWholesaleLead(id(req.params.id), body);
  if (!lead) throw new HttpError(404, 'Lead not found');
  res.json(lead);
}));
adminRouter.get('/handovers', asyncHandler(async (req, res) => res.json(await listHandovers(req.query.status === 'all' ? null : req.query.status || 'active'))));

// ---------------------------------------------------------------- settings & integrations
adminRouter.get('/settings', asyncHandler(async (_req, res) => {
  res.json({ settings: await getSettings({ fresh: true }), defaults: DEFAULT_SETTINGS, envModel: config.gemini.model });
}));
adminRouter.patch('/settings', asyncHandler(async (req, res) => {
  const { clean, errors } = validateSettingsPatch(req.body);
  if (errors.length) throw new HttpError(400, errors.join('; '));
  res.json({ settings: await updateSettings(clean, req.admin.id) });
}));

const mask = (s) => (s ? `${s.slice(0, 4)}…${s.slice(-4)}` : null);
adminRouter.get('/integrations', asyncHandler(async (_req, res) => {
  res.json({
    status: integrationStatus(),
    webhookUrl: `${config.appBaseUrl}/webhook/whatsapp`,
    cronUrl: `${config.appBaseUrl}/api/cron/run`,
    whatsapp: {
      phoneNumberId: config.whatsapp.phoneNumberId || null,
      businessAccountId: config.whatsapp.businessAccountId || null,
      accessToken: mask(config.whatsapp.accessToken),
      verifyTokenSet: Boolean(config.whatsapp.verifyToken),
      appSecretSet: Boolean(config.whatsapp.appSecret),
      apiVersion: config.whatsapp.apiVersion,
    },
    gemini: { model: config.gemini.model, keySet: Boolean(config.gemini.apiKey) },
    cloudinary: { cloudName: config.cloudinary.cloudName || null, folder: config.cloudinary.folder },
    supabase: { url: config.supabase.url || null },
  });
}));
adminRouter.post('/integrations/whatsapp/test', asyncHandler(async (_req, res) => {
  try {
    res.json({ ok: true, phone: await whatsapp.phoneNumberInfo() });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
}));
adminRouter.get('/integrations/whatsapp/templates', asyncHandler(async (_req, res) => {
  try {
    res.json({ ok: true, templates: await whatsapp.listTemplates() });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message, templates: [] });
  }
}));

// ---------------------------------------------------------------- notifications & logs
adminRouter.get('/notifications', asyncHandler(async (req, res) => {
  const items = await listNotifications({ unreadOnly: req.query.unread === 'true' });
  const unread = await one('select count(*) as n from admin_notifications where read_at is null');
  res.json({ items, unread: unread.n });
}));
adminRouter.post('/notifications/read', asyncHandler(async (req, res) => {
  const ids = z.object({ ids: z.array(z.number().int()).optional() }).parse(req.body || {}).ids;
  await markNotificationsRead(ids);
  res.json({ ok: true });
}));
adminRouter.get('/logs/errors', asyncHandler(async (_req, res) => {
  res.json(await many('select * from error_logs order by created_at desc limit 200'));
}));
