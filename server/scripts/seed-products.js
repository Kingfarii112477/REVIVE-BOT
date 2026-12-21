/**
 * Import products from a CSV file (bulk inventory upload).
 *
 *   node server/scripts/seed-products.js path/to/products.csv
 *
 * Columns (header row required; only sku and name are mandatory):
 *   sku,name,brand,category,gender,sizes,condition_grade,price,wholesale_price,wholesale_min_qty,quantity,is_retail,is_wholesale,description,image_urls
 * sizes and image_urls are separated by "|" (e.g. 41|42|43). Existing SKUs are updated (images are appended if new).
 */
import fs from 'node:fs';
import { pool, tx } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

const file = process.argv[2];
if (!file) {
  console.error('Usage: node server/scripts/seed-products.js products.csv');
  process.exit(1);
}
const [header, ...lines] = parseCsv(fs.readFileSync(file, 'utf8'));
const cols = header.map((h) => h.trim().toLowerCase());
const get = (r, k) => {
  const i = cols.indexOf(k);
  return i >= 0 ? (r[i] ?? '').trim() : '';
};
const num = (v) => (v === '' ? null : Number(v));
const bool = (v, d) => (v === '' ? d : ['1', 'true', 'yes', 'y'].includes(v.toLowerCase()));

await migrate({ log: () => {} });
let ok = 0;
const errors = [];
for (const [idx, r] of lines.entries()) {
  const sku = get(r, 'sku').toUpperCase();
  const name = get(r, 'name');
  if (!sku || !name) { errors.push(`row ${idx + 2}: sku and name are required`); continue; }
  try {
    await tx(async (c) => {
      const { rows } = await c.query(
        `insert into products (sku, name, brand, category, gender, sizes, condition_grade, price, wholesale_price, wholesale_min_qty,
                               quantity, is_retail, is_wholesale, description)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         on conflict (sku) do update set name = excluded.name, brand = excluded.brand, category = excluded.category,
           gender = excluded.gender, sizes = excluded.sizes, condition_grade = excluded.condition_grade, price = excluded.price,
           wholesale_price = excluded.wholesale_price, wholesale_min_qty = excluded.wholesale_min_qty, quantity = excluded.quantity,
           is_retail = excluded.is_retail, is_wholesale = excluded.is_wholesale, description = excluded.description
         returning id`,
        [
          sku, name, get(r, 'brand') || null, get(r, 'category') || null, get(r, 'gender') || null,
          get(r, 'sizes').split('|').map((s) => s.trim()).filter(Boolean), get(r, 'condition_grade') || 'A-grade',
          num(get(r, 'price')), num(get(r, 'wholesale_price')), num(get(r, 'wholesale_min_qty')), Number(get(r, 'quantity') || 0),
          bool(get(r, 'is_retail'), true), bool(get(r, 'is_wholesale'), false), get(r, 'description') || null,
        ],
      );
      const id = rows[0].id;
      for (const url of get(r, 'image_urls').split('|').map((s) => s.trim()).filter(Boolean)) {
        await c.query(
          `insert into product_images (product_id, url, position)
           select $1, $2, coalesce((select max(position) + 1 from product_images where product_id = $1), 0)
           where not exists (select 1 from product_images where product_id = $1 and url = $2)`,
          [id, url],
        );
      }
    });
    ok++;
  } catch (err) {
    errors.push(`row ${idx + 2} (${sku}): ${err.message}`);
  }
}
console.log(`Imported/updated ${ok} products.`);
if (errors.length) console.log(`Skipped ${errors.length}:\n  ${errors.join('\n  ')}`);
await pool.end();
