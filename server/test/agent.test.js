import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { call, lastToolResponse, say, setupApp } from './helpers.js';

let t;
before(async () => { t = await setupApp(); });
after(async () => { await t.close(); });

const CUSTOMER = '923001234567';

async function seedProducts() {
  await t.pool.query(`
    insert into products (sku, name, brand, category, gender, sizes, condition_grade, price, quantity, is_retail, is_wholesale, wholesale_price, wholesale_min_qty)
    values ('RV-101', 'Nike Air Max 90 White', 'Nike', 'sneakers', 'men', '{42}', 'A-grade', 5500, 1, true, false, null, null),
           ('RV-102', 'Adidas Ultraboost Black', 'Adidas', 'sneakers', 'men', '{41,42,43}', 'A+ grade', 7500, 3, true, false, null, null),
           ('RV-103', 'Clarks Formal Loafer', 'Clarks', 'formal', 'men', '{42}', 'A-grade', null, 2, true, false, null, null),
           ('BULK-1', 'Mixed Branded Joggers Lot', null, 'joggers', 'unisex', '{39,40,41,42,43,44}', 'A-grade', null, 200, false, true, 2200, 20)`);
  await t.pool.query(`insert into product_images (product_id, url, position) values
    (1, 'https://res.cloudinary.com/demo/rv101-a.jpg', 0), (1, 'https://res.cloudinary.com/demo/rv101-b.jpg', 1),
    (2, 'https://res.cloudinary.com/demo/rv102.jpg', 0)`);
}

beforeEach(async () => {
  await t.reset();
  await seedProducts();
  // Existing chat so the welcome message is not part of these flows.
  await t.sendWebhook(t.text(CUSTOMER, 'hi'));
  t.mocks.graph.sent.length = 0;
});

describe('AI sales agent', () => {
  test('searches the real inventory, sends real photos, and replies in the customer language', async () => {
    t.mocks.gemini.script.push(
      call('search_products', { category: 'sneakers', size: '42', max_price: 6000, purpose: 'retail' }),
      (body) => {
        // The tool result handed to Gemini must contain only real, matching stock.
        const res = body.contents.at(-1).parts[0].functionResponse.response;
        assert.equal(res.results.length, 1);
        assert.equal(res.results[0].product_id, 'RV-101');
        assert.equal(res.results[0].retail_price_pkr, 5500);
        return call('send_product_photos', { product_ids: ['RV-101'] });
      },
      say('Ye pair aap ke size 42 mein available hai 👟 Pasand aya?'),
    );
    await t.sendWebhook(t.text(CUSTOMER, 'mujhe 42 size ke sneakers chahiye 6000 tak'));

    assert.equal(t.mocks.gemini.requests.length, 3);
    const first = t.mocks.gemini.requests[0];
    assert.match(first.url, /models\/gemini-test:generateContent/);
    assert.equal(first.key, 'test-gemini-key');
    assert.ok(first.body.systemInstruction.parts[0].text.includes('NEVER invent products'));
    assert.ok(first.body.tools[0].functionDeclarations.some((f) => f.name === 'create_order_draft'));
    // History includes the welcome message as a model turn and the customer text as a user turn.
    assert.equal(first.body.contents.at(-1).role, 'user');
    assert.match(first.body.contents.at(-1).parts.at(-1).text, /6000 tak/);

    const [img, txt] = t.mocks.graph.sent;
    assert.equal(img.type, 'image');
    assert.equal(img.image.link, 'https://res.cloudinary.com/demo/rv101-a.jpg');
    assert.match(img.image.caption, /ID: RV-101/);
    assert.match(img.image.caption, /Rs\. 5,500/);
    assert.match(img.image.caption, /Only 1 left/);
    assert.equal(txt.text.body, 'Ye pair aap ke size 42 mein available hai 👟 Pasand aya?');

    const { rows } = await t.pool.query(`select sender, type, status from messages where direction = 'outbound' order by id`);
    assert.deepEqual(rows.slice(-2).map((r) => [r.sender, r.type, r.status]), [['ai', 'image', 'sent'], ['ai', 'text', 'sent']]);
  });

  test('never offers out-of-stock or unpriced items as priced, and reports no matches honestly', async () => {
    t.mocks.gemini.script.push(call('search_products', { category: 'boots', size: '45' }), say('Filhal 45 size boots available nahi hain.'));
    await t.sendWebhook(t.text(CUSTOMER, '45 size boots?'));
    assert.deepEqual(lastToolResponse(t.mocks.gemini, 'search_products').results, []);

    t.mocks.gemini.script.push(call('get_product_details', { product_id: 'RV-103' }), say('Price team confirm karegi.'));
    await t.sendWebhook(t.text(CUSTOMER, 'RV-103 ki price?'));
    const p = lastToolResponse(t.mocks.gemini, 'get_product_details').product;
    assert.equal(p.retail_price_pkr, null);
    assert.match(p.price_note, /team will confirm/);
  });

  test('full order: collect details → draft with buttons → customer taps Confirm → stock deducted', async () => {
    const orderArgs = {
      items: [{ product_id: 'rv-102', size: '43', quantity: 1 }],
      customer_name: 'Ali Khan', phone: '0300-1234567', address: 'House 12, Street 4, DHA Phase 5', city: 'Lahore', payment_method: 'cod',
    };
    t.mocks.gemini.script.push(call('save_customer_details', { name: 'Ali Khan', city: 'Lahore', customer_type: 'retail', language: 'roman_urdu' }),
      call('create_order_draft', orderArgs), say(''));
    await t.sendWebhook(t.text(CUSTOMER, 'Ali Khan, House 12 Street 4 DHA Phase 5 Lahore, 03001234567, COD, RV-102 size 43'));

    const { rows: [order] } = await t.pool.query('select * from orders');
    assert.equal(order.order_number, 'RV-1001');
    assert.equal(order.status, 'pending_confirmation');
    assert.equal(order.phone, '923001234567');
    assert.equal(order.total, 7500);
    const summary = t.mocks.graph.sent.at(-1);
    assert.equal(summary.type, 'interactive');
    assert.match(summary.interactive.body.text, /Order summary RV-1001/);
    assert.match(summary.interactive.body.text, /Size 43/);
    assert.equal(summary.interactive.action.buttons[0].reply.id, 'confirm_order:RV-1001');
    let { rows: [prod] } = await t.pool.query(`select quantity from products where sku = 'RV-102'`);
    assert.equal(prod.quantity, 3, 'no stock deducted before confirmation');
    const { rows: [cust] } = await t.pool.query('select * from customers');
    assert.equal(cust.language, 'roman_urdu');
    assert.ok(cust.tags.includes('retail'));

    // Customer taps the Confirm button: handled deterministically, without the AI.
    const geminiCalls = t.mocks.gemini.requests.length;
    await t.sendWebhook(t.inbound(CUSTOMER, {
      type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'confirm_order:RV-1001', title: '✅ Confirm order' } },
    }));
    assert.equal(t.mocks.gemini.requests.length, geminiCalls);
    const { rows: [o2] } = await t.pool.query('select * from orders');
    assert.equal(o2.status, 'confirmed');
    assert.equal(o2.payment_status, 'unpaid');
    assert.ok(o2.confirmed_at);
    ({ rows: [prod] } = await t.pool.query(`select quantity from products where sku = 'RV-102'`));
    assert.equal(prod.quantity, 2);
    assert.match(t.mocks.graph.sent.at(-1).text.body, /RV-1001\* is confirmed/);
    const { rows: notes } = await t.pool.query(`select type from admin_notifications`);
    assert.ok(notes.some((n) => n.type === 'order_confirmed'));

    // Tapping again does not double-deduct.
    await t.sendWebhook(t.inbound(CUSTOMER, {
      type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'confirm_order:RV-1001', title: '✅ Confirm order' } },
    }));
    ({ rows: [prod] } = await t.pool.query(`select quantity from products where sku = 'RV-102'`));
    assert.equal(prod.quantity, 2);
  });

  test('order validation errors go back to the AI instead of creating bad orders', async () => {
    t.mocks.gemini.script.push(
      call('create_order_draft', {
        items: [{ product_id: 'RV-101', size: '44', quantity: 1 }], customer_name: 'Sara', phone: '03011234567',
        address: 'Flat 3, Gulberg III', city: 'Lahore', payment_method: 'cod',
      }),
      say('Maazrat, RV-101 sirf size 42 mein hai.'),
    );
    await t.sendWebhook(t.text(CUSTOMER, 'RV-101 size 44 order kar dein'));
    const r = lastToolResponse(t.mocks.gemini, 'create_order_draft');
    assert.equal(r.code, 'size_unavailable');
    const { rows } = await t.pool.query('select count(*)::int as n from orders');
    assert.equal(rows[0].n, 0);

    t.mocks.gemini.script.push(
      call('create_order_draft', {
        items: [{ product_id: 'RV-103', size: '42', quantity: 1 }], customer_name: 'Sara', phone: '03011234567',
        address: 'Flat 3, Gulberg III', city: 'Lahore', payment_method: 'cod',
      }),
      say('Is item ki price team confirm karegi.'),
    );
    await t.sendWebhook(t.text(CUSTOMER, 'RV-103 order'));
    assert.equal(lastToolResponse(t.mocks.gemini, 'create_order_draft').code, 'price_missing');
  });

  test('AI confirm_order (customer typed "haan") with bank transfer shares configured bank details', async () => {
    const api = await t.login();
    const r = await api('PATCH', '/api/settings', { bank_details: 'Meezan Bank · REVIVE PK · 0123-456789' });
    assert.equal(r.status, 200);
    t.mocks.gemini.script.push(
      call('create_order_draft', {
        items: [{ product_id: 'RV-101', quantity: 1 }], customer_name: 'Bilal', phone: '923001234567',
        address: 'Shop 5, Saddar Bazaar', city: 'Karachi', payment_method: 'bank_transfer',
      }),
      say(''),
    );
    await t.sendWebhook(t.text(CUSTOMER, 'order RV-101 bank transfer'));
    t.mocks.gemini.script.push(call('confirm_order', { order_number: 'RV-1001' }), say(''));
    await t.sendWebhook(t.text(CUSTOMER, 'haan confirm'));
    const { rows: [o] } = await t.pool.query('select status, payment_status from orders');
    assert.equal(o.status, 'confirmed');
    assert.equal(o.payment_status, 'unpaid', 'never marked paid by the AI');
    assert.match(t.mocks.graph.sent.at(-1).text.body, /Meezan Bank/);
    const { rows: [p] } = await t.pool.query(`select quantity, stock_status from products where sku = 'RV-101'`);
    assert.equal(p.quantity, 0);
    assert.equal(p.stock_status, 'out_of_stock');
  });

  test('wholesale lead is captured, customer tagged, admin notified', async () => {
    t.mocks.gemini.script.push(
      call('search_products', { purpose: 'wholesale' }),
      call('create_wholesale_lead', { business_name: 'Shoe Point', contact_name: 'Usman', city: 'Faisalabad', approx_quantity: 50, categories: 'joggers', contact_number: '03111234567' }),
      say('Shukriya Usman bhai! Team aap se wholesale rates ke liye rabta karegi.'),
    );
    await t.sendWebhook(t.text(CUSTOMER, 'wholesale mein 50 joggers chahiye shop ke liye'));
    const ws = t.mocks.gemini.requests[1].body.contents.at(-1).parts[0].functionResponse.response;
    assert.equal(ws.results[0].product_id, 'BULK-1');
    assert.equal(ws.results[0].wholesale_price_pkr, 2200);
    const { rows: [lead] } = await t.pool.query('select * from wholesale_leads');
    assert.equal(lead.business_name, 'Shoe Point');
    assert.equal(lead.approx_quantity, 50);
    const { rows: [c] } = await t.pool.query('select customer_type, tags from customers');
    assert.equal(c.customer_type, 'wholesale');
    assert.ok(c.tags.includes('wholesale'));
    const { rows: n } = await t.pool.query(`select * from admin_notifications where type = 'wholesale_lead'`);
    assert.equal(n.length, 1);
  });

  test('customer photos are downloaded from WhatsApp and shown to Gemini', async () => {
    t.mocks.gemini.script.push(say('Ye white sneaker lag raha hai. Main similar stock check karta hoon.'));
    await t.sendWebhook(t.inbound(CUSTOMER, { type: 'image', image: { id: 'media-77', mime_type: 'image/jpeg', caption: 'ye wala hai?' } }));
    const parts = t.mocks.gemini.requests[0].body.contents.at(-1).parts;
    assert.match(parts[0].text, /Customer sent a photo.*ye wala hai/);
    assert.equal(parts[1].inlineData.mimeType, 'image/jpeg');
    assert.equal(Buffer.from(parts[1].inlineData.data, 'base64').toString(), 'fake-jpeg-bytes');
  });

  test('Markdown from the model is converted to WhatsApp formatting', async () => {
    t.mocks.gemini.script.push(say('**Nike Air Max 90**\n- Size: 42\n- Price: Rs. 5,500'));
    await t.sendWebhook(t.text(CUSTOMER, 'details?'));
    assert.equal(t.mocks.graph.sent.at(-1).text.body, '*Nike Air Max 90*\n• Size: 42\n• Price: Rs. 5,500');
  });

  test('a burst of messages produces a single AI turn that sees all of them', async () => {
    t.mocks.gemini.script.push(say('Ji bilkul! Size bata dein?'));
    const p1 = t.text(CUSTOMER, 'sneakers');
    const p2 = t.text(CUSTOMER, 'white color');
    p1.entry[0].changes[0].value.messages.push(p2.entry[0].changes[0].value.messages[0]);
    await t.sendWebhook(p1);
    assert.equal(t.mocks.gemini.requests.length, 1);
    const lastUser = t.mocks.gemini.requests[0].body.contents.at(-1);
    assert.deepEqual(lastUser.parts.map((p) => p.text), ['sneakers', 'white color']);
  });
});
