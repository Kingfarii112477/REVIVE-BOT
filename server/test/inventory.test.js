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

describe('sorting the inventory', () => {
  test('by size, age, name, brand and price, over the whole stock and with filters', async () => {
    await t.pool.query(`insert into products (sku, name, brand, gender, sizes, price, wholesale_price, is_wholesale, quantity, created_at, updated_at) values
      ('S-44', 'delta', 'Nike', 'men', '{44}', 9000, 2000, true, 1, now() - interval '4 days', now() - interval '1 day'),
      ('S-UK7', 'Alpha', 'adidas', null, '{"UK 7"}', 5000, null, false, 1, now() - interval '3 days', now() - interval '9 days'),
      ('S-W', 'Charlie', 'Brooks', 'women', '{"UK 7"}', 7000, null, false, 0, now() - interval '2 days', now() - interval '3 days'),
      ('S-US', 'bravo', null, 'men', '{"US 10.5"}', null, 6000, true, 1, now() - interval '1 day', now() - interval '4 days'),
      ('S-NONE', 'Echo', '', 'men', '{}', 1000, null, false, 1, now() - interval '5 days', now() - interval '5 days'),
      ('S-TWO', 'Foxtrot', 'Puma', 'men', '{41,46}', 3000, 4000, true, 1, now() - interval '6 days', now() - interval '6 days')`);
    const order = async (query) => (await api('GET', `/api/products?${query}`)).data.items.map((p) => p.sku.slice(2)).join(' ');
    assert.equal(await order('sort=size'), 'W UK7 TWO 44 US NONE', 'UK 7 is EUR 40 for women and 40.5 for men');
    assert.equal(await order('sort=size_desc'), 'TWO US 44 UK7 W NONE');
    assert.equal(await order('sort=newest'), 'US W UK7 44 NONE TWO');
    assert.equal(await order('sort=oldest'), 'TWO NONE 44 UK7 W US');
    assert.equal(await order('sort=name'), 'UK7 US W 44 NONE TWO');
    assert.equal(await order('sort=name_desc'), 'TWO NONE 44 W US UK7');
    assert.equal(await order('sort=brand'), 'UK7 W 44 TWO US NONE', 'pairs without a brand last');
    assert.equal(await order('sort=price'), 'NONE TWO UK7 US W 44');
    assert.equal(await order('sort=price_desc&purpose=wholesale'), 'US TWO 44', 'wholesale prices in the wholesale view');
    assert.equal(await order('sort=size&stock_status=available&limit=2&offset=1'), 'TWO 44', 'pages follow the same order');
    assert.equal(await order('sort=price&q=charlie'), 'W');
    for (const query of ['', 'sort=', 'sort=price;drop', 'sort=constructor']) assert.equal(await order(query), '44 W US NONE TWO UK7', `last changed first: ${query}`);
    const csv = await (await api.raw('GET', '/api/inventory/export.csv?sort=size')).text();
    assert.ok(csv.indexOf('S-W') > 0 && csv.indexOf('S-W') < csv.indexOf('S-44'), 'the export has the same order');
  });
});

describe('sharing a product', () => {
  test('text and photos of a product, without wholesale prices; photos come through our own address', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const { rows: [p] } = await t.pool.query(`insert into products (sku, name, brand, model, gender, sizes, price, wholesale_price, purchase_price, is_wholesale, quantity, condition_grade, description)
      values ('SH-1', 'Pegasus', 'Nike', 'Pegasus 40', 'men', '{44}', 6499, 4321, 1234, true, 1, 'A',
        'Everyday running shoe. Colour: Black. Size: EUR 44 / UK 9 / 28.5 cm. Condition: pre-loved, imported. Only 1 pair available.') returning id`);
    const { rows: imgs } = await t.pool.query(`insert into product_images (product_id, url, position, excluded) values
      ($1, 'https://lh3.googleusercontent.com/d/abc_1', 0, false), ($1, 'https://img.example/2.jpg', 1, true) returning id`, [p.id]);
    const { status, data } = await api('GET', `/api/products/${p.id}/share`);
    assert.equal(status, 200);
    assert.match(data.text, /^👟 Nike Pegasus 40\n📏 Size: EUR 44 = UK 9 = 28\.5 cm\n💰 Price: PKR 6,499\n📦 Condition: A\n\nEveryday running shoe\. Colour: Black\. Condition: pre-loved, imported\.\n\n🆔 Product ID: SH-1\n🛒 Order: http\S+\/shop\/#\/p\/SH-1$/);
    assert.ok(!/4,?321|1,?234/.test(JSON.stringify(data)), 'no wholesale or purchase price');
    assert.deepEqual(data.photos.map((x) => x.id), [Number(imgs[0].id)], 'photos marked "do not send" are left out');
    assert.deepEqual(data.notes, []);

    const real = globalThis.fetch;
    let asked;
    globalThis.fetch = (url, o) => (String(url).startsWith('https://lh3.') ? (asked = String(url), Promise.resolve(new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }))) : real(url, o));
    try {
      const file = await api.raw('GET', `/api/products/${p.id}/images/${imgs[0].id}/file`);
      assert.equal(file.headers.get('content-type'), 'image/jpeg');
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), jpeg);
      assert.equal(asked, 'https://lh3.googleusercontent.com/d/abc_1=w1600');
    } finally { globalThis.fetch = real; }
    assert.equal((await api.raw('GET', `/api/products/${Number(p.id) + 1}/images/${imgs[0].id}/file`)).status, 404, 'only photos of that product');
    assert.equal((await fetch(`${t.base}/api/products/${p.id}/share`)).status, 401);

    await t.pool.query(`update products set quantity = 0, price = null where id = $1`, [p.id]);
    const sold = (await api('GET', `/api/products/${p.id}/share`)).data;
    assert.ok(!/Price|Order:/.test(sold.text));
    assert.equal(sold.notes.length, 2);
  });

  test('several pairs at once: one text and the photos in the same order, ten pairs per message', async () => {
    const make = async (sku, set = {}) => {
      const v = { price: 6000, quantity: 1, active: true, photos: 3, ...set };
      const { rows: [p] } = await t.pool.query(`insert into products (sku, name, brand, model, gender, sizes, price, wholesale_price, purchase_price, is_wholesale, quantity, active)
        values ($1, 'Nike ' || $1, 'Nike', $1, 'men', '{44}', $2, 4321, 1234, true, $3, $4) returning id::int`, [sku, v.price, v.quantity, v.active]);
      for (let i = 0; i < v.photos; i++) await t.pool.query('insert into product_images (product_id, url, position) values ($1, $2, $3)', [p.id, `https://img.example/${sku}-${i}.jpg`, i]);
      return p.id;
    };
    const share = (ids) => api('GET', `/api/inventory/share?ids=${ids.join(',')}`);
    const [a, b, c] = [await make('MS-A'), await make('MS-B', { price: 7500 }), await make('MS-C', { photos: 0, price: null })];
    const { status, data } = await share([b, a, c]);
    assert.equal(status, 200, JSON.stringify(data));
    assert.equal(data.groups.length, 1);
    const [g] = data.groups;
    assert.match(g.text, /1\) Nike MS-B\n📏 Size: EUR 44 = UK 9\.5 = US 10 = 28 cm\n💰 PKR 7,500 \| 🆔 MS-B\n\n2\) Nike MS-A\n[^\n]+\n💰 PKR 6,000 \| 🆔 MS-A\n\n3\) Nike MS-C\n[^\n]+\n🆔 MS-C\n\n🛒 Order: http\S+\/shop\/$/);
    assert.ok(!/4,?321|1,?234/.test(JSON.stringify(data)), 'no wholesale or purchase price');
    assert.deepEqual(g.photos.map((x) => x.product_id), [b, b, b, a, a, a], 'in the order of the text');
    assert.ok(g.photos.every((x) => x.id && x.url && x.sku));
    assert.match(data.notes.join(' '), /MS-C/);

    // Sold and hidden pairs are never offered, and the owner sees which ones were left out.
    const [sold, hidden] = [await make('MS-SOLD', { quantity: 0 }), await make('MS-HID', { active: false })];
    const some = (await share([sold, a, hidden])).data;
    assert.ok(!/SOLD|HID/.test(JSON.stringify(some.groups)));
    assert.match(some.notes.join(' '), /MS-SOLD, MS-HID/);
    assert.equal((await share([sold])).status, 400);

    // A phone takes at most ten photos at a time.
    const many = [];
    for (let i = 0; i < 12; i++) many.push(await make(`MS-${i}`));
    const { groups } = (await share(many)).data;
    assert.deepEqual(groups.map((x) => new Set(x.photos.map((y) => y.product_id)).size), [10, 2]);
    assert.ok(groups.every((x) => x.photos.length <= 10));
    assert.match(groups[1].text, /11\) Nike MS-10\n/, 'the numbers go on in the second message');
    assert.equal((await share(Array.from({ length: 31 }, (_, i) => i + 1))).status, 400);
    assert.equal((await share(['x'])).status, 400);
    assert.equal((await fetch(`${t.base}/api/inventory/share?ids=${a}`)).status, 401);
  });
});
