import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setupApp } from './helpers.js';

let t;
let api;
before(async () => { t = await setupApp(); });
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  api = await t.login();
});

const row = (i, extra = {}) => ({
  sku: `IMP-${i}`,
  product_name: `Imported Shoe ${i}`,
  brand: i % 2 ? 'Nike' : 'Adidas',
  category: 'sneakers',
  size: '40-42',
  color: i % 3 ? 'Black' : 'White',
  condition: '9/10',
  grade: 'A-grade',
  purchase_price: '2000',
  selling_price: `Rs. ${(3000 + i).toLocaleString('en-US')}`,
  wholesale_price: String(2500 + i),
  available_quantity: String(i % 5),
  product_images: `https://cdn.example.com/shoes/${i}.jpg | https://cdn.example.com/shoes/${i}-b.jpg`,
  sales_category: ['Retail', 'Wholesale', 'Both'][i % 3],
  ...extra,
});

describe('TEST_A bulk CSV import', () => {
  test('500 products import in chunks and every record is stored correctly', async () => {
    const rows = Array.from({ length: 500 }, (_, i) => row(i + 1));
    const started = Date.now();
    const summary = { created: 0, updated: 0, skipped: 0, failed: 0 };
    for (let i = 0; i < rows.length; i += 250) {
      const r = await api('POST', '/api/inventory/import', { rows: rows.slice(i, i + 250), mode: 'skip', default_sales_category: 'both' });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      for (const k of Object.keys(summary)) summary[k] += r.data.summary[k];
    }
    assert.deepEqual(summary, { created: 500, updated: 0, skipped: 0, failed: 0 });
    assert.ok(Date.now() - started < 60000, 'import finished in under a minute');

    const { rows: [{ n }] } = await t.pool.query('select count(*)::int as n from products');
    assert.equal(n, 500);
    const { rows: [{ imgs }] } = await t.pool.query('select count(*)::int as imgs from product_images');
    assert.equal(imgs, 1000);
    const { rows: [p] } = await t.pool.query(`select * from products where sku = 'IMP-7'`);
    assert.equal(p.name, 'Imported Shoe 7');
    assert.equal(p.brand, 'Nike');
    assert.deepEqual(p.sizes, ['40', '41', '42']);
    assert.equal(Number(p.price), 3007);
    assert.equal(Number(p.wholesale_price), 2507);
    assert.equal(Number(p.purchase_price), 2000);
    assert.equal(p.quantity, 2);
    assert.equal(p.color, 'Black');
    assert.equal(p.condition_notes, '9/10');
    assert.equal(p.is_retail, false, 'row 7 is Wholesale (7 % 3 = 1)');
    assert.equal(p.is_wholesale, true);
  });

  test('rows without a SKU get automatic product IDs', async () => {
    const r = await api('POST', '/api/inventory/import', { rows: [
      { product_name: 'Loafer One', selling_price: '4000', available_quantity: '1' },
      { product_name: 'Loafer Two', selling_price: '4100', available_quantity: '1' },
    ] });
    assert.equal(r.data.summary.created, 2);
    const skus = r.data.results.map((x) => x.sku);
    assert.match(skus[0], /^RV-\d+$/);
    assert.notEqual(skus[0], skus[1]);
  });

  test('template and export are downloadable CSV and survive a round trip', async () => {
    const tpl = await api.raw('GET', '/api/inventory/template.csv?category=wholesale');
    assert.equal(tpl.status, 200);
    assert.match(tpl.headers.get('content-type'), /text\/csv/);
    const bytes = Buffer.from(await tpl.arrayBuffer());
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM so Excel shows Urdu correctly');
    const tplText = bytes.toString('utf8');
    assert.match(tplText, /^\uFEFFproduct_id,sku,product_name,brand/);
    assert.match(tplText, /Wholesale/);

    await api('POST', '/api/inventory/import', { rows: [row(1, { product_description: '=HYPERLINK("http://evil")', tags: 'nike, white' })] });
    const exp = await api.raw('GET', '/api/inventory/export.csv');
    const csv = await exp.text();
    const lines = csv.trim().split('\r\n');
    assert.equal(lines.length, 2);
    assert.match(lines[1], /'=HYPERLINK/, 'formula cells are neutralised');
    assert.match(lines[1], /https:\/\/cdn\.example\.com\/shoes\/1\.jpg \| https:\/\/cdn\.example\.com\/shoes\/1-b\.jpg/);

    // Re-import the export in update mode: nothing duplicated, the apostrophe is stripped again.
    const headers = lines[0].replace(/^\uFEFF/, '').split(',');
    const cells = lines[1].match(/("([^"]|"")*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"'));
    const record = Object.fromEntries(headers.map((h, i) => [h, cells[i]]));
    const r = await api('POST', '/api/inventory/import', { rows: [record], mode: 'update' });
    assert.equal(r.data.summary.updated, 1);
    const { rows: [p] } = await t.pool.query('select description, tags from products');
    assert.equal(p.description, '=HYPERLINK("http://evil")');
    const { rows: [{ n }] } = await t.pool.query('select count(*)::int as n from product_images');
    assert.equal(n, 2, 'images were not attached twice');
  });
});

describe('TEST_F retail / wholesale separation', () => {
  test('separate retail and wholesale imports land in the right inventory with the right prices', async () => {
    await api('POST', '/api/inventory/import', { default_sales_category: 'retail', rows: [
      { sku: 'R-1', product_name: 'Retail Runner', selling_price: '6500', available_quantity: '2' },
      { sku: 'R-2', product_name: 'Retail Boot', selling_price: '8000', available_quantity: '1' },
    ] });
    await api('POST', '/api/inventory/import', { default_sales_category: 'wholesale', rows: [
      { sku: 'W-1', product_name: 'Bulk Joggers Lot', wholesale_price: '2200', wholesale_min_qty: '20', available_quantity: '120' },
    ] });
    await api('POST', '/api/inventory/import', { rows: [
      { sku: 'B-1', product_name: 'Both Ways Sneaker', selling_price: '5000', wholesale_price: '3800', available_quantity: '30', sales_category: 'Both' },
    ] });

    const list = async (q) => (await api('GET', `/api/products${q}`)).data.items.map((p) => p.sku).sort();
    assert.deepEqual(await list('?sales_category=retail_only'), ['R-1', 'R-2']);
    assert.deepEqual(await list('?sales_category=wholesale_only'), ['W-1']);
    assert.deepEqual(await list('?sales_category=both'), ['B-1']);
    assert.deepEqual(await list('?purpose=retail'), ['B-1', 'R-1', 'R-2']);
    assert.deepEqual(await list('?purpose=wholesale'), ['B-1', 'W-1']);

    const stats = (await api('GET', '/api/inventory/stats')).data;
    assert.equal(stats.retail, 3);
    assert.equal(stats.wholesale, 2);
    assert.equal(stats.both, 1);

    const { rows: [w] } = await t.pool.query(`select * from products where sku = 'W-1'`);
    assert.equal(w.is_retail, false);
    assert.equal(Number(w.wholesale_price), 2200);
    assert.equal(w.wholesale_min_qty, 20);

    // Wholesale prices stay hidden from retail customers; cost price never reaches the AI.
    const { productForAI, getProductBySku } = await import('../src/services/products.js');
    const both = await getProductBySku('B-1');
    assert.equal(productForAI(both).wholesale_price_pkr, null);
    assert.match(productForAI(both).wholesale_note, /wholesale buyers/);
    assert.equal(productForAI(both, { audience: 'wholesale' }).wholesale_price_pkr, 3800);
    assert.ok(!('purchase_price' in productForAI(both, { audience: 'wholesale' })));
  });

  test('bulk edit moves products between retail and wholesale', async () => {
    await api('POST', '/api/inventory/import', { default_sales_category: 'retail', rows: [row(1), row(2), row(3)].map((r) => ({ ...r, sales_category: '' })) });
    const ids = (await api('GET', '/api/inventory/ids?purpose=retail')).data.ids;
    assert.equal(ids.length, 3);
    const r = await api('POST', '/api/inventory/bulk', { action: 'update', ids: ids.slice(0, 2), patch: { sales_category: 'wholesale', quantity: 50 } });
    assert.equal(r.data.updated, 2);
    const { rows } = await t.pool.query('select is_retail, is_wholesale, quantity from products where id = any($1)', [ids.slice(0, 2)]);
    assert.ok(rows.every((p) => !p.is_retail && p.is_wholesale && p.quantity === 50));
  });
});

describe('TEST_G import validation and safe deletes', () => {
  test('preview flags duplicates, existing SKUs, bad values and missing names without writing', async () => {
    await api('POST', '/api/inventory/import', { rows: [row(1)] });
    const r = await api('POST', '/api/inventory/import/validate', { mode: 'skip', rows: [
      row(1),
      row(2),
      row(2),
      row(3, { selling_price: 'abc' }),
      row(4, { product_images: 'http://insecure.example.com/a.jpg' }),
      row(5, { product_name: '' }),
      row(6, { sales_category: 'sometimes' }),
      row(7, { product_images: 'https://cdn.example.com/x.webp' }),
    ] });
    assert.equal(r.status, 200);
    const s = r.data.results.map((x) => x.status);
    assert.deepEqual(s, ['skip', 'new', 'duplicate', 'invalid', 'invalid', 'invalid', 'invalid', 'new']);
    const errs = r.data.results.map((x) => x.errors.join(' '));
    assert.match(errs[2], /repeated in this file/);
    assert.match(errs[3], /selling_price: "abc"/);
    assert.match(errs[4], /https:\/\//);
    assert.match(errs[5], /product_name is required/);
    assert.match(errs[6], /Retail, Wholesale or Both/);
    assert.match(r.data.results[7].warnings.join(' '), /JPEG\/PNG/);
    const { rows: [{ n }] } = await t.pool.query('select count(*)::int as n from products');
    assert.equal(n, 1, 'validation writes nothing');
  });

  test('existing products are never overwritten unless update mode is chosen, and empty cells keep values', async () => {
    await api('POST', '/api/inventory/import', { rows: [row(1)] });
    let r = await api('POST', '/api/inventory/import', { rows: [row(1, { selling_price: '9999' })] });
    assert.deepEqual(r.data.summary, { created: 0, updated: 0, skipped: 1, failed: 0 });
    let { rows: [p] } = await t.pool.query('select price, color from products');
    assert.equal(Number(p.price), 3001);

    r = await api('POST', '/api/inventory/import', { mode: 'update', rows: [{ sku: 'imp-1', selling_price: '9999', color: '' }] });
    assert.equal(r.data.summary.updated, 1);
    ({ rows: [p] } = await t.pool.query('select price, color from products'));
    assert.equal(Number(p.price), 9999);
    assert.equal(p.color, 'Black', 'an empty cell does not erase the colour');
  });

  test('a bad row fails alone; the rest of the chunk still imports', async () => {
    const r = await api('POST', '/api/inventory/import', { rows: [row(1), row(2, { available_quantity: '-3' }), row(3)] });
    assert.deepEqual(r.data.summary, { created: 2, updated: 0, skipped: 0, failed: 1 });
    assert.equal(r.data.results[1].status, 'failed');
    assert.match(r.data.results[1].error, /available_quantity/);
  });

  test('oversized requests are refused', async () => {
    const r = await api('POST', '/api/inventory/import', { rows: Array.from({ length: 251 }, (_, i) => row(i)) });
    assert.equal(r.status, 400);
  });

  test('bulk delete needs the typed confirmation and archives products that have orders', async () => {
    await api('POST', '/api/inventory/import', { rows: [row(1), row(2)] });
    const { rows: prods } = await t.pool.query('select id, sku from products order by id');
    const ids = prods.map((p) => Number(p.id));
    // Give the first product an order so it must be kept.
    const { rows: [c] } = await t.pool.query(`insert into customers (account_id, wa_id) values (1, '923001112233') returning id`);
    const { rows: [conv] } = await t.pool.query('insert into conversations (customer_id, account_id) values ($1, 1) returning id', [c.id]);
    const { rows: [o] } = await t.pool.query(
      `insert into orders (account_id, order_number, customer_id, conversation_id, customer_name, phone, address, city, payment_method, subtotal, total)
       values (1, 'RV-ORD-1', $1, $2, 'Ali', '923001112233', 'Street 1', 'Lahore', 'cod', 3001, 3001) returning id`, [c.id, conv.id]);
    await t.pool.query(`insert into order_items (order_id, product_id, sku, product_name, unit_price, quantity, line_total)
       values ($1, $2, 'IMP-1', 'Imported Shoe 1', 3001, 1, 3001)`, [o.id, ids[0]]);

    let r = await api('POST', '/api/inventory/bulk', { action: 'delete', ids });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /DELETE/);
    r = await api('POST', '/api/inventory/bulk', { action: 'delete', ids, confirm: 'DELETE' });
    assert.deepEqual(r.data, { deleted: 1, archived: 1 });
    const { rows } = await t.pool.query('select sku, active from products');
    assert.deepEqual(rows, [{ sku: 'IMP-1', active: false }]);
    const archived = await api('GET', '/api/products?view=archived');
    assert.equal(archived.data.items.length, 1);
  });

  test('video upload explains the missing Cloudinary setup instead of failing silently', async () => {
    const created = await api('POST', '/api/products', { sku: 'V-1', name: 'Video Shoe', quantity: 1 });
    const r = await api('POST', `/api/products/${created.data.id}/videos/sign`, {});
    assert.equal(r.status, 400);
    assert.match(r.data.error, /CLOUDINARY_CLOUD_NAME/);
  });
});
