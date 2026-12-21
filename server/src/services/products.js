import { many, one, query, tx } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';

const IMAGES_SUBQUERY = `coalesce((select json_agg(json_build_object('id', i.id, 'url', i.url, 'public_id', i.public_id, 'position', i.position)
                          order by i.position, i.id) from product_images i where i.product_id = p.id), '[]'::json) as images`;

export const PRODUCT_FIELDS = [
  'sku', 'name', 'brand', 'category', 'gender', 'sizes', 'condition_grade', 'description', 'price',
  'wholesale_price', 'wholesale_min_qty', 'quantity', 'low_stock_threshold', 'is_retail', 'is_wholesale', 'active',
];

function normSize(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, '').replace(/^(eu|uk|us)/, '');
}

/**
 * Search the real inventory. Used by both the AI agent and the dashboard.
 * filters: { q, category, brand, gender, size, minPrice, maxPrice, purpose: retail|wholesale,
 *            inStockOnly, includeInactive, stockStatus, limit, offset }
 */
export async function searchProducts(filters = {}) {
  const where = [];
  const params = [];
  const p = (v) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (!filters.includeInactive) where.push('p.active');
  if (filters.inStockOnly) where.push('p.quantity > 0');
  if (filters.purpose === 'retail') where.push('p.is_retail');
  if (filters.purpose === 'wholesale') where.push('p.is_wholesale');
  if (filters.category) where.push(`lower(p.category) like ${p(`%${String(filters.category).toLowerCase()}%`)}`);
  if (filters.brand) where.push(`lower(p.brand) like ${p(`%${String(filters.brand).toLowerCase()}%`)}`);
  if (filters.gender) where.push(`(p.gender = ${p(filters.gender)} or p.gender = 'unisex' or p.gender is null)`);
  if (filters.stockStatus) where.push(`p.stock_status = ${p(filters.stockStatus)}`);
  if (filters.size) {
    where.push(`exists (select 1 from unnest(p.sizes) s
      where regexp_replace(regexp_replace(lower(s), '\\s', '', 'g'), '^(eu|uk|us)', '') = ${p(normSize(filters.size))})`);
  }
  if (filters.minPrice != null) where.push(`p.price >= ${p(Number(filters.minPrice))}`);
  if (filters.maxPrice != null) where.push(`p.price <= ${p(Number(filters.maxPrice))}`);

  let order = 'p.updated_at desc, p.id desc';
  const q = String(filters.q || '').trim().toLowerCase();
  if (q) {
    const words = q.split(/\s+/).filter((w) => w.length >= 2).slice(0, 8);
    const qp = p(q);
    const pats = p(words.map((w) => `%${w}%`));
    where.push(`(p.search_text ilike any(${pats}) or word_similarity(${qp}, p.search_text) > 0.35)`);
    order = `word_similarity(${qp}, p.search_text) desc, p.quantity desc, p.id desc`;
  }
  const limit = Math.min(Math.max(Number(filters.limit) || 20, 1), 100);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  const whereSql = where.length ? `where ${where.join(' and ')}` : '';
  const rows = await many(
    `select p.*, ${IMAGES_SUBQUERY}, count(*) over() as total_count
       from products p ${whereSql} order by ${order} limit ${limit} offset ${offset}`,
    params,
  );
  const total = rows[0]?.total_count ?? 0;
  return { items: rows.map(({ total_count, ...r }) => r), total };
}

export async function getProduct(id) {
  return one(`select p.*, ${IMAGES_SUBQUERY} from products p where p.id = $1`, [id]);
}

export async function getProductBySku(sku) {
  return one(`select p.*, ${IMAGES_SUBQUERY} from products p where upper(p.sku) = upper($1)`, [String(sku || '').trim()]);
}

export async function createProduct(data) {
  const cols = PRODUCT_FIELDS.filter((f) => data[f] !== undefined);
  const vals = cols.map((c) => data[c]);
  try {
    const row = await one(
      `insert into products (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
      vals,
    );
    return getProduct(row.id);
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, `A product with SKU "${data.sku}" already exists`);
    throw err;
  }
}

export async function updateProduct(id, data) {
  const cols = PRODUCT_FIELDS.filter((f) => data[f] !== undefined);
  if (!cols.length) return getProduct(id);
  try {
    const row = await one(
      `update products set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} where id = $1 returning id`,
      [id, ...cols.map((c) => data[c])],
    );
    if (!row) throw new HttpError(404, 'Product not found');
    return getProduct(id);
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, `A product with SKU "${data.sku}" already exists`);
    throw err;
  }
}

/** Products referenced by orders are archived (active=false) instead of deleted. */
export async function deleteProduct(id) {
  const used = await one('select 1 from order_items where product_id = $1 limit 1', [id]);
  if (used) {
    await query('update products set active = false where id = $1', [id]);
    return { archived: true, images: [] };
  }
  const images = await many('select public_id from product_images where product_id = $1', [id]);
  const r = await query('delete from products where id = $1', [id]);
  if (!r.rowCount) throw new HttpError(404, 'Product not found');
  return { deleted: true, images: images.map((i) => i.public_id).filter(Boolean) };
}

export async function addProductImage(productId, url, publicId) {
  return tx(async (c) => {
    const exists = await c.query('select 1 from products where id = $1', [productId]);
    if (!exists.rowCount) throw new HttpError(404, 'Product not found');
    const pos = await c.query('select coalesce(max(position), -1) + 1 as next from product_images where product_id = $1', [productId]);
    const { rows } = await c.query(
      'insert into product_images (product_id, url, public_id, position) values ($1, $2, $3, $4) returning *',
      [productId, url, publicId || null, pos.rows[0].next],
    );
    return rows[0];
  });
}

export async function removeProductImage(productId, imageId) {
  return one('delete from product_images where id = $1 and product_id = $2 returning *', [imageId, productId]);
}

/** Compact, factual view of a product handed to the AI (never invent beyond this). */
export function productForAI(p) {
  return {
    product_id: p.sku,
    name: p.name,
    brand: p.brand || null,
    category: p.category || null,
    gender: p.gender || null,
    sizes_available: p.sizes,
    condition_grade: p.condition_grade,
    retail_price_pkr: p.is_retail ? p.price : null,
    price_note: p.is_retail && p.price == null ? 'Price not set: tell the customer the team will confirm the price' : undefined,
    wholesale_available: p.is_wholesale,
    wholesale_price_pkr: p.is_wholesale ? p.wholesale_price : null,
    wholesale_min_qty: p.is_wholesale ? p.wholesale_min_qty : null,
    retail_available: p.is_retail,
    quantity_in_stock: p.quantity,
    stock_status: p.stock_status,
    photo_count: (p.images || []).length,
    description: p.description ? p.description.slice(0, 400) : null,
  };
}
