// The mandatory order workflow: terms → agreement → payment details → screenshot/TID → admin verification
// → order summary → customer approval → stock reserved → dispatch. Plus repeat-payment protection.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { call, PHONE_ID, say, setupApp, toneWav } from './helpers.js';
import { button, configurePayment, confirmedOrder, customerRows, PASSWORD, PAYMENT, payAdvance, placeOrder, verify } from './flow.js';

let t;
let api;
before(async () => { t = await setupApp(); });
after(async () => { await t.close(); });

const C = '923009998877';
const C2 = '923331112222';

beforeEach(async () => {
  await t.reset();
  await t.pool.query(`insert into products (sku, name, brand, model, sizes, condition_grade, price, quantity)
                      values ('RV-9', 'Nike Pegasus 40', 'Nike', 'Pegasus 40', '{42}', 'A-grade', 4000, 1),
                             ('RV-10', 'Adidas Samba', 'Adidas', 'Samba', '{41,42}', 'A+ grade', 6500, 3)`);
  api = await t.login();
  await configurePayment(api, { dispatch_whatsapp_number: '+92 300 7654321' });
});

const statusUpdate = (id, status, to = C) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: '999', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { phone_number_id: PHONE_ID },
    statuses: [{ id, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: to }],
  } }] }],
});

const orderRow = async (n = 'ORD-1001') => (await t.pool.query('select * from orders where order_number = $1', [n])).rows[0];
const stock = async (sku = 'RV-9') => (await t.pool.query('select quantity from products where sku = $1', [sku])).rows[0].quantity;
const lastText = () => {
  const m = t.mocks.graph.sent.at(-1);
  return m.text?.body || m.interactive?.body?.text || '';
};

describe('mandatory order workflow', () => {
  test('terms → I AGREE → Easypaisa details → screenshot + TID → admin verifies → summary → CONFIRM → dispatch', async () => {
    const order = await placeOrder(t, { wa: C });
    assert.equal(order.order_number, 'ORD-1001');
    assert.equal(Number(order.advance_amount), 520);
    assert.equal(Number(order.cod_amount), 4000);

    // Step 4: account details only after the customer agrees.
    assert.ok(!t.mocks.graph.sent.some((m) => JSON.stringify(m).includes(PAYMENT.payment_account_number)));
    await t.sendWebhook(button(t, C, 'agree_terms:ORD-1001', '✅ I AGREE'));
    const details = lastText();
    assert.match(details, /Easypaisa payment details/);
    assert.match(details, /Bank: EASYPAISA/);
    assert.match(details, /Account title: TEST ACCOUNT HOLDER/);
    assert.match(details, /Account number: 03450000001/);
    assert.match(details, /send \*PKR 520\*/);
    assert.match(details, /PKR 4,000 is paid in cash/);
    assert.match(details, /never ask for your PIN, OTP/);
    let o = await orderRow();
    assert.equal(o.status, 'payment_pending');
    assert.ok(o.terms_accepted_at && o.payment_details_sent_at);

    // Step 5: screenshot without a readable TID → stored, customer asked for the TID.
    t.mocks.graph.media['shot-a'] = { mimeType: 'image/jpeg', buffer: Buffer.from('jpeg:a') };
    t.mocks.gemini.script.push(say(JSON.stringify({ is_payment_receipt: true, app: 'Easypaisa', amount: 520, transaction_id: null,
      receiver_name: 'TEST ACCOUNT HOLDER', receiver_account: '0345****001', looks_edited: false })));
    await t.sendWebhook(t.inbound(C, { type: 'image', image: { id: 'shot-a', mime_type: 'image/jpeg', caption: 'payment kar di' } }));
    o = await orderRow();
    assert.equal(o.status, 'payment_verification');
    assert.equal(o.payment_status, 'awaiting_verification', 'a screenshot is never a verified payment');
    assert.match(lastText(), /screenshot for order ORD-1001 is received[\s\S]*type the transaction ID/);
    const gReceipt = t.mocks.gemini.requests.at(-1);
    assert.ok(gReceipt.body.contents[0].parts.some((p) => p.inlineData?.mimeType === 'image/jpeg'), 'the screenshot was read by AI (hints only)');

    // The customer types the TID; the AI records it, the team still verifies.
    t.mocks.gemini.script.push(call('submit_payment_reference', { order_number: 'ORD-1001', transaction_id: 'TID: 0459998887' }), say(''));
    await t.sendWebhook(t.text(C, 'TID: 0459998887'));
    assert.match(lastText(), /Transaction ID 0459998887 order ORD-1001 ke liye note/);
    const { rows: [pay] } = await t.pool.query('select * from payments');
    assert.equal(pay.status, 'submitted');
    assert.equal(pay.transaction_ref_norm, '0459998887');

    // The team sees the queue, the screenshot (signed-in only) and no warnings.
    const queue = await api('GET', '/api/orders/payment-queue');
    assert.deepEqual(queue.data.map((q) => q.order_number), ['ORD-1001']);
    const detail = await api('GET', `/api/orders/${order.id}`);
    assert.deepEqual(detail.data.warnings, []);
    assert.equal(detail.data.proofs.length, 1);
    assert.equal(detail.data.proofs[0].image, undefined, 'image bytes are not in the JSON');
    const img = await api.raw('GET', `/api/orders/${order.id}/proofs/${detail.data.proofs[0].id}/image`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('cache-control'), 'private, no-store');
    assert.equal(Buffer.from(await img.arrayBuffer()).toString(), 'jpeg:a');
    assert.equal((await fetch(`${t.base}/api/orders/${order.id}/proofs/${detail.data.proofs[0].id}/image`)).status, 401);

    // The rest of this order is read in English.
    await t.pool.query(`update customers set language = 'en'`);
    // Steps 6-7: admin verification sends the summary with versioned buttons.
    const v = await verify(api, order, { ref: '0459998887' });
    assert.deepEqual([v.summary.sent, v.summary.version], [true, 1]);
    const summary = t.mocks.graph.sent.at(-1);
    assert.equal(summary.type, 'interactive');
    const s = summary.interactive.body.text;
    for (const part of ['ORDER SUMMARY', 'Order ID: *ORD-1001*', 'Nike Pegasus 40', 'SKU: RV-9', 'Size: 42', 'Quantity: 1', 'Product price: PKR 4,000',
      'Shipping (paid in advance): PKR 520 ✅', 'Payable on delivery (COD): *PKR 4,000*', 'Name: Zain Ahmed', 'Phone: +92 300 9998877',
      'Address: House 5, Block C, Johar Town, Lahore, Punjab', 'Payment verification: *VERIFIED*']) {
      assert.ok(s.includes(part), `summary has "${part}"`);
    }
    assert.deepEqual(summary.interactive.action.buttons.map((b) => [b.reply.id, b.reply.title]),
      [['order_confirm:ORD-1001:v1', '✅ CONFIRM ORDER'], ['order_change:ORD-1001:v1', '✏️ CHANGE DETAILS']]);
    o = await orderRow();
    assert.equal(o.status, 'summary_sent');
    assert.equal(await stock(), 1, 'stock is not reserved before approval');

    // Delivered to the phone → awaiting approval.
    await t.sendWebhook(statusUpdate(o.summary_wa_message_id, 'delivered'));
    assert.equal((await orderRow()).status, 'awaiting_approval');

    // Step 8: the customer's tap confirms, reserves stock and notifies dispatch.
    await t.sendWebhook(button(t, C, 'order_confirm:ORD-1001:v1', '✅ CONFIRM ORDER'));
    o = await orderRow();
    assert.equal(o.status, 'confirmed');
    assert.equal(o.approval_channel, 'button');
    assert.ok(o.approved_at && o.confirmed_at && o.stock_deducted);
    assert.equal(await stock(), 0);
    const confirmation = t.mocks.graph.sent.find((m) => m.text?.body?.includes('Order ORD-1001 confirmed!'));
    assert.match(confirmation.text.body, /keep \*PKR 4,000\* in cash/);
    const slip = t.mocks.graph.sent.at(-1);
    assert.equal(slip.to, '923007654321', 'dispatch WhatsApp number gets the slip');
    assert.match(slip.text.body, /CONFIRMED ORDER ORD-1001[\s\S]*Collect on delivery \(COD\): PKR 4,000[\s\S]*TID 0459998887/);
    const { rows: notes } = await t.pool.query(`select type from admin_notifications`);
    assert.ok(['payment_submitted', 'order_confirmed'].every((n) => notes.some((x) => x.type === n)));

    // A second tap changes nothing.
    await t.sendWebhook(button(t, C, 'order_confirm:ORD-1001:v1', '✅ CONFIRM ORDER'));
    assert.match(lastText(), /already confirmed/);
    assert.equal(await stock(), 0);
    const { rows: events } = await t.pool.query('select event from payment_events order by id');
    assert.deepEqual(events.map((e) => e.event), ['payment_requested', 'proof_received', 'reference_submitted', 'verified']);
  });

  test('no summary before verification, no confirmation without a summary', async () => {
    const order = await placeOrder(t, { wa: C });
    const early = await api('POST', `/api/orders/${order.id}/summary`);
    assert.equal(early.status, 409);
    assert.match(early.data.error, /only sent after the advance payment is verified/);
    await assert.rejects(() => t.pool.query(`update orders set status = 'summary_sent' where id = $1`, [order.id]), /check constraint/);
    await assert.rejects(() => t.pool.query(`update orders set status = 'confirmed', confirmed_at = now() where id = $1`, [order.id]), /check constraint/);
    await assert.rejects(() => t.pool.query(`update orders set status = 'dispatched', confirmed_at = now() where id = $1`, [order.id]), /check constraint/);

    t.mocks.gemini.script.push(call('send_order_summary', { order_number: 'ORD-1001' }), (body) => {
      assert.equal(body.contents.at(-1).parts[0].functionResponse.response.summary_sent, false);
      return say('Payment verify hone ke baad summary aayegi.');
    });
    await t.sendWebhook(t.text(C, 'summary bhejo'));
    // A forged confirm tap for a summary that was never sent.
    await t.sendWebhook(button(t, C, 'order_confirm:ORD-1001:v1'));
    assert.match(lastText(), /abhi confirm ke liye tayyar nahi/);
    const o = await orderRow();
    assert.equal(o.status, 'payment_pending');
    assert.equal(o.summary_version, 0);
    assert.equal(await stock(), 1);
    // The admin cannot skip the customer's approval either.
    const skip = await api('POST', `/api/orders/${order.id}/status`, { status: 'confirmed' });
    assert.equal(skip.status, 422, 'only the customer approval confirms');
    const disp = await api('POST', `/api/orders/${order.id}/status`, { status: 'dispatched', courier: 'TCS' });
    assert.equal(disp.status, 422);
  });

  test('CHANGE DETAILS → corrected order → fresh summary; the old summary can no longer confirm', async () => {
    const order = await placeOrder(t, { wa: C });
    await payAdvance(t, order, { wa: C });
    await verify(api, order);
    await t.sendWebhook(button(t, C, 'order_change:ORD-1001:v1', '✏️ CHANGE DETAILS'));
    assert.match(lastText(), /What would you like to change in order ORD-1001/);
    assert.equal((await orderRow()).status, 'payment_verified');

    t.mocks.gemini.script.push(
      call('update_order', { address: 'House 7, Street 2, Gulberg III', items: [{ product_id: 'RV-10', size: '41', quantity: 1 }] }),
      (body) => {
        const res = body.contents.at(-1).parts[0].functionResponse.response;
        assert.equal(res.status, 'payment_verified');
        assert.match(res.note, /send_order_summary/);
        return call('send_order_summary', { order_number: 'ORD-1001' });
      },
      say(''),
    );
    await t.sendWebhook(t.text(C, 'address House 7 Street 2 Gulberg III kar dein aur Samba 41 chahiye'));
    let o = await orderRow();
    assert.equal(o.status, 'summary_sent');
    assert.equal(o.summary_version, 2);
    assert.equal(Number(o.cod_amount), 6500);
    assert.equal(Number(o.advance_amount), 520, 'the verified advance stays the same');
    assert.match(lastText(), /Adidas Samba[\s\S]*Size: 41[\s\S]*House 7, Street 2, Gulberg III/);

    await t.sendWebhook(button(t, C, 'order_confirm:ORD-1001:v1'));
    assert.match(lastText(), /summary purani hai/);
    assert.equal((await orderRow()).status, 'summary_sent');
    await t.sendWebhook(button(t, C, 'order_confirm:ORD-1001:v2'));
    o = await orderRow();
    assert.equal(o.status, 'confirmed');
    assert.equal(await stock('RV-10'), 2);
    assert.equal(await stock('RV-9'), 1);
  });

  test('an order in US or centimetre size is saved with the size the pair is listed in', async () => {
    const us = await placeOrder(t, { wa: C, size: '8.5 US' });
    assert.equal(us.items[0].size, '42');
    const cm = await placeOrder(t, { wa: C2, size: '26.5 cm' });
    assert.equal(cm.items[0].size, '42');
  });

  test('the advance counts per pair: 1 pair 520, 2 pairs 1,040, 3 pairs 1,560, in every message and in the payment check', async () => {
    await t.pool.query(`update products set quantity = 10 where sku in ('RV-9', 'RV-10')`);
    const one = await placeOrder(t, { wa: C2 });
    assert.equal(Number(one.advance_amount), 520);
    assert.doesNotMatch(lastText(), /×\s*PKR/, 'no sum for a single pair');

    const order = await placeOrder(t, { wa: C, details: { items: [{ product_id: 'RV-9', size: '42', quantity: 1 }, { product_id: 'RV-10', size: '41', quantity: 1 }] } });
    assert.equal(Number(order.advance_amount), 1040);
    assert.equal(Number(order.cod_amount), 10500, 'the full price stays cash on delivery');
    assert.equal(Number(order.total), 11540);
    assert.match(lastText(), /\*PKR 1,040\*[\s\S]*\(2 × PKR 520\)/);

    // A third pair before paying: new terms with the new amount, and the account details ask for it.
    await t.sendWebhook(button(t, C, `agree_terms:${order.order_number}`));
    assert.match(lastText(), /\*PKR 1,040\*/);
    t.mocks.gemini.script.push(call('update_order', { items: [{ product_id: 'RV-9', size: '42', quantity: 2 }, { product_id: 'RV-10', size: '41', quantity: 1 }] }), say(''));
    await t.sendWebhook(t.text(C, 'RV-9 ke 2 kar dein'));
    assert.match(lastText(), /\*PKR 1,560\*[\s\S]*\(3 × PKR 520\)/);
    const due = async () => (await t.pool.query('select expected_amount, account_snapshot from payments where order_id = $1', [order.id])).rows[0];
    assert.equal(Number((await due()).expected_amount), 1560, 'also when they pay before accepting the new terms');
    assert.equal(Number((await due()).account_snapshot.amount), 1560);
    await payAdvance(t, order, { wa: C, amount: 1560 });
    const { rows: [pay] } = await t.pool.query('select expected_amount from payments where order_id = $1', [order.id]);
    assert.equal(Number(pay.expected_amount), 1560);
    const short = await api('POST', `/api/orders/${order.id}/payment/verify`, { transaction_ref: '0451234567', amount: 520 });
    assert.match(short.data.error, /less than the expected 1560/);
    await verify(api, order, { amount: 1560 });
    assert.match(lastText(), /PKR 1,560 ✅/);
  });

  test('after the advance is paid, an extra pair needs its own order and a removed pair never changes the paid amount', async () => {
    await t.pool.query(`update products set quantity = 10 where sku in ('RV-9', 'RV-10')`);
    const both = [{ product_id: 'RV-9', size: '42', quantity: 1 }, { product_id: 'RV-10', size: '41', quantity: 1 }];
    const order = await placeOrder(t, { wa: C });
    await payAdvance(t, order, { wa: C });
    await verify(api, order);
    t.mocks.gemini.script.push(call('update_order', { items: both }), (body) => {
      const res = body.contents.at(-1).parts[0].functionResponse.response;
      assert.deepEqual(res.problem_codes, ['extra_pair_after_payment']);
      assert.match(res.problems[0], /separate order[\s\S]*PKR 520 per pair[\s\S]*new_order true/);
      assert.equal(res.amounts.advance_delivery_charge_pkr, 520);
      return call('update_order', { new_order: true, items: [both[1]], customer_name: 'Zain Ahmed', contact_number: `0${C.slice(2)}`, address: 'House 5, Block C, Johar Town', city: 'Lahore' });
    }, say(''));
    await t.sendWebhook(t.text(C, 'Samba 41 bhi add kar dein'));
    const first = await orderRow('ORD-1001');
    assert.equal(Number(first.advance_amount), 520, 'never shown as paid for two pairs');
    assert.equal(Number(first.cod_amount), 4000);
    assert.equal(first.status, 'summary_sent', 'the paid order is untouched');
    const second = await orderRow('ORD-1002');
    assert.equal(Number(second.advance_amount), 520);
    assert.match(lastText(), /ORD-1002[\s\S]*PKR 520/);

    const two = await placeOrder(t, { wa: C2, details: { items: both } });
    await payAdvance(t, two, { wa: C2, ref: 'TID 0459999111', screenshot: 'two', amount: 1040 });
    await verify(api, two, { ref: '0459999111', amount: 1040 });
    let o;
    t.mocks.gemini.script.push(call('update_order', { order_number: two.order_number, items: [both[0]] }), (body) => {
      assert.match(body.contents.at(-1).parts[0].functionResponse.response.note, /paid the advance for more pairs[\s\S]*send_order_summary/);
      return say('Theek hai.');
    });
    await t.sendWebhook(t.text(C2, 'sirf pehla wala chahiye'));
    o = await orderRow(two.order_number);
    assert.equal(Number(o.advance_amount), 1040);
    assert.equal(Number(o.cod_amount), 4000);
    // Changing back to two pairs is already paid for.
    t.mocks.gemini.script.push(call('update_order', { order_number: two.order_number, items: both }), say('Theek hai.'));
    await t.sendWebhook(t.text(C2, 'nahi, dono hi bhej dein'));
    o = await orderRow(two.order_number);
    assert.equal(Number(o.cod_amount), 10500);
    assert.equal(Number(o.advance_amount), 1040);
  });

  test('approval is never taken from a voice note; a typed confirmation works', async () => {
    const order = await placeOrder(t, { wa: C });
    await payAdvance(t, order, { wa: C });
    await verify(api, order);
    const { encodeOggOpus, parseWav } = await import('../src/lib/audio.js');
    const w = parseWav(toneWav(1));
    t.mocks.graph.media['voice-1'] = { mimeType: 'audio/ogg; codecs=opus', buffer: encodeOggOpus(w.pcm, w.sampleRate).ogg };
    t.mocks.gemini.script.push(
      say(JSON.stringify({ transcript: 'haan bhai order confirm kar do', language: 'ur', mixed_with_english: true, confidence: 'high' })),
      call('confirm_order', { order_number: 'ORD-1001' }),
      (body) => {
        assert.match(body.contents.at(-1).parts[0].functionResponse.response.error, /never confirmed from a voice note/);
        return say('Meherbani karke summary par CONFIRM ORDER dabayein ya likh kar confirm karein.');
      },
    );
    await t.sendWebhook(t.inbound(C, { type: 'audio', audio: { id: 'voice-1', mime_type: 'audio/ogg; codecs=opus', voice: true } }));
    assert.equal((await orderRow()).status, 'summary_sent');
    assert.equal(await stock(), 1);

    t.mocks.gemini.script.push(call('confirm_order', { order_number: 'ORD-1001' }), say(''));
    await t.sendWebhook(t.text(C, 'haan confirm hai'));
    const o = await orderRow();
    assert.equal(o.status, 'confirmed');
    assert.equal(o.approval_channel, 'text');
    assert.equal(await stock(), 0);
  });

  test('two verified orders for the last pair: only one is confirmed, never oversold', async () => {
    const a = await placeOrder(t, { wa: C });
    const b = await placeOrder(t, { wa: C2 });
    await payAdvance(t, a, { wa: C, ref: 'TID 0451111111', screenshot: 'a' });
    await payAdvance(t, b, { wa: C2, ref: 'TID 0452222222', screenshot: 'b' });
    const va = await verify(api, a, { ref: '0451111111' });
    const vb = await verify(api, b, { ref: '0452222222' });
    assert.ok(va.summary.sent && vb.summary.sent);
    await t.sendWebhook(button(t, C, 'order_confirm:ORD-1001:v1'));
    await t.sendWebhook(button(t, C2, 'order_confirm:ORD-1002:v1'));
    assert.equal((await orderRow('ORD-1001')).status, 'confirmed');
    assert.equal((await orderRow('ORD-1002')).status, 'summary_sent');
    assert.equal(await stock(), 0);
    const sorry = t.mocks.graph.sent.filter((m) => m.to === C2).at(-1).text.body;
    assert.match(sorry, /RV-9 was sold out just before your confirmation[\s\S]*PKR 520/);
    const { rows: [h] } = await t.pool.query(`select h.category from human_handover h join customers c on c.id = h.customer_id where c.wa_id = $1`, [C2]);
    assert.equal(h.category, 'order_issue');
  });

  test('a summary outside the 24-hour window waits for the customer to write again', async () => {
    const order = await placeOrder(t, { wa: C });
    await payAdvance(t, order, { wa: C });
    await t.pool.query(`update customers set last_inbound_at = now() - interval '25 hours'`);
    const before = t.mocks.graph.sent.length;
    const v = await verify(api, order);
    assert.equal(v.summary.sent, false);
    assert.equal(v.summary.queued, true);
    assert.equal(t.mocks.graph.sent.length, before, 'no free-form message outside the window');
    let o = await orderRow();
    assert.equal(o.status, 'payment_verified');
    assert.equal(o.summary_due, true);
    t.mocks.gemini.script.push((body) => {
      // The AI answers the question with the summary already in the chat just before it.
      assert.match(body.contents.at(-2).parts.map((p) => p.text).join('\n'), /ORDER SUMMARY/);
      assert.match(body.contents.at(-1).parts.at(-1).text, /order ka kya bana/);
      return say('Aapka order summary upar bhej diya hai. Sab theek ho to CONFIRM ORDER dabayein.');
    });
    await t.sendWebhook(t.text(C, 'assalam o alaikum, order ka kya bana?'));
    o = await orderRow();
    assert.equal(o.status, 'summary_sent');
    assert.equal(o.summary_due, false);
    const [summary, answer] = t.mocks.graph.sent.slice(-2);
    assert.equal(summary.interactive.action.buttons[0].reply.id, 'order_confirm:ORD-1001:v1');
    assert.match(answer.text.body, /CONFIRM ORDER dabayein/);
  });
});

describe('repeat-customer payment protection', () => {
  test('ONE NEW ORDER = ONE FRESH PKR 520 PAYMENT: old screenshots and transaction IDs are refused', async () => {
    await confirmedOrder(t, api, { wa: C, sku: 'RV-10', size: '42' });
    const second = await placeOrder(t, { wa: C, sku: 'RV-10', size: '41' });
    assert.equal(second.order_number, 'ORD-1002');
    await t.sendWebhook(button(t, C, 'agree_terms:ORD-1002'));

    // The same screenshot again (same bytes) → blocked, customer told to pay again.
    t.mocks.gemini.script.push(say(JSON.stringify({ is_payment_receipt: true, amount: 520, transaction_id: '0451234567', looks_edited: false })));
    await t.sendWebhook(t.inbound(C, { type: 'image', image: { id: 'shot-receipt-1', mime_type: 'image/jpeg', caption: 'payment' } }));
    assert.match(lastText(), /already used for order ORD-1001[\s\S]*new PKR 520 payment[\s\S]*order ORD-1002/);
    let o = await orderRow('ORD-1002');
    assert.equal(o.status, 'payment_pending');
    assert.equal(o.payment_status, 'unpaid');

    // The old TID typed → blocked too.
    t.mocks.gemini.script.push(call('submit_payment_reference', { order_number: 'ORD-1002', transaction_id: '0451234567' }), say(''));
    await t.sendWebhook(t.text(C, 'TID 0451234567'));
    assert.match(lastText(), /already used for order ORD-1001/);
    const dupe = await api('POST', `/api/orders/${second.id}/payment/verify`, { transaction_ref: '0451234567', amount: 520 });
    assert.equal(dupe.status, 409, 'an admin cannot attach a used TID either');

    const { rows: ev } = await t.pool.query(`select event, detail->>'used_by' as used_by from payment_events where order_id = $1 order by id`, [second.id]);
    assert.deepEqual(ev.map((e) => e.event), ['payment_requested', 'duplicate_proof_blocked', 'duplicate_reference_blocked']);
    assert.ok(ev.slice(1).every((e) => e.used_by === 'ORD-1001'));
    const { rows: n } = await t.pool.query(`select count(*)::int as n from admin_notifications where type = 'payment_duplicate'`);
    assert.equal(n[0].n, 2);

    // A fresh payment works and gets its own record, verification and summary.
    await payAdvance(t, second, { wa: C, ref: 'TID 0457654321', screenshot: 'second' });
    const v = await verify(api, second, { ref: '0457654321' });
    assert.equal(v.summary.sent, true);
    const { rows: pays } = await t.pool.query('select o.order_number, p.transaction_ref_norm, p.status from payments p join orders o on o.id = p.order_id order by o.id');
    assert.deepEqual(pays.map((p) => [p.order_number, p.transaction_ref_norm, p.status]),
      [['ORD-1001', '0451234567', 'verified'], ['ORD-1002', '0457654321', 'verified']]);
    await assert.rejects(() => t.pool.query(`update payments set transaction_ref_norm = '0451234567' where order_id = $1`, [second.id]), /duplicate key/);
    await assert.rejects(() => t.pool.query(`insert into payments (order_id, customer_id, expected_amount) select id, customer_id, 520 from orders where order_number = 'ORD-1002'`), /duplicate key/);
  });

  test('verification rules: details first, TID required and unique, short amounts need a note, rejection asks again', async () => {
    const order = await placeOrder(t, { wa: C });
    const tooEarly = await api('POST', `/api/orders/${order.id}/payment/verify`, { transaction_ref: '0451234567', amount: 520 });
    assert.equal(tooEarly.status, 422);
    assert.match(tooEarly.data.error, /never sent/);
    await payAdvance(t, order, { wa: C, ref: 'payment done' });
    assert.equal((await api('POST', `/api/orders/${order.id}/payment/verify`, { amount: 520 })).status, 400);
    const phone = await api('POST', `/api/orders/${order.id}/payment/verify`, { transaction_ref: '0300-1234567', amount: 520 });
    assert.equal(phone.status, 422);
    assert.match(phone.data.error, /phone number/);
    const own = await api('POST', `/api/orders/${order.id}/payment/verify`, { transaction_ref: PAYMENT.payment_account_number, amount: 520 });
    assert.match(own.data.error, /our account number/);
    const short = await api('POST', `/api/orders/${order.id}/payment/verify`, { transaction_ref: '0451234567', amount: 300 });
    assert.equal(short.status, 422);
    assert.match(short.data.error, /less than the expected 520/);

    const rej = await api('POST', `/api/orders/${order.id}/payment/reject`, { reason: 'No payment received in the account' });
    assert.equal(rej.status, 200);
    assert.equal(rej.data.order.status, 'payment_pending');
    assert.equal(rej.data.order.payment.status, 'rejected');
    assert.match(lastText(), /could not verify the payment for order ORD-1001: No payment received in the account/);

    await payAdvance(t, order, { wa: C, ref: 'TID 0458888888', screenshot: 'retry' });
    assert.equal((await orderRow()).status, 'payment_verification');
    await verify(api, order, { ref: '0458888888' });
    const { rows: ev } = await t.pool.query('select event, actor from payment_events where order_id = $1 order by id', [order.id]);
    assert.deepEqual(ev.map((e) => e.event), ['payment_requested', 'proof_received', 'rejected', 'proof_received', 'reference_submitted', 'verified']);
    assert.equal(ev.at(-1).actor, 'admin:owner@test.pk');
  });

  test('payment details need the password to change, are audited, and earlier orders keep what they were shown', async () => {
    const order = await placeOrder(t, { wa: C });
    await t.sendWebhook(button(t, C, 'agree_terms:ORD-1001'));
    assert.equal((await api('PATCH', '/api/settings', { payment_account_number: '03111111111' })).status, 428);
    assert.equal((await api('PATCH', '/api/settings', { payment_account_number: '03111111111', confirm_password: 'wrong-password' })).status, 403);
    assert.equal((await api('PATCH', '/api/settings', { advance_delivery_charge: 600, confirm_password: PASSWORD })).status, 200);
    const ok = await api('PATCH', '/api/settings', { payment_account_number: '03111111111', confirm_password: PASSWORD });
    assert.equal(ok.data.settings.payment_account_number, '03111111111');
    const audit = await api('GET', '/api/settings/audit?group=payment');
    assert.deepEqual(audit.data.slice(0, 2).map((a) => [a.key, a.new_value]),
      [['payment_account_number', '03111111111'], ['advance_delivery_charge', 600]]);
    assert.equal(audit.data[0].old_value, PAYMENT.payment_account_number);
    const { rows: [note] } = await t.pool.query(`select body from admin_notifications where type = 'payment_settings_changed' order by id desc limit 1`);
    assert.match(note.body, /owner@test.pk changed payment account number/);
    const { rows: [pay] } = await t.pool.query('select account_snapshot, expected_amount from payments where order_id = $1', [order.id]);
    assert.equal(pay.account_snapshot.number, PAYMENT.payment_account_number, 'the order keeps the account it was shown');
    assert.equal(Number(pay.expected_amount), 520);
    const next = await placeOrder(t, { wa: C2 });
    assert.equal(Number(next.advance_amount), 600, 'new orders use the new charge');
    assert.equal((await api('PATCH', '/api/settings', { payment_account_number: 'not a number!', confirm_password: PASSWORD })).status, 400);
    // The preview renders the exact customer message from unsaved values and changes nothing.
    const preview = await api('POST', '/api/settings/payment-preview', {
      method: 'Easypaisa', bank: 'EASYPAISA', title: 'PREVIEW HOLDER', number: '03459999999', amount: 520, language: 'roman_urdu',
    });
    assert.equal(preview.status, 200);
    assert.match(preview.data.text, /PKR 520/);
    assert.match(preview.data.text, /PREVIEW HOLDER/);
    assert.match(preview.data.text, /03459999999/);
    assert.match(preview.data.text, /bhejein/);
    const after = await api('GET', '/api/settings');
    assert.equal(after.data.settings.payment_account_title, PAYMENT.payment_account_title, 'a preview never saves');
  });

  test('housekeeping: quiet unpaid orders are cancelled; old screenshots are deleted but still block reuse', async () => {
    const quiet = await placeOrder(t, { wa: C });
    await t.pool.query(`update orders set status_changed_at = now() - interval '4 days' where id = $1`, [quiet.id]);
    await t.pool.query(`update conversations set last_inbound_at = now() - interval '4 days'`);
    const { cancelAbandonedOrders } = await import('../src/services/orders.js');
    assert.equal(await cancelAbandonedOrders(3), 1);
    assert.equal((await orderRow()).status, 'cancelled');

    const paid = await placeOrder(t, { wa: C2 });
    await payAdvance(t, paid, { wa: C2, screenshot: 'old' });
    await t.pool.query(`update payment_proofs set created_at = now() - interval '100 days'`);
    const { purgeOldProofs } = await import('../src/services/payments.js');
    assert.equal(await purgeOldProofs(90), 1);
    const { rows: [proof] } = await t.pool.query('select image, sha256, purged_at from payment_proofs');
    assert.equal(proof.image, null);
    assert.ok(proof.sha256 && proof.purged_at);
    const detail = await api('GET', `/api/orders/${paid.id}`);
    const gone = await api.raw('GET', `/api/orders/${paid.id}/proofs/${detail.data.proofs[0].id}/image`);
    assert.equal(gone.status, 410);
    assert.equal((await orderRow('ORD-1002')).status, 'payment_verification', 'orders with a payment are never auto-cancelled');
  });

  test('a shoe photo while a payment is awaited goes to the AI, not into the payment records', async () => {
    await placeOrder(t, { wa: C });
    await t.sendWebhook(button(t, C, 'agree_terms:ORD-1001'));
    t.mocks.gemini.script.push(
      say(JSON.stringify({ is_payment_receipt: false, notes: 'a sneaker photo' })),
      say('Ye bhi achha joota hai! Kya aap is jaisa dekhna chahenge?'),
    );
    await t.sendWebhook(t.inbound(C, { type: 'image', image: { id: 'media-55', mime_type: 'image/jpeg', caption: 'ye wala bhi hai?' } }));
    const { rows } = await t.pool.query('select count(*)::int as n from payment_proofs');
    assert.equal(rows[0].n, 0);
    assert.equal((await orderRow()).status, 'payment_pending');
    assert.equal(lastText(), 'Ye bhi achha joota hai! Kya aap is jaisa dekhna chahenge?');
  });
});

describe('bundle offer', () => {
  const draft = async (items, wa = C) => {
    const { rows } = await t.pool.query('select 1 from customers where wa_id = $1', [wa]);
    if (!rows.length) await t.sendWebhook(t.text(wa, 'hi'));
    const { saveOrderDraft, getOrder } = await import('../src/services/orders.js');
    const { getSettings } = await import('../src/services/settings.js');
    const { customer, conversation } = await customerRows(t, wa);
    const r = await saveOrderDraft({
      customer, conversation, settings: await getSettings({ fresh: true }), createdBy: 'ai',
      input: { items, customer_name: 'Zain Ahmed', phone: `0${wa.slice(2)}`, address: 'House 5, Block C, Johar Town', city: 'Lahore', new_order: true },
    });
    assert.deepEqual(r.problems, []);
    return getOrder(r.order.id);
  };
  const pair = [{ product_id: 'RV-9', size: '42', quantity: 1 }, { product_id: 'RV-10', size: '41', quantity: 1 }];

  test('two pairs get the owner\'s discount, never below the minimum profit margin, and every text shows it', async () => {
    await t.pool.query(`update products set purchase_price = case sku when 'RV-9' then 2000 when 'RV-10' then 3500 end`);
    await api('PATCH', '/api/settings', { bundle_enabled: true, bundle_two_pairs_percent: 10, min_profit_margin_percent: 35 });
    let o = await draft(pair);
    assert.equal(Number(o.subtotal), 10500);
    assert.equal(Number(o.bundle_discount), 1050, '10% of 10,500');
    assert.equal(Number(o.cod_amount), 9450);
    assert.equal(Number(o.advance_amount), 1040, 'PKR 520 for each pair, never discounted');
    assert.equal(Number(o.total), 10490);

    const { paymentTermsText, summaryText, dispatchSlipText } = await import('../src/services/orderMessages.js');
    const account = { method: 'Easypaisa', title: 'X', number: '1' };
    assert.match(paymentTermsText(o, account, 'en'), /🎁 Bundle offer \(2 pairs together\): −PKR 1,050/);
    assert.match(paymentTermsText(o, account, 'en'), /Product price: \*PKR 9,450\*/);
    assert.match(paymentTermsText(o, account, 'roman_urdu'), /Bundle offer \(2 joote ek saath\)/);
    assert.match(summaryText({ ...o, phone: '03009998877' }, 'en'), /Bundle offer[\s\S]*Payable on delivery \(COD\): \*PKR 9,450\*/);
    assert.match(dispatchSlipText(o, null), /Bundle discount: −PKR 1,050 \(already taken off the COD amount\)/);

    // 30% would cut the margin under 35%: capped at what keeps it (rounded down to PKR 10).
    await api('PATCH', '/api/settings', { bundle_two_pairs_percent: 30 });
    o = await draft(pair, C2);
    assert.equal(Number(o.bundle_discount), 2030);
    const margin = (Number(o.cod_amount) - 5500) / Number(o.cod_amount);
    assert.ok(margin >= 0.35, `margin ${margin}`);

    // A pair without a purchase price: the margin can't be checked, so no discount.
    await t.pool.query(`update products set purchase_price = null where sku = 'RV-10'`);
    o = await draft([{ product_id: 'RV-9', size: '42', quantity: 1 }, { product_id: 'RV-10', size: '42', quantity: 1 }], '923001234000');
    assert.equal(Number(o.bundle_discount), 0);
    assert.equal(Number(o.cod_amount), 10500);
    assert.doesNotMatch(paymentTermsText(o, account, 'en'), /Bundle/);
  });

  test('one pair, or the offer switched off, means no discount; the AI is told only what is allowed', async () => {
    await t.pool.query(`update products set purchase_price = 1000`);
    let o = await draft([{ product_id: 'RV-10', size: '41', quantity: 1 }]);
    assert.equal(Number(o.bundle_discount), 0, 'the offer is off by default');
    await api('PATCH', '/api/settings', { bundle_enabled: true, bundle_two_pairs_percent: 5, bundle_three_pairs_percent: 10 });
    o = await draft([{ product_id: 'RV-10', size: '41', quantity: 3 }], C2);
    assert.equal(Number(o.bundle_discount), 1950, '10% for 3 pairs of 6,500');

    const { buildSystemPrompt } = await import('../src/agent/prompt.js');
    const { getSettings } = await import('../src/services/settings.js');
    const base = { customer: { wa_id: C, tags: [], preferences: {} }, conversation: { context: {} }, draftOrder: null, recentOrders: [] };
    const on = buildSystemPrompt({ ...base, settings: await getSettings({ fresh: true }) });
    assert.match(on, /2 pairs bought together get up to 5% off[\s\S]*3 or more pairs up to 10%/);
    assert.match(on, /The only offer allowed is the bundle offer above/);
    await api('PATCH', '/api/settings', { bundle_enabled: false });
    const off = buildSystemPrompt({ ...base, settings: await getSettings({ fresh: true }) });
    assert.match(off, /Bundle offer: none/);
  });
});
