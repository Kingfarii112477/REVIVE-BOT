import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { call, lastToolResponse, say, setupApp } from './helpers.js';
import { button, configurePayment, PAYMENT } from './flow.js';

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
    const tools = first.body.tools[0].functionDeclarations.map((f) => f.name);
    for (const name of ['update_order', 'accept_payment_terms', 'submit_payment_reference', 'send_order_summary', 'confirm_order', 'match_product_photo']) {
      assert.ok(tools.includes(name), name);
    }
    assert.ok(!tools.includes('create_order_draft'));
    // The payment account is never put in the AI's instructions; the system sends it.
    assert.ok(!first.body.systemInstruction.parts[0].text.includes('03450000001'));
    // History includes the welcome message as a model turn and the customer text as a user turn.
    assert.equal(first.body.contents.at(-1).role, 'user');
    assert.match(first.body.contents.at(-1).parts.at(-1).text, /6000 tak/);

    // One product: all its own photos, the first with the PRODUCT SPOTLIGHT caption.
    const [img, img2, txt] = t.mocks.graph.sent;
    assert.equal(img.type, 'image');
    assert.equal(img.image.link, 'https://res.cloudinary.com/demo/rv101-a.jpg');
    assert.match(img.image.caption, /REVIVE PK – PRODUCT SPOTLIGHT/);
    assert.match(img.image.caption, /🔥 \*Nike Air Max 90 White\*/);
    assert.match(img.image.caption, /📏 Size: 42/);
    assert.match(img.image.caption, /💰 Price: PKR 5,500/);
    assert.match(img.image.caption, /📦 Quality: A-grade/);
    assert.match(img.image.caption, /Product ID: RV-101/);
    assert.match(img.image.caption, /Only 1 left/);
    assert.match(img.image.caption, /Would you like to reserve this pair\?$/);
    assert.equal(img2.image.link, 'https://res.cloudinary.com/demo/rv101-b.jpg');
    assert.equal(img2.image.caption, undefined);
    assert.equal(txt.text.body, 'Ye pair aap ke size 42 mein available hai 👟 Pasand aya?');

    const { rows } = await t.pool.query(`select sender, type, status from messages where direction = 'outbound' order by id`);
    assert.deepEqual(rows.slice(-3).map((r) => [r.sender, r.type, r.status]), [['ai', 'image', 'sent'], ['ai', 'image', 'sent'], ['ai', 'text', 'sent']]);
    const { rows: [conv] } = await t.pool.query('select context from conversations');
    assert.equal(conv.context.selected_product.sku, 'RV-101', 'selected product kept in context');
    const { rows: act } = await t.pool.query(`select type, ok, value from activity_events where type = 'photos_sent'`);
    assert.deepEqual(act.map((a) => [a.ok, Number(a.value)]), [[true, 2]]);
  });

  test('products shown earlier stay in front of the AI with their current facts, flaws included', async () => {
    await t.pool.query(`update products set condition_notes = 'Small scuff on the left heel.' where sku = 'RV-101'`);
    t.mocks.gemini.script.push(call('search_products', { brand: 'Nike' }), say('Nike Air Max 90, PKR 5,500. Yeh pair dekhna chahenge?'));
    await t.sendWebhook(t.text(CUSTOMER, 'nike hai?'));
    await t.pool.query(`update products set price = 5200 where sku = 'RV-101'`);
    t.mocks.gemini.script.push((body) => {
      const system = body.systemInstruction.parts[0].text;
      const facts = system.split('# Products discussed in this chat')[1];
      assert.match(facts, /RV-101/);
      assert.match(facts, /Small scuff on the left heel/);
      assert.match(facts, /"retail_price_pkr":5200/);
      assert.doesNotMatch(facts.split('\n#')[0], /RV-102|purchase/);
      assert.match(system, /already asked: "Yeh pair dekhna chahenge\?"/);
      return say('A-grade, left heel par chota sa scuff hai.');
    });
    await t.sendWebhook(t.text(CUSTOMER, 'condition kaisi hai'));
    assert.equal(t.mocks.graph.sent.at(-1).text.body, 'A-grade, left heel par chota sa scuff hai.');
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

  test('order details are collected step by step; complete details send the payment terms automatically', async () => {
    const api = await t.login();
    await configurePayment(api);
    t.mocks.gemini.script.push(
      call('save_customer_details', { name: 'Ali Khan', city: 'Lahore', customer_type: 'retail', language: 'roman_urdu' }),
      call('update_order', { items: [{ product_id: 'rv-102', size: '43', quantity: 1 }], customer_name: 'Ali Khan' }),
      (body) => {
        const res = body.contents.at(-1).parts[0].functionResponse.response;
        assert.equal(res.order_number, 'ORD-1001');
        assert.equal(res.status, 'details_pending');
        assert.deepEqual(res.missing, ['contact number', 'complete address', 'city', 'province']);
        assert.equal(res.amounts.product_total_pkr, 7500);
        assert.equal(res.amounts.advance_delivery_charge_pkr, 520);
        return say('Ji Ali bhai! Contact number, poora address, city aur province bata dein.');
      },
    );
    await t.sendWebhook(t.text(CUSTOMER, 'RV-102 size 43 chahiye, naam Ali Khan'));
    let { rows: [order] } = await t.pool.query('select * from orders');
    assert.equal(order.status, 'details_pending');
    assert.equal(order.whatsapp_number, CUSTOMER, 'this chat is the WhatsApp number');
    assert.equal(t.mocks.graph.sent.at(-1).text.body, 'Ji Ali bhai! Contact number, poora address, city aur province bata dein.');

    // A wrong phone number and a too-short address are reported back, not saved.
    t.mocks.gemini.script.push(call('update_order', { contact_number: '12345', address: 'DHA' }), (body) => {
      const res = body.contents.at(-1).parts[0].functionResponse.response;
      assert.equal(res.problems.length, 2);
      assert.ok(res.problem_codes.includes('invalid_phone') && res.problem_codes.includes('invalid_address'));
      return say('Number 03XX-XXXXXXX format mein aur poora address likh dein.');
    });
    await t.sendWebhook(t.text(CUSTOMER, '12345, DHA'));
    ({ rows: [order] } = await t.pool.query('select * from orders'));
    assert.equal(order.phone, null);

    // Lahore → Punjab is inferred; all details valid → terms with I AGREE, written by the system (not the AI).
    t.mocks.gemini.script.push(call('update_order', { contact_number: '0300-1234567', address: 'House 12, Street 4, DHA Phase 5', city: 'lahore' }), say(''));
    await t.sendWebhook(t.text(CUSTOMER, '0300-1234567, House 12 Street 4 DHA Phase 5, Lahore'));
    ({ rows: [order] } = await t.pool.query('select * from orders'));
    assert.equal(order.status, 'payment_pending');
    assert.equal(order.province, 'Punjab');
    assert.equal(order.city, 'Lahore');
    assert.equal(order.phone, '923001234567');
    assert.equal(Number(order.total), 8020);
    assert.ok(order.terms_sent_at);
    const terms = t.mocks.graph.sent.at(-1);
    assert.equal(terms.type, 'interactive');
    assert.match(terms.interactive.body.text, /PKR 520/);
    assert.match(terms.interactive.body.text, /PKR 7,500/);
    assert.match(terms.interactive.body.text, /advance/i);
    assert.ok(!terms.interactive.body.text.includes(PAYMENT.payment_account_number), 'account sent only after agreement');
    assert.deepEqual(terms.interactive.action.buttons.map((b) => b.reply.id), ['agree_terms:ORD-1001', 'change_order:ORD-1001']);
    let { rows: [prod] } = await t.pool.query(`select quantity from products where sku = 'RV-102'`);
    assert.equal(prod.quantity, 3, 'no stock reserved before approval');
    const { rows: [cust] } = await t.pool.query('select * from customers');
    assert.equal(cust.language, 'roman_urdu');
    assert.equal(cust.province, 'Punjab');

    // Typed agreement → accept_payment_terms → the system sends the configured account.
    t.mocks.gemini.script.push(call('accept_payment_terms', { order_number: 'ORD-1001' }), say(''));
    await t.sendWebhook(t.text(CUSTOMER, 'theek hai agreed'));
    const details = t.mocks.graph.sent.at(-1).text.body;
    assert.match(details, /TEST ACCOUNT HOLDER/);
    assert.match(details, /03450000001/);
    assert.match(details, /PKR 520/);
    assert.match(details, /PIN, OTP/);
    ({ rows: [order] } = await t.pool.query('select * from orders'));
    assert.ok(order.payment_details_sent_at);
    const { rows: [pay] } = await t.pool.query('select * from payments');
    assert.equal(pay.status, 'awaiting_proof');
    assert.equal(Number(pay.expected_amount), 520);
    assert.equal(pay.account_snapshot.number, PAYMENT.payment_account_number);
    ({ rows: [prod] } = await t.pool.query(`select quantity from products where sku = 'RV-102'`));
    assert.equal(prod.quantity, 3);
  });

  test('inventory problems go back to the AI instead of creating bad orders', async () => {
    t.mocks.gemini.script.push(
      call('update_order', { items: [{ product_id: 'RV-101', size: '44', quantity: 1 }], customer_name: 'Sara Khan' }),
      say('Maazrat, RV-101 sirf size 42 mein hai.'),
    );
    await t.sendWebhook(t.text(CUSTOMER, 'RV-101 size 44 order kar dein'));
    const r = lastToolResponse(t.mocks.gemini, 'update_order');
    assert.ok(r.problem_codes.includes('size_unavailable'));
    assert.match(r.problems[0], /Available: 42/);
    let { rows: [o] } = await t.pool.query('select * from order_items');
    assert.equal(o, undefined, 'no item saved');

    t.mocks.gemini.script.push(call('update_order', { items: [{ product_id: 'RV-103', size: '42', quantity: 1 }] }), say('Is item ki price team confirm karegi.'));
    await t.sendWebhook(t.text(CUSTOMER, 'RV-103 order'));
    assert.ok(lastToolResponse(t.mocks.gemini, 'update_order').problem_codes.includes('price_missing'));
    t.mocks.gemini.script.push(call('update_order', { items: [{ product_id: 'RV-101', size: '42', quantity: 2 }] }), say('Sirf 1 pair hai.'));
    await t.sendWebhook(t.text(CUSTOMER, 'RV-101 do pair'));
    assert.ok(lastToolResponse(t.mocks.gemini, 'update_order').problem_codes.includes('insufficient_stock'));
    ({ rows: [o] } = await t.pool.query('select count(*)::int as n from order_items'));
    assert.equal(o.n, 0);
  });

  test('the AI cannot confirm an order or take a payment before verification', async () => {
    const api = await t.login();
    await configurePayment(api);
    t.mocks.gemini.script.push(call('update_order', {
      items: [{ product_id: 'RV-102', size: '42', quantity: 1 }], customer_name: 'Bilal Ahmed', contact_number: '03001234567',
      address: 'Shop 5, Saddar Bazaar, Main Road', city: 'Karachi',
    }), say(''));
    await t.sendWebhook(t.text(CUSTOMER, 'RV-102 size 42, Bilal Ahmed, 03001234567, Shop 5 Saddar Bazaar Main Road Karachi'));
    t.mocks.gemini.script.push(call('confirm_order', { order_number: 'ORD-1001' }), (body) => {
      assert.match(body.contents.at(-1).parts[0].functionResponse.response.error, /only after the payment is verified/);
      return say('Pehle payment verify hogi, phir summary aayegi.');
    });
    await t.sendWebhook(t.text(CUSTOMER, 'haan confirm kar do'));
    const { rows: [o] } = await t.pool.query('select status, payment_status, province from orders');
    assert.equal(o.status, 'payment_pending');
    assert.equal(o.payment_status, 'unpaid');
    assert.equal(o.province, 'Sindh');
    // A transaction ID before the payment details were sent is refused.
    t.mocks.gemini.script.push(call('submit_payment_reference', { order_number: 'ORD-1001', transaction_id: '0451234567' }), (body) => {
      assert.equal(body.contents.at(-1).parts[0].functionResponse.response.code, 'no_payment_request');
      return say('Pehle I AGREE dabayein.');
    });
    await t.sendWebhook(t.text(CUSTOMER, 'TID 0451234567'));
    const { rows: [p] } = await t.pool.query('select quantity from products where sku = $1', ['RV-102']);
    assert.equal(p.quantity, 3);
    // Tapping the old-style confirm button of an earlier summary does nothing.
    await t.sendWebhook(button(t, CUSTOMER, 'confirm_order:ORD-1001'));
    assert.match(t.mocks.graph.sent.at(-1).text.body, /abhi confirm ke liye tayyar nahi/);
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
    assert.match(parts[0].text, /^<context>The customer sent a photo/);
    assert.equal(parts[1].text, 'ye wala hai?');
    assert.equal(parts[2].inlineData.mimeType, 'image/jpeg');
    assert.equal(Buffer.from(parts[2].inlineData.data, 'base64').toString(), 'fake-jpeg-bytes');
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

  test('a message that arrives while the AI is writing gets its own answer right after', async () => {
    await t.sendWebhook(t.text('923001112233', 'salam'));
    let first = true;
    t.mocks.gemini.beforeRespond = async () => {
      if (!first) return;
      first = false;
      await t.sendWebhook(t.text('923001112233', 'aur black color mein?'), { wait: false });
      await new Promise((r) => setTimeout(r, 60));
    };
    t.mocks.gemini.script.push(say('Ji, size 42 hai.'), (body) => {
      assert.deepEqual(body.contents.slice(-2).map((c) => [c.role, c.parts.at(-1).text]), [['model', 'Ji, size 42 hai.'], ['user', 'aur black color mein?']]);
      return say('Ji, black bhi hai.');
    });
    await t.sendWebhook(t.text('923001112233', 'size 42 hai?'));
    assert.deepEqual(t.mocks.graph.sent.slice(1).map((m) => m.text.body), ['Ji, size 42 hai.', 'Ji, black bhi hai.']);
    // Nothing is answered twice, and a message the team already replied to is left alone.
    const { runAgent, lateMessagesLast } = await import('../src/agent/agent.js');
    const { rows: [cv] } = await t.pool.query(`select conversation_id as id from messages where body = 'aur black color mein?'`);
    assert.deepEqual(await runAgent(cv.id), { replied: false, reason: 'nothing_to_answer' });
    const h = [{ id: 1, direction: 'inbound' }, { id: 2, direction: 'inbound' }, { id: 3, direction: 'outbound', sender: 'ai', metadata: { seen_up_to: 1 } }];
    assert.deepEqual(lateMessagesLast(h).map((m) => m.id), [1, 3, 2]);
    assert.deepEqual(lateMessagesLast([...h, { id: 4, direction: 'inbound' }]).map((m) => m.id), [1, 3, 2, 4]);
    assert.deepEqual(lateMessagesLast([...h, { id: 4, direction: 'outbound', sender: 'admin' }]).map((m) => m.id), [1, 2, 3, 4]);
  });
});
