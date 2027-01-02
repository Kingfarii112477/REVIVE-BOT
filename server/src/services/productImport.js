import { pool } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { labelStock } from './stock.js';
import { channelFlags, nextSku, PRODUCT_FIELDS, salesCategoryOf, searchProducts } from './products.js';
import { productPatchSchema, productSchema } from './productSchema.js';

/** Columns of the REVIVE PK inventory CSV, in template/export order. */
export const CSV_COLUMNS = [
  'product_id', 'sku', 'product_name', 'brand', 'model', 'category', 'shoe_type', 'size', 'color', 'material', 'gender',
  'condition', 'grade', 'origin', 'purchase_price', 'selling_price', 'wholesale_price', 'wholesale_min_qty',
  'available_quantity', 'low_stock_threshold', 'product_description', 'selling_points', 'tags', 'product_images',
  'video_url', 'sales_category', 'active',
];

/** Accepted header spellings (after lower-casing and turning spaces/punctuation into _). */
const ALIASES = {
  product_id: ['product_id', 'productid', 'item_id', 'id'],
  sku: ['sku', 'code', 'item_code', 'product_code', 'article', 'article_no'],
  product_name: ['product_name', 'name', 'title', 'product', 'item_name', 'product_title'],
  brand: ['brand', 'brand_name', 'make'],
  model: ['model', 'model_name'],
  category: ['category', 'product_category'],
  shoe_type: ['shoe_type', 'type', 'style', 'shoe_style'],
  size: ['size', 'sizes', 'shoe_size', 'available_sizes', 'size_eu'],
  color: ['color', 'colour', 'colors', 'colours'],
  material: ['material', 'materials', 'upper_material'],
  gender: ['gender', 'for', 'department'],
  condition: ['condition', 'condition_notes', 'condition_details'],
  grade: ['grade', 'condition_grade', 'quality'],
  origin: ['origin', 'imported_from', 'country', 'country_of_origin'],
  purchase_price: ['purchase_price', 'cost', 'cost_price', 'buying_price', 'purchase_price_pkr'],
  selling_price: ['selling_price', 'price', 'retail_price', 'sale_price', 'price_pkr', 'selling_price_pkr', 'retail_price_pkr'],
  wholesale_price: ['wholesale_price', 'bulk_price', 'wholesale_price_pkr'],
  wholesale_min_qty: ['wholesale_min_qty', 'min_qty', 'moq', 'minimum_order', 'wholesale_moq'],
  available_quantity: ['available_quantity', 'quantity', 'qty', 'stock', 'stock_qty', 'available_qty', 'in_stock'],
  low_stock_threshold: ['low_stock_threshold', 'low_stock', 'low_stock_alert'],
  product_description: ['product_description', 'description', 'details', 'desc'],
  selling_points: ['selling_points', 'highlights', 'features', 'key_features'],
  tags: ['tags', 'keywords', 'search_tags'],
  product_images: ['product_images', 'images', 'image_urls', 'image_url', 'image', 'photos', 'photo_urls', 'photo'],
  video_url: ['video_url', 'video', 'videos', 'video_urls'],
  sales_category: ['sales_category', 'channel', 'sale_type', 'inventory_category', 'sales_channel', 'retail_wholesale'],
  active: ['active', 'status', 'visible', 'published'],
};
const HEADER_MAP = new Map(Object.entries(ALIASES).flatMap(([key, names]) => names.map((n) => [n, key])));

export const normalizeHeader = (h) => String(h || '').replace(/^\uFEFF/, '').trim().toLowerCase()
  .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/** Map raw CSV headers to our column names. Unknown headers are reported, not guessed. */
export function mapHeaders(headers) {
  const mapping = {};
  const unknown = [];
  for (const h of headers) {
    const key = HEADER_MAP.get(normalizeHeader(h));
    if (key && !Object.values(mapping).includes(key)) mapping[h] = key;
    else if (!key && String(h).trim()) unknown.push(h);
  }
  return { mapping, unknown };
}

const FIELD_TO_COLUMN = {
  sku: 'sku', name: 'product_name', brand: 'brand', model: 'model', category: 'category', shoe_type: 'shoe_type',
  sizes: 'size', color: 'color', material: 'material', gender: 'gender', condition_notes: 'condition',
  condition_grade: 'grade', origin: 'origin', purchase_price: 'purchase_price', price: 'selling_price',
  wholesale_price: 'wholesale_price', wholesale_min_qty: 'wholesale_min_qty', quantity: 'available_quantity',
  low_stock_threshold: 'low_stock_threshold', description: 'product_description', selling_points: 'selling_points',
  tags: 'tags', active: 'active',
};

/** CSV-safe cell text: strips a leading apostrophe added by our export against spreadsheet formulas. */
function cell(v) {
  if (v === undefined || v === null) return '';
  const s = String(v).trim();
  return /^'[=+\-@]/.test(s) ? s.slice(1) : s;
}

function parseMoney(raw, column, errors) {
  const s = cell(raw);
  if (!s) return undefined;
  const n = Number(s.replace(/(rs\.?|pkr|₨|\/-)/gi, '').replace(/[,\s]/g, ''));
  if (!Number.isFinite(n) || n < 0) {
    errors.push(`${column}: "${s}" is not a valid amount`);
    return undefined;
  }
  return n;
}

function parseInteger(raw, column, errors) {
  const s = cell(raw);
  if (!s) return undefined;
  const n = Number(s.replace(/[,\s]/g, ''));
  if (!Number.isInteger(n) || n < 0) {
    errors.push(`${column}: "${s}" must be a whole number`);
    return undefined;
  }
  return n;
}

/** "40-44" expands to 40..44; "UK 8 | UK 9" and "41,42" split. The slash of "44 2/3" does not. */
export function parseSizes(raw) {
  const s = cell(raw);
  if (!s) return undefined;
  const out = [];
  for (const part of s.replace(/(\d{2}\s+[12])\/3(?!\d)/g, '$1⁄3').split(/[|;,/]+/).map((x) => x.replace('⁄', '/').trim()).filter(Boolean)) {
    const range = /^(\d{1,2})\s*(?:-|to)\s*(\d{1,2})$/i.exec(part);
    if (range && Number(range[2]) > Number(range[1]) && Number(range[2]) - Number(range[1]) <= 15) {
      for (let n = Number(range[1]); n <= Number(range[2]); n++) out.push(String(n));
    } else out.push(part.slice(0, 20));
  }
  return [...new Set(out)];
}

export function parseSalesCategory(raw) {
  const s = cell(raw).toLowerCase().replace(/[^a-z+&]/g, '');
  if (!s) return undefined;
  if (['both', 'all', 'retail+wholesale', 'wholesale+retail', 'retail&wholesale', 'retailwholesale'].includes(s)) return 'both';
  if (['retail', 'r', 'single', 'singlepair', 'pair'].includes(s)) return 'retail';
  if (['wholesale', 'w', 'bulk', 'lot', 'reseller'].includes(s)) return 'wholesale';
  return null;
}

function parseGender(raw) {
  const s = cell(raw).toLowerCase();
  if (!s) return undefined;
  if (/^(men|man|male|m|gents|boys?)$/.test(s)) return 'men';
  if (/^(women|woman|female|f|ladies|girls?)$/.test(s)) return 'women';
  if (/^(unisex|u|both)$/.test(s)) return 'unisex';
  if (/^(kids?|children|child|baby)$/.test(s)) return 'kids';
  return null;
}

function parseBool(raw) {
  const s = cell(raw).toLowerCase();
  if (!s) return undefined;
  if (['1', 'yes', 'y', 'true', 'active', 'published', 'live', 'on'].includes(s)) return true;
  if (['0', 'no', 'n', 'false', 'inactive', 'archived', 'hidden', 'draft', 'off'].includes(s)) return false;
  return null;
}

function parseUrls(raw, column, errors, warnings) {
  const s = cell(raw);
  if (!s) return [];
  const urls = s.split(/[\s|,;]+/).map((u) => u.trim()).filter(Boolean);
  const ok = [];
  for (const u of urls.slice(0, 10)) {
    let parsed;
    try {
      parsed = new URL(u);
    } catch {
      errors.push(`${column}: "${u.slice(0, 80)}" is not a valid URL`);
      continue;
    }
    if (parsed.protocol !== 'https:') {
      errors.push(`${column}: "${u.slice(0, 80)}" must start with https://`);
      continue;
    }
    ok.push(parsed.toString());
  }
  if (urls.length > 10) warnings.push(`${column}: only the first 10 links are used`);
  return ok;
}

const asList = (raw, sep = /[|;\n]+/) => {
  const s = cell(raw);
  return s ? s.split(sep).map((x) => x.trim()).filter(Boolean) : undefined;
};

/**
 * Turn one raw CSV record ({ header: value }) into product fields.
 * Only filled cells are returned, so updating an existing product never blanks a field by accident.
 */
export function normalizeRecord(raw, { mapping, defaultSalesCategory = 'both' } = {}) {
  const r = {};
  for (const [header, value] of Object.entries(raw || {})) {
    const key = mapping?.[header] ?? HEADER_MAP.get(normalizeHeader(header));
    if (key && r[key] === undefined) r[key] = value;
  }
  const errors = [];
  const warnings = [];
  const data = {};
  const text = (field, col, max) => {
    const v = cell(r[col]);
    if (v) data[field] = v.slice(0, max);
  };

  const sku = cell(r.sku) || cell(r.product_id);
  if (sku) data.sku = sku;
  text('name', 'product_name', 200);
  text('brand', 'brand', 100);
  text('model', 'model', 120);
  text('category', 'category', 100);
  text('shoe_type', 'shoe_type', 100);
  text('color', 'color', 100);
  text('material', 'material', 120);
  text('origin', 'origin', 100);
  text('condition_notes', 'condition', 500);
  text('condition_grade', 'grade', 60);
  text('description', 'product_description', 4000);

  const sizes = parseSizes(r.size);
  if (sizes) data.sizes = sizes;
  const gender = parseGender(r.gender);
  if (gender === null) errors.push(`gender: "${cell(r.gender)}" must be men, women, unisex or kids`);
  else if (gender) data.gender = gender;

  for (const [field, col] of [['price', 'selling_price'], ['wholesale_price', 'wholesale_price'], ['purchase_price', 'purchase_price']]) {
    const v = parseMoney(r[col], col, errors);
    if (v !== undefined) data[field] = v;
  }
  for (const [field, col] of [['quantity', 'available_quantity'], ['wholesale_min_qty', 'wholesale_min_qty'], ['low_stock_threshold', 'low_stock_threshold']]) {
    const v = parseInteger(r[col], col, errors);
    if (v !== undefined) data[field] = v;
  }
  if (data.wholesale_min_qty === 0) delete data.wholesale_min_qty;

  const points = asList(r.selling_points);
  if (points) data.selling_points = points.slice(0, 12).map((x) => x.slice(0, 300));
  const tags = asList(r.tags, /[|;,\n]+/);
  if (tags) data.tags = tags.slice(0, 30).map((x) => x.toLowerCase().slice(0, 40));

  const active = parseBool(r.active);
  if (active === null) errors.push(`active: "${cell(r.active)}" must be yes or no`);
  else if (active !== undefined) data.active = active;

  const cat = parseSalesCategory(r.sales_category);
  if (cat === null) errors.push(`sales_category: "${cell(r.sales_category)}" must be Retail, Wholesale or Both`);
  const salesCategory = cat || null;

  const images = parseUrls(r.product_images, 'product_images', errors, warnings);
  for (const u of images) {
    if (/\.(webp|gif|heic|heif|avif|svg)(\?|$)/i.test(u) && !u.startsWith('https://res.cloudinary.com/')) {
      warnings.push(`product_images: WhatsApp only sends JPEG/PNG photos; ${u.split('/').pop().slice(0, 40)} may not send`);
    }
  }
  const videos = parseUrls(r.video_url, 'video_url', errors, warnings);
  for (const u of videos) {
    if (!/\.mp4(\?|$)/i.test(u) && !u.startsWith('https://res.cloudinary.com/')) {
      warnings.push('video_url: WhatsApp sends MP4 (H.264) videos; other formats may not send');
    }
  }

  return { data, salesCategory, images, videos, errors, warnings, defaultSalesCategory };
}

/** Product fields for a brand-new row, after defaults and full validation. */
function buildNew(n) {
  const category = n.salesCategory || n.defaultSalesCategory || 'both';
  const candidate = { ...n.data, ...channelFlags(category) };
  return productSchema.safeParse(candidate);
}

/** Fields to change on an existing product: only what the row filled in. */
function buildUpdate(n) {
  const candidate = { ...n.data };
  delete candidate.sku;
  if (n.salesCategory) Object.assign(candidate, channelFlags(n.salesCategory));
  return productPatchSchema.safeParse(candidate);
}

function zodMessages(result) {
  return result.error.issues.map((i) => {
    const field = String(i.path[0] ?? '');
    return `${FIELD_TO_COLUMN[field] || field}: ${i.message}`;
  });
}

function priceWarnings(p, existing) {
  const merged = { ...(existing || {}), ...p };
  const w = [];
  if (merged.is_retail && merged.price == null) w.push('No retail selling_price: the AI will say the team confirms the price');
  if (merged.is_wholesale && merged.wholesale_price == null) w.push('No wholesale_price: wholesale buyers will be told the team confirms it');
  if (merged.quantity === 0 && merged.active !== false) w.push('available_quantity is 0: the AI treats it as out of stock');
  return w;
}

/**
 * Check rows without writing anything.
 * mode: 'skip' keeps existing products untouched (default), 'update' overwrites the filled-in fields.
 * Returns one result per row: status new | update | skip | duplicate | invalid.
 */
export async function validateImport(rows, { mapping, mode = 'skip', defaultSalesCategory = 'both' } = {}) {
  if (!Array.isArray(rows)) throw new HttpError(400, 'rows must be a list');
  if (rows.length > 1000) throw new HttpError(400, 'Send at most 1000 rows per request');
  const normalized = rows.map((raw) => normalizeRecord(raw, { mapping, defaultSalesCategory }));
  const skus = [...new Set(normalized.map((n) => n.data.sku?.toUpperCase()).filter(Boolean))];
  const existing = new Map();
  if (skus.length) {
    const { rows: found } = await pool.query(
      `select id, sku, name, price, wholesale_price, quantity, is_retail, is_wholesale, active
         from products where upper(sku) = any($1::text[])`,
      [skus],
    );
    for (const f of found) existing.set(f.sku.toUpperCase(), f);
  }
  const seen = new Map();
  return normalized.map((n, index) => {
    const sku = n.data.sku?.toUpperCase() || null;
    const base = { row: index, sku, name: n.data.name || null, errors: [...n.errors], warnings: [...n.warnings],
      images: n.images.length, videos: n.videos.length };
    if (sku && seen.has(sku)) {
      return { ...base, status: 'duplicate', errors: [...base.errors, `SKU ${sku} is repeated in this file (first on row ${seen.get(sku) + 1})`] };
    }
    if (sku) seen.set(sku, index);
    const found = sku ? existing.get(sku) : null;
    if (found) {
      base.existing = { id: Number(found.id), name: found.name };
      if (mode !== 'update') {
        return { ...base, status: 'skip', warnings: [...base.warnings, `SKU ${sku} already exists: skipped (choose "Update existing" to overwrite)`] };
      }
      const parsed = buildUpdate(n);
      if (!parsed.success) base.errors.push(...zodMessages(parsed));
      if (base.errors.length) return { ...base, status: 'invalid' };
      return { ...base, status: 'update', sales_category: n.salesCategory || salesCategoryOf(found),
        warnings: [...base.warnings, ...priceWarnings(parsed.data, found)] };
    }
    if (!n.data.name) base.errors.push('product_name is required for a new product');
    const parsed = buildNew(n);
    if (!parsed.success) base.errors.push(...zodMessages(parsed).filter((m) => !m.startsWith('product_name') || n.data.name));
    if (base.errors.length) return { ...base, status: 'invalid' };
    return { ...base, status: 'new', sales_category: salesCategoryOf(parsed.data),
      warnings: [...base.warnings, ...(sku ? [] : ['No SKU: an ID like RV-1001 will be assigned']), ...priceWarnings(parsed.data)] };
  });
}

async function attachMedia(client, productId, images, videos) {
  if (images.length) {
    const { rows: have } = await client.query('select url from product_images where product_id = $1', [productId]);
    const known = new Set(have.map((h) => h.url));
    const add = images.filter((u) => !known.has(u));
    if (add.length) {
      await client.query(
        `insert into product_images (product_id, url, position)
         select $1, u.url, (select coalesce(max(position), -1) from product_images where product_id = $1) + u.ord
           from unnest($2::text[]) with ordinality as u(url, ord)`,
        [productId, add],
      );
    }
  }
  if (videos.length) {
    const { rows: have } = await client.query('select url from product_videos where product_id = $1', [productId]);
    const known = new Set(have.map((h) => h.url));
    const add = videos.filter((u) => !known.has(u));
    if (add.length) {
      await client.query(
        `insert into product_videos (product_id, url, original_url, position)
         select $1, u.url, u.url, (select coalesce(max(position), -1) from product_videos where product_id = $1) + u.ord
           from unnest($2::text[]) with ordinality as u(url, ord)`,
        [productId, add],
      );
    }
  }
}

function insertSql(data) {
  const cols = PRODUCT_FIELDS.filter((f) => data[f] !== undefined);
  const vals = cols.map((c) => (c === 'content' ? JSON.stringify(data[c]) : data[c]));
  return { sql: `insert into products (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})
                 on conflict do nothing returning id, sku`, vals };
}

/**
 * Import up to 250 rows in one transaction. Each row runs inside a savepoint, so one bad row
 * fails alone and the rest still import. Returns { results, summary }.
 */
export async function importRows(rows, { mapping, mode = 'skip', defaultSalesCategory = 'both', actor = null } = {}) {
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(400, 'No rows to import');
  if (rows.length > 250) throw new HttpError(400, 'Send at most 250 rows per request');
  const checks = await validateImport(rows, { mapping, mode, defaultSalesCategory });
  const results = [];
  const client = await pool.connect();
  try {
    await client.query('begin');
    await labelStock(client, { reason: 'import', actor });
    for (const check of checks) {
      const n = normalizeRecord(rows[check.row], { mapping, defaultSalesCategory });
      if (check.status === 'invalid' || check.status === 'duplicate') {
        results.push({ row: check.row, sku: check.sku, status: 'failed', error: check.errors.join('; ') });
        continue;
      }
      if (check.status === 'skip') {
        results.push({ row: check.row, sku: check.sku, status: 'skipped', error: 'SKU already exists' });
        continue;
      }
      await client.query('savepoint row_sp');
      try {
        let productId;
        let sku = check.sku;
        let status;
        if (check.status === 'update') {
          const patch = buildUpdate(n).data;
          const cols = PRODUCT_FIELDS.filter((f) => patch[f] !== undefined);
          productId = check.existing.id;
          if (cols.length) {
            await client.query(
              `update products set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} where id = $1`,
              [productId, ...cols.map((c) => (c === 'content' ? JSON.stringify(patch[c]) : patch[c]))],
            );
          }
          status = 'updated';
        } else {
          const data = buildNew(n).data;
          if (!data.sku) data.sku = await nextSku(client);
          sku = data.sku;
          const { sql, vals } = insertSql(data);
          const { rows: [created] } = await client.query(sql, vals);
          if (!created) {
            await client.query('rollback to savepoint row_sp');
            results.push({ row: check.row, sku, status: 'skipped', error: 'SKU already exists' });
            continue;
          }
          productId = Number(created.id);
          status = 'created';
        }
        await attachMedia(client, productId, n.images, n.videos);
        await client.query('release savepoint row_sp');
        results.push({ row: check.row, sku, id: productId, status });
      } catch (err) {
        await client.query('rollback to savepoint row_sp');
        results.push({ row: check.row, sku: check.sku, status: 'failed', error: err.code === '23514' ? 'A value is out of the allowed range' : err.message });
      }
    }
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  const summary = { created: 0, updated: 0, skipped: 0, failed: 0 };
  for (const r of results) summary[r.status]++;
  return { results, summary };
}

// ------------------------------------------------------------------ export

export function csvEscape(value) {
  if (value === null || value === undefined) return '';
  let s = Array.isArray(value) ? value.join(' | ') : String(value);
  // Spreadsheet formula injection guard; the importer strips this apostrophe again.
  if (/^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function productToCsvRow(p) {
  const v = {
    product_id: p.sku, sku: p.sku, product_name: p.name, brand: p.brand, model: p.model, category: p.category,
    shoe_type: p.shoe_type, size: (p.sizes || []).join(' | '), color: p.color, material: p.material, gender: p.gender,
    condition: p.condition_notes, grade: p.condition_grade, origin: p.origin, purchase_price: p.purchase_price,
    selling_price: p.price, wholesale_price: p.wholesale_price, wholesale_min_qty: p.wholesale_min_qty,
    available_quantity: p.quantity, low_stock_threshold: p.low_stock_threshold, product_description: p.description,
    selling_points: p.selling_points, tags: p.tags, product_images: (p.images || []).map((i) => i.url),
    video_url: (p.videos || []).map((x) => x.original_url || x.url), sales_category: salesCategoryOf(p),
    active: p.active ? 'yes' : 'no',
  };
  return CSV_COLUMNS.map((c) => csvEscape(v[c])).join(',');
}

/** Whole inventory (or a filtered part) as CSV, streamed page by page. */
export async function* exportCsv(filters = {}) {
  yield `\uFEFF${CSV_COLUMNS.join(',')}\r\n`;
  const PAGE = 500;
  for (let offset = 0; offset < 50000; offset += PAGE) {
    const { items } = await searchProducts({ ...filters, limit: PAGE, maxLimit: PAGE, offset });
    if (!items.length) break;
    yield `${items.map(productToCsvRow).join('\r\n')}\r\n`;
    if (items.length < PAGE) break;
  }
}

export function templateCsv(category = 'both') {
  const rows = [
    {
      product_id: '', sku: 'RV-2001', product_name: 'Nike Air Max 90 White', brand: 'Nike', model: 'Air Max 90', category: 'sneakers',
      shoe_type: 'running', size: '41 | 42 | 43', color: 'White', material: '', gender: 'men', condition: '9/10, light creasing',
      grade: 'A-grade', origin: '', purchase_price: '4000', selling_price: '7500', wholesale_price: '6000', wholesale_min_qty: '10',
      available_quantity: '3', low_stock_threshold: '1', product_description: 'Clean pair, original box not included',
      selling_points: 'Air cushioning | Everyday comfort', tags: 'nike, white, running',
      product_images: 'https://res.cloudinary.com/your-cloud/image/upload/rv-2001.jpg', video_url: '',
      sales_category: category === 'wholesale' ? 'Wholesale' : category === 'retail' ? 'Retail' : 'Both', active: 'yes',
    },
    {
      product_id: '', sku: '', product_name: 'Clarks Leather Loafer Brown', brand: 'Clarks', model: '', category: 'formal',
      shoe_type: 'loafer', size: '40-44', color: 'Brown', material: 'Leather', gender: 'men', condition: '', grade: 'A-grade',
      origin: '', purchase_price: '', selling_price: category === 'wholesale' ? '' : '5200',
      wholesale_price: category === 'retail' ? '' : '3800', wholesale_min_qty: category === 'retail' ? '' : '12',
      available_quantity: category === 'wholesale' ? '60' : '2',
      low_stock_threshold: '', product_description: '', selling_points: '', tags: '', product_images: '', video_url: '',
      sales_category: category === 'wholesale' ? 'Wholesale' : 'Retail', active: 'yes',
    },
  ];
  return `\uFEFF${CSV_COLUMNS.join(',')}\r\n${rows.map((r) => CSV_COLUMNS.map((c) => csvEscape(r[c])).join(',')).join('\r\n')}\r\n`;
}

export const IMPORT_FIELD_NOTES = FIELD_TO_COLUMN;
