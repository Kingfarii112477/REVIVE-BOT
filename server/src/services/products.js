import { ownSizePatterns, parseSize, sizeAsEU, sizeEquivalents, sizeLabels, sizeText } from '../lib/sizes.js';
import { many, one, query, tx } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { withStockLabel } from './stock.js';

const IMAGES_SUBQUERY = `coalesce((select json_agg(json_build_object('id', i.id, 'url', i.url, 'public_id', i.public_id, 'position', i.position,
                                                   'angle', i.angle, 'excluded', i.excluded)
                          order by i.position, i.id) from product_images i where i.product_id = p.id), '[]'::json) as images,
  coalesce((select json_agg(json_build_object('id', v.id, 'url', v.url, 'original_url', v.original_url, 'thumbnail_url', v.thumbnail_url,
                          'public_id', v.public_id, 'duration_sec', v.duration_sec, 'bytes', v.bytes, 'position', v.position)
                          order by v.position, v.id) from product_videos v where v.product_id = p.id), '[]'::json) as videos`;

export const PRODUCT_FIELDS = [
  'sku', 'name', 'brand', 'category', 'gender', 'sizes', 'condition_grade', 'description', 'price',
  'wholesale_price', 'wholesale_min_qty', 'quantity', 'low_stock_threshold', 'is_retail', 'is_wholesale', 'active',
  'model', 'shoe_type', 'color', 'material', 'origin', 'condition_notes', 'purchase_price', 'selling_points', 'tags',
  'content', 'ai_analysis', 'is_draft', 'source',
];

/** Retail / Wholesale / Both, the owner-facing name for the is_retail + is_wholesale pair. */
export const SALES_CATEGORIES = ['retail', 'wholesale', 'both'];
export function salesCategoryOf(p) {
  if (p.is_retail && p.is_wholesale) return 'both';
  return p.is_wholesale ? 'wholesale' : 'retail';
}
export function channelFlags(category) {
  if (category === 'wholesale') return { is_retail: false, is_wholesale: true };
  if (category === 'both') return { is_retail: true, is_wholesale: true };
  return { is_retail: true, is_wholesale: false };
}

/** Next free automatic product ID, e.g. RV-1001. */
export async function nextSku(client) {
  const run = client ? (sql, params) => client.query(sql, params).then((r) => r.rows[0]) : one;
  for (let i = 0; i < 20; i++) {
    const { sku } = await run(`select 'RV-' || nextval('product_sku_seq') as sku`);
    const { taken } = await run('select exists (select 1 from products where upper(sku) = $1) as taken', [sku]);
    if (!taken) return sku;
  }
  throw new HttpError(500, 'Could not allocate a product ID');
}

/** Values for an insert/update, with ai_reviewed_at stamped when the owner saves an AI analysis. */
function columnsFor(data) {
  const cols = PRODUCT_FIELDS.filter((f) => data[f] !== undefined);
  const vals = cols.map((c) => (c === 'content' || c === 'ai_analysis' || c === 'source') && data[c] !== null ? JSON.stringify(data[c]) : data[c]);
  if (data.ai_analysis) {
    cols.push('ai_reviewed_at');
    vals.push(new Date());
  }
  return { cols, vals };
}

/** Orders the dashboard can ask for. Pairs without the value (no size, no price, no brand) always come last. */
const SORTS = {
  newest: () => 'p.created_at desc',
  oldest: () => 'p.created_at asc',
  name: () => 'lower(p.name) asc',
  name_desc: () => 'lower(p.name) desc',
  brand: () => "lower(nullif(trim(p.brand), '')) asc",
  brand_desc: () => "lower(nullif(trim(p.brand), '')) desc",
  size: () => 'sz.smallest asc',
  size_desc: () => 'sz.largest desc',
  price: (price) => `${price} asc`,
  price_desc: (price) => `${price} desc`,
};

/**
 * Search the real inventory. Used by both the AI agent and the dashboard.
 * size is found in any size system ("US 10" finds a pair listed as 44); nearSize: half a size next to it instead.
 * filters: { q, category, brand, gender, size, nearSize, minPrice, maxPrice, purpose: retail|wholesale,
 *            inStockOnly, includeInactive, stockStatus, sort: one of SORTS, limit, offset }
 */
export async function searchProducts(filters = {}) {
  const sort = Object.hasOwn(SORTS, filters.sort || '') ? filters.sort : null;
  const where = [];
  const params = [];
  const p = (v) => {
    params.push(v);
    return `$${params.length}`;
  };
  let ownSize = '';
  if (!filters.includeInactive) where.push('p.active');
  if (filters.inStockOnly) where.push('p.quantity > 0');
  if (filters.purpose === 'retail') where.push('p.is_retail');
  if (filters.purpose === 'wholesale') where.push('p.is_wholesale');
  if (filters.salesCategory === 'retail_only') where.push('p.is_retail and not p.is_wholesale');
  if (filters.salesCategory === 'wholesale_only') where.push('p.is_wholesale and not p.is_retail');
  if (filters.salesCategory === 'both') where.push('p.is_retail and p.is_wholesale');
  if (filters.archivedOnly) where.push('not p.active and not p.is_draft');
  if (filters.draftsOnly) where.push('p.is_draft');
  if (filters.missingPhotos) where.push('not exists (select 1 from product_images i where i.product_id = p.id)');
  if (filters.ids) where.push(`p.id = any(${p(filters.ids.map(Number))}::bigint[])`);
  if (filters.color) {
    const c = p(`%${String(filters.color).toLowerCase()}%`);
    where.push(`(lower(p.color) like ${c} or p.search_text like ${c})`);
  }
  if (filters.shoeType) {
    const s = p(`%${String(filters.shoeType).toLowerCase()}%`);
    where.push(`(lower(p.shoe_type) like ${s} or lower(p.category) like ${s})`);
  }
  if (filters.types?.length) {
    const t = p(filters.types.map((x) => `%${x}%`));
    where.push(`(lower(p.shoe_type) like any(${t}) or lower(p.category) like any(${t}))`);
  }
  if (filters.category) where.push(`lower(p.category) like ${p(`%${String(filters.category).toLowerCase()}%`)}`);
  if (filters.brand) where.push(`lower(p.brand) like ${p(`%${String(filters.brand).toLowerCase()}%`)}`);
  if (filters.gender) where.push(`(p.gender = ${p(filters.gender)} or p.gender = 'unisex' or p.gender is null)`);
  if (filters.stockStatus) where.push(`p.stock_status = ${p(filters.stockStatus)}`);
  if (filters.size) {
    const labels = sizeLabels(filters.size, { gender: filters.gender, near: filters.nearSize });
    const own = filters.nearSize ? [] : ownSizePatterns(filters.size);
    if (own.length) ownSize = `(cardinality(p.sizes) = 1 and concat_ws(E'\\n', p.description, p.content->>'short_description') ~* any(${p(own)}::text[]))`;
    where.push(`(${ownSize || 'false'} or exists (select 1 from unnest(p.sizes) s where regexp_replace(lower(s), '\\s', '', 'g') = any(
      case p.gender when 'women' then ${p(labels.women)}::text[] when 'men' then ${p(labels.men)}::text[] else ${p(labels.other)}::text[] end)))`);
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
  // Pairs that carry the asked size on their own label come before pairs that only have it by the chart.
  // Not for a plain "10": UK 10 and US 10 are both possible, so neither goes first.
  if (ownSize && parseSize(filters.size).system) order = `${ownSize} desc, ${order}`;
  if (sort) order = `${SORTS[sort](filters.purpose === 'wholesale' ? 'p.wholesale_price' : 'coalesce(p.price, p.wholesale_price)')} nulls last, lower(p.name), p.id desc`;
  let sizeJoin = '';
  if (sort?.startsWith('size')) {
    // Pairs are listed in EUR, UK or US: all of them are put on the European scale first.
    const listed = await many('select distinct s as size, p.gender from products p, unnest(p.sizes) s');
    const known = listed.map((r) => ({ ...r, eu: sizeAsEU(r.size, r.gender) })).filter((r) => r.eu != null);
    sizeJoin = `left join lateral (select min(m.eu) as smallest, max(m.eu) as largest
      from unnest(${p(known.map((r) => r.size))}::text[], ${p(known.map((r) => r.gender))}::text[], ${p(known.map((r) => r.eu))}::numeric[]) m(size, gender, eu)
      where m.size = any(p.sizes) and m.gender is not distinct from p.gender) sz on true`;
  }
  const limit = Math.min(Math.max(Number(filters.limit) || 20, 1), filters.maxLimit || 100);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  const whereSql = where.length ? `where ${where.join(' and ')}` : '';
  const rows = await many(
    `select p.*, ${IMAGES_SUBQUERY}, count(*) over() as total_count
       from products p ${sizeJoin} ${whereSql} order by ${order} limit ${limit} offset ${offset}`,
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

/** stock: why the quantity changes, for the stock history ({ reason, actor }). */
export async function createProduct(data, stock = null) {
  if (!data.sku) data = { ...data, sku: await nextSku() };
  const { cols, vals } = columnsFor(data);
  try {
    const { rows: [row] } = await withStockLabel(stock, (c) => c.query(
      `insert into products (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
      vals,
    ));
    return getProduct(row.id);
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, `A product with SKU "${data.sku}" already exists`);
    throw err;
  }
}

export async function updateProduct(id, data, stock = null) {
  const { cols, vals } = columnsFor(data);
  if (!cols.length) return getProduct(id);
  try {
    const { rows: [row] } = await withStockLabel(stock, (c) => c.query(
      `update products set ${cols.map((col, i) => `${col} = $${i + 2}`).join(', ')} where id = $1 returning id`,
      [id, ...vals],
    ));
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
  const videos = await many('select public_id from product_videos where product_id = $1', [id]);
  const gone = await one('delete from products where id = $1 returning spin', [id]);
  if (!gone) throw new HttpError(404, 'Product not found');
  return {
    deleted: true,
    images: [...images.map((i) => i.public_id), gone.spin?.public_id].filter(Boolean),
    videos: videos.map((v) => v.public_id).filter(Boolean),
  };
}

export async function addProductImage(productId, url, publicId, angle = null) {
  return tx(async (c) => {
    const exists = await c.query('select 1 from products where id = $1', [productId]);
    if (!exists.rowCount) throw new HttpError(404, 'Product not found');
    const pos = await c.query('select coalesce(max(position), -1) + 1 as next from product_images where product_id = $1', [productId]);
    const { rows } = await c.query(
      'insert into product_images (product_id, url, public_id, position, angle) values ($1, $2, $3, $4, $5) returning *',
      [productId, url, publicId || null, pos.rows[0].next, angle],
    );
    return rows[0];
  });
}

export async function removeProductImage(productId, imageId) {
  return one('delete from product_images where id = $1 and product_id = $2 returning *', [imageId, productId]);
}

/** Move one image to the front (the photo sent first to customers). */
export async function setPrimaryImage(productId, imageId) {
  return tx(async (c) => {
    const { rows } = await c.query('select id from product_images where product_id = $1 order by position, id', [productId]);
    if (!rows.some((r) => Number(r.id) === Number(imageId))) throw new HttpError(404, 'Image not found');
    const order = [Number(imageId), ...rows.map((r) => Number(r.id)).filter((i) => i !== Number(imageId))];
    for (let i = 0; i < order.length; i++) await c.query('update product_images set position = $2 where id = $1', [order[i], i]);
    return order;
  });
}

export async function addProductVideo(productId, video) {
  return tx(async (c) => {
    const exists = await c.query('select 1 from products where id = $1', [productId]);
    if (!exists.rowCount) throw new HttpError(404, 'Product not found');
    const pos = await c.query('select coalesce(max(position), -1) + 1 as next from product_videos where product_id = $1', [productId]);
    const { rows } = await c.query(
      `insert into product_videos (product_id, url, original_url, thumbnail_url, public_id, duration_sec, bytes, position)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning *`,
      [productId, video.url, video.original_url || null, video.thumbnail_url || null, video.public_id || null,
        video.duration_sec ?? null, video.bytes ?? null, pos.rows[0].next],
    );
    return rows[0];
  });
}

export async function removeProductVideo(videoId) {
  return one('delete from product_videos where id = $1 returning *', [videoId]);
}

/** Set or (with null) remove the 360° view. Returns the stored picture it replaces, to be deleted. */
export async function setProductSpin(productId, spin) {
  return tx(async (c) => {
    const { rows: [old] } = await c.query('select spin from products where id = $1 for update', [productId]);
    if (!old) throw new HttpError(404, 'Product not found');
    await c.query('update products set spin = $2 where id = $1', [productId, spin ? JSON.stringify(spin) : null]);
    return old.spin?.public_id || null;
  });
}

/**
 * Compact, factual view of a product handed to the AI (never invent beyond this).
 * audience 'retail' hides wholesale prices so they are only quoted to wholesale buyers.
 * Purchase (cost) price is never included.
 */
export function productForAI(p, { audience = 'retail' } = {}) {
  const wholesaleView = audience === 'wholesale';
  return {
    product_id: p.sku,
    name: p.name,
    brand: p.brand || null,
    model: p.model || null,
    category: p.category || null,
    shoe_type: p.shoe_type || null,
    gender: p.gender || null,
    color: p.color || null,
    material: p.material || null,
    origin: p.origin || null,
    sizes_available: p.sizes,
    size_chart: (p.sizes || []).map((s) => sizeEquivalents(s, p.gender, p.sizes.length === 1 ? sizeText(p) : null)).filter(Boolean),
    condition_grade: p.condition_grade,
    condition_notes: p.condition_notes || null,
    sales_category: salesCategoryOf(p),
    retail_available: p.is_retail,
    retail_price_pkr: p.is_retail ? p.price : null,
    price_note: p.is_retail && p.price == null ? 'Price not set: tell the customer the team will confirm the price' : undefined,
    wholesale_available: p.is_wholesale,
    wholesale_price_pkr: p.is_wholesale && wholesaleView ? p.wholesale_price : null,
    wholesale_min_qty: p.is_wholesale ? p.wholesale_min_qty : null,
    wholesale_note: p.is_wholesale && !wholesaleView
      ? 'Wholesale prices are only for wholesale buyers: save customer_type=wholesale or search with purpose=wholesale first'
      : undefined,
    quantity_in_stock: p.quantity,
    stock_status: p.stock_status,
    photo_count: (p.images || []).filter((i) => !i.excluded).length,
    video_count: (p.videos || []).length,
    key_selling_points: (p.selling_points || []).slice(0, 5),
    short_description: p.content?.short_description || null,
    description: p.description ? p.description.slice(0, 400) : null,
  };
}

/** Dashboard list filters from a query string (shared by the list, export and bulk-select endpoints). */
export function productFiltersFromQuery(q = {}) {
  const view = String(q.view || '');
  return {
    q: q.q,
    category: q.category,
    brand: q.brand,
    color: q.color,
    size: q.size,
    sort: q.sort,
    stockStatus: ['in_stock', 'low_stock', 'out_of_stock'].includes(q.stock_status) ? q.stock_status : undefined,
    inStockOnly: q.stock_status === 'available',
    purpose: ['retail', 'wholesale'].includes(q.purpose) ? q.purpose : undefined,
    salesCategory: ['retail_only', 'wholesale_only', 'both'].includes(q.sales_category) ? q.sales_category : undefined,
    includeInactive: q.include_inactive === 'true' || view === 'archived' || view === 'drafts',
    archivedOnly: view === 'archived',
    draftsOnly: view === 'drafts',
    missingPhotos: q.missing_photos === 'true',
  };
}

/** Counts for the inventory tabs. */
export async function inventoryStats() {
  return one(`select
      count(*) filter (where active)::int as active,
      count(*) filter (where active and is_retail)::int as retail,
      count(*) filter (where active and is_wholesale)::int as wholesale,
      count(*) filter (where active and is_retail and not is_wholesale)::int as retail_only,
      count(*) filter (where active and is_wholesale and not is_retail)::int as wholesale_only,
      count(*) filter (where active and is_retail and is_wholesale)::int as both,
      count(*) filter (where active and quantity > 0)::int as available,
      count(*) filter (where active and quantity <= 0)::int as out_of_stock,
      count(*) filter (where not active and not is_draft)::int as archived,
      count(*) filter (where is_draft)::int as drafts,
      count(*) filter (where active and not exists (select 1 from product_images i where i.product_id = products.id))::int as missing_photos,
      (select count(*)::int from product_images) as photos,
      (select count(*)::int from product_videos) as videos
    from products`);
}

const BULK_FIELDS = ['category', 'shoe_type', 'condition_grade', 'price', 'wholesale_price', 'wholesale_min_qty', 'quantity',
  'low_stock_threshold', 'active', 'is_retail', 'is_wholesale', 'color'];

/** Apply the same change to many products at once. */
export async function bulkUpdateProducts(ids, patch, stock = null) {
  const cols = BULK_FIELDS.filter((f) => patch[f] !== undefined);
  if (!cols.length) throw new HttpError(400, 'Nothing to change');
  const r = await withStockLabel(stock, (client) => client.query(
    `update products set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} where id = any($1::bigint[])${patch.active === true ? ' and not is_draft' : ''}`,
    [ids, ...cols.map((c) => patch[c])],
  ));
  return { updated: r.rowCount };
}

/** Delete many products; ones used in orders are archived instead so order history stays intact. */
export async function bulkDeleteProducts(ids) {
  return tx(async (c) => {
    const { rows: used } = await c.query('select distinct product_id from order_items where product_id = any($1::bigint[])', [ids]);
    const keep = used.map((u) => Number(u.product_id));
    const del = ids.filter((i) => !keep.includes(i));
    if (keep.length) await c.query('update products set active = false where id = any($1::bigint[])', [keep]);
    const { rows: media } = await c.query(
      `select public_id, 'image' as kind from product_images where product_id = any($1::bigint[]) and public_id is not null
       union all
       select public_id, 'video' from product_videos where product_id = any($1::bigint[]) and public_id is not null
       union all
       select spin->>'public_id', 'image' from products where id = any($1::bigint[]) and spin is not null`,
      [del],
    );
    const r = await c.query('delete from products where id = any($1::bigint[])', [del]);
    return { deleted: r.rowCount, archived: keep.length, media };
  });
}
