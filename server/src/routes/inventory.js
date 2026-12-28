import express from 'express';
import { z } from 'zod';
import { many } from '../db/pool.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { requireAuth } from '../middleware/auth.js';
import { assertPermission, requirePermission } from '../middleware/permissions.js';
import { deleteMedia } from '../services/cloudinary.js';
import {
  CSV_COLUMNS, exportCsv, importRows, mapHeaders, templateCsv, validateImport,
} from '../services/productImport.js';
import {
  bulkDeleteProducts, bulkUpdateProducts, channelFlags, inventoryStats, productFiltersFromQuery, searchProducts,
} from '../services/products.js';

/** Bulk inventory: CSV import/export, multi-select edits and deletes, tab counts, media library. */
export const inventoryRouter = express.Router();
inventoryRouter.use(requireAuth);

inventoryRouter.get('/stats', asyncHandler(async (_req, res) => res.json(await inventoryStats())));

// ---------------------------------------------------------------- CSV
const salesCategory = z.enum(['retail', 'wholesale', 'both']).default('both');
const importBody = z.object({
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))).min(1).max(1000),
  headers: z.array(z.string()).max(100).optional(),
  mapping: z.record(z.string(), z.enum(CSV_COLUMNS)).optional(),
  mode: z.enum(['skip', 'update']).default('skip'),
  default_sales_category: salesCategory,
});

inventoryRouter.get('/template.csv', (req, res) => {
  const category = ['retail', 'wholesale', 'both'].includes(req.query.category) ? req.query.category : 'both';
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="revive-inventory-template-${category}.csv"`);
  res.send(templateCsv(category));
});

inventoryRouter.post('/import/headers', asyncHandler(async (req, res) => {
  const { headers } = z.object({ headers: z.array(z.string()).max(100) }).parse(req.body);
  res.json({ ...mapHeaders(headers), columns: CSV_COLUMNS });
}));

inventoryRouter.post('/import/validate', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const body = importBody.parse(req.body);
  const results = await validateImport(body.rows, {
    mapping: body.mapping, mode: body.mode, defaultSalesCategory: body.default_sales_category,
  });
  res.json({ results });
}));

// Imported rows carry prices, so importing needs both inventory and pricing permission.
inventoryRouter.post('/import', requirePermission('inventory'), asyncHandler(async (req, res) => {
  assertPermission(req.admin, 'pricing', 'import products with prices');
  const body = importBody.extend({ rows: importBody.shape.rows.max(250) }).parse(req.body);
  const out = await importRows(body.rows, {
    actor: req.admin.email, mapping: body.mapping, mode: body.mode, defaultSalesCategory: body.default_sales_category,
  });
  logger.info('inventory.import', { admin: req.admin.id, ...out.summary });
  res.json(out);
}));

inventoryRouter.get('/export.csv', asyncHandler(async (req, res) => {
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="revive-inventory-${stamp}.csv"`);
  for await (const chunk of exportCsv(productFiltersFromQuery(req.query))) res.write(chunk);
  res.end();
}));

// ---------------------------------------------------------------- bulk actions
inventoryRouter.get('/ids', asyncHandler(async (req, res) => {
  const ids = [];
  for (let offset = 0; offset < 5000; offset += 100) {
    const { items } = await searchProducts({ ...productFiltersFromQuery(req.query), limit: 100, offset });
    ids.push(...items.map((p) => Number(p.id)));
    if (items.length < 100) break;
  }
  res.json({ ids });
}));

const bulkBody = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update'),
    ids: z.array(z.coerce.number().int().positive()).min(1).max(5000),
    patch: z.object({
      category: z.string().trim().max(100).nullish(),
      shoe_type: z.string().trim().max(100).nullish(),
      color: z.string().trim().max(100).nullish(),
      condition_grade: z.string().trim().min(1).max(60).optional(),
      price: z.coerce.number().min(0).max(10_000_000).nullish(),
      wholesale_price: z.coerce.number().min(0).max(10_000_000).nullish(),
      wholesale_min_qty: z.coerce.number().int().positive().nullish(),
      quantity: z.coerce.number().int().min(0).max(1_000_000).optional(),
      low_stock_threshold: z.coerce.number().int().min(0).max(1000).optional(),
      active: z.boolean().optional(),
      sales_category: z.enum(['retail', 'wholesale', 'both']).optional(),
    }).strict(),
  }),
  z.object({
    action: z.literal('delete'),
    ids: z.array(z.coerce.number().int().positive()).min(1).max(5000),
    // Typed by the owner in the confirmation dialog; protects against accidental mass deletes.
    confirm: z.literal('DELETE', { message: 'Type DELETE to confirm' }),
  }),
]);

inventoryRouter.post('/bulk', requirePermission('inventory'), asyncHandler(async (req, res) => {
  const body = bulkBody.parse(req.body);
  if (body.action === 'update') {
    if (['price', 'wholesale_price', 'wholesale_min_qty'].some((k) => body.patch[k] !== undefined)) {
      assertPermission(req.admin, 'pricing', 'change prices');
    }
    const { sales_category: cat, ...rest } = body.patch;
    const patch = { ...rest, ...(cat ? channelFlags(cat) : {}) };
    for (const k of ['category', 'shoe_type', 'color']) if (patch[k] === '') patch[k] = null;
    const r = await bulkUpdateProducts(body.ids, patch, { reason: 'adjustment', actor: req.admin.email, note: 'Bulk edit' });
    logger.info('inventory.bulk_update', { admin: req.admin.id, count: r.updated, fields: Object.keys(patch) });
    return res.json(r);
  }
  const r = await bulkDeleteProducts(body.ids);
  for (const m of r.media) await deleteMedia(m.public_id, m.kind).catch((e) => logger.error('cloudinary.delete', e));
  logger.info('inventory.bulk_delete', { admin: req.admin.id, deleted: r.deleted, archived: r.archived });
  res.json({ deleted: r.deleted, archived: r.archived });
}));

// ---------------------------------------------------------------- media library
inventoryRouter.get('/media', asyncHandler(async (req, res) => {
  const type = req.query.type === 'video' ? 'video' : req.query.type === 'image' ? 'image' : 'all';
  const q = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(Math.max(Number(req.query.limit) || 60, 1), 200);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  if (q.length > 100) throw new HttpError(400, 'Search is too long');
  const rows = await many(
    `select * from (
       select 'image' as kind, i.id, i.url, i.url as preview_url, null::text as thumbnail_url, i.position, i.created_at,
              null::numeric as duration_sec, null::bigint as bytes,
              p.id as product_id, p.sku, p.name, p.active, p.is_retail, p.is_wholesale
         from product_images i join products p on p.id = i.product_id
       union all
       select 'video', v.id, v.url, v.url, v.thumbnail_url, v.position, v.created_at, v.duration_sec, v.bytes,
              p.id, p.sku, p.name, p.active, p.is_retail, p.is_wholesale
         from product_videos v join products p on p.id = v.product_id
     ) m
     where ($1 = 'all' or m.kind = $1)
       and ($2 = '' or lower(m.sku || ' ' || m.name) like '%' || $2 || '%')
     order by m.created_at desc, m.id desc
     limit $3 offset $4`,
    [type, q, limit + 1, offset],
  );
  res.json({ items: rows.slice(0, limit), has_more: rows.length > limit });
}));
