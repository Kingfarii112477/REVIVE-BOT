import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { call, say, setupApp } from './helpers.js';
import { configurePayment, PAYMENT, placeOrder } from './flow.js';

let t;
let api;
const SHOP = '923005550001';
const OTHER = '923005550002';
before(async () => { t = await setupApp({ extraEnv: () => ({ CLOUDINARY_CLOUD_NAME: 'testcloud', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' }) }); });
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  t.mocks.graph.sent.length = 0;
  t.mocks.gemini.script.length = 0;
  t.mocks.gemini.requests.length = 0;
  api = await t.login();
  await configurePayment(api);
  await api('PATCH', '/api/settings', { welcome_enabled: false });
});

const uploadVideo = async (name = 'lot-1') => {
  const r = await api('POST', '/api/wholesale-videos', { public_id: `revive-pk/products/videos/${name}`, format: 'mp4', duration: 40, bytes: 9000000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const lead = async () => (await t.pool.query('select * from wholesale_leads order by id desc limit 1')).rows[0];
/** The AI saves the enquiry and has the token message sent, as it is told to. */
const enquire = async (wa = SHOP, pairs = 60) => {
  t.mocks.gemini.script.push(call('create_wholesale_lead', { approx_quantity: pairs, city: 'Lahore' }), call('send_wholesale_payment_details', {}), say(''));
  await t.sendWebhook(t.text(wa, `mujhe dukan ke liye ${pairs} pair chahiye Lahore mein`));
  t.mocks.gemini.script.length = 0;
};
const receipt = (extra = {}) => say(JSON.stringify({
  is_payment_receipt: true, app: 'Easypaisa', status_text: 'Successful', amount: 500, transaction_id: '0459998887', receiver_name: PAYMENT.payment_account_title,
  receiver_account: PAYMENT.payment_account_number, sender_name: 'Usman', date_time: '2026-12-24 12:00', looks_edited: false, notes: '', ...extra,
}));
const sendImage = async (wa, id, reading) => {
  t.mocks.graph.media[id] = { mimeType: 'image/jpeg', buffer: Buffer.from(`jpeg:${id}`) };
  t.mocks.gemini.script.push(reading);
  await t.sendWebhook(t.inbound(wa, { type: 'image', image: { id, mime_type: 'image/jpeg' } }));
};
const act = (id, action, stage = 'token', amount = stage === 'token' && action === 'received' ? 500 : undefined) =>
  api('POST', `/api/wholesale-leads/${id}/payment`, { stage, action, amount });
const track = (id, body) => api('POST', `/api/wholesale-leads/${id}/tracking`, body);
const lastText = () => t.mocks.graph.sent.filter((m) => m.type === 'text').at(-1).text.body;

describe('wholesale: refundable token, lot video, bilty', () => {
  test('the token message goes first, with a choice of two amounts; the stock is shown once the token is received', async () => {
    const v = await uploadVideo();
    await enquire();
    const sent = t.mocks.graph.sent.filter((m) => m.type === 'video' || m.type === 'text');
    assert.deepEqual(sent.map((m) => m.type), ['text']);
    const text = sent[0].text.body;
    assert.match(text, /\*PKR 500\* ya \*PKR 1,000\*, jo aap ki marzi/);
    assert.match(text, /stock aap ko dikhaya jayega[\s\S]*Pasand aaye to TCS se bilty[\s\S]*Pasand na aaye to token money poori refund/);
    assert.match(text, /TEST ACCOUNT HOLDER/);
    assert.match(text, /03450000001/);
    let l = await lead();
    assert.deepEqual([l.token_status, l.token_amount, l.videos_sent_at], ['requested', null, null]);
    // The account itself is never shown to the model.
    assert.ok(!JSON.stringify(t.mocks.gemini.requests).includes('03450000001'));

    // The buyer chose 1,000. The team enters what really arrived.
    await sendImage(SHOP, 'tok-1', receipt({ amount: 1000 }));
    t.mocks.graph.sent.length = 0;
    assert.equal((await api('POST', `/api/wholesale-leads/${l.id}/payment`, { stage: 'token', action: 'received' })).status, 400, 'the amount is needed');
    assert.equal(t.mocks.graph.sent.length, 0);
    const ok = await act(l.id, 'received', 'token', 1000);
    assert.equal(ok.data.videos_sent, 1);
    const after = t.mocks.graph.sent.filter((m) => m.type === 'video' || m.type === 'text');
    assert.deepEqual(after.map((m) => m.type), ['text', 'video']);
    assert.match(after[0].text.body, /1,000 token mil gaya hai/);
    assert.equal(after[1].video.link, v.url);
    l = await lead();
    assert.equal(Number(l.token_amount), 1000);
    assert.ok(l.videos_sent_at);
    // Asked again: the video is sent again.
    t.mocks.gemini.script.push(call('send_wholesale_videos', {}), say('Ji, video dobara bhej di.'));
    await t.sendWebhook(t.text(SHOP, 'video dobara bhej dein'));
    assert.equal(t.mocks.graph.sent.filter((m) => m.type === 'video').length, 2);
  });

  test('no stock video before the token is received', async () => {
    await uploadVideo();
    await enquire();
    const askForVideo = async (reason) => {
      t.mocks.gemini.script.push(call('send_wholesale_videos', {}), (body) => {
        assert.match(body.contents.at(-1).parts[0].functionResponse.response.error, reason);
        return say('Pehle token.');
      });
      await t.sendWebhook(t.text(SHOP, 'pehle stock dikhao'));
      assert.equal(lastText(), 'Pehle token.');
    };
    await askForVideo(/token comes first/);
    await sendImage(SHOP, 'tok-1', receipt());
    await askForVideo(/still checking their token/);
    assert.ok(!t.mocks.graph.sent.some((m) => m.type === 'video'));
  });

  test('token received but no video, or the 24 hours are over: the team is told to show the stock', async () => {
    await enquire();
    await sendImage(SHOP, 'tok-1', receipt());
    const ok = await act((await lead()).id, 'received');
    assert.deepEqual([ok.data.customer_told, ok.data.videos_sent], [true, 0]);
    const alerts = async () => (await t.pool.query(`select * from admin_notifications where type = 'wholesale_video_needed' order by id`)).rows;
    assert.match((await alerts())[0].body, /No lot video is uploaded/);

    await uploadVideo();
    await enquire(OTHER);
    await t.pool.query(`update customers set last_inbound_at = now() - interval '30 hours' where wa_id = $1`, [OTHER]);
    t.mocks.graph.sent.length = 0;
    const late = await act((await lead()).id, 'received');
    assert.deepEqual([late.status, late.data.customer_told, late.data.videos_sent], [200, false, 0]);
    assert.ok(!t.mocks.graph.sent.some((m) => m.type === 'video'));
    assert.match((await alerts())[1].body, /could not be told/);
  });

  test('too few and too many pairs are not sent into the token steps', async () => {
    await uploadVideo();
    for (const [wa, pairs, reason] of [[SHOP, 20, /starts at 50 pairs/], [OTHER, 900, /More than 500 pairs/]]) {
      t.mocks.gemini.script.push(call('create_wholesale_lead', { approx_quantity: pairs }), call('send_wholesale_payment_details', {}), (body) => {
        assert.match(body.contents.at(-1).parts[0].functionResponse.response.error, reason);
        return say('Ji.');
      });
      await t.sendWebhook(t.text(wa, `${pairs} pair chahiye`));
      assert.equal(lastText(), 'Ji.');
    }
    assert.ok(!t.mocks.graph.sent.some((m) => /03450000001/.test(m.text?.body)));
  });

  test('screenshot → team checks → received → returned, and the customer is told each time', async () => {
    await uploadVideo();
    await enquire();
    await sendImage(SHOP, 'tok-1', receipt());
    let l = await lead();
    assert.equal(l.token_status, 'submitted');
    assert.equal(l.token_reference, '0459998887');
    assert.match(lastText(), /screenshot mil gaya. Team account check/);
    const { rows: n } = await t.pool.query(`select * from admin_notifications where type = 'payment_submitted'`);
    assert.match(n[0].body, /Expected 500 or 1000.*screenshot reads 500.*0459998887/);
    // Not paid until a person says so.
    assert.equal((await act(l.id, 'refunded')).status, 409);
    const ok = await act(l.id, 'received');
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.customer_told, true);
    assert.match(lastText(), /token mil gaya hai[\s\S]*TCS/);
    assert.equal((await act(l.id, 'received')).status, 409);
    await act(l.id, 'refunded');
    l = await lead();
    assert.deepEqual([l.token_status, l.status], ['refunded', 'lost']);
    assert.match(lastText(), /PKR 500 token wapas bhej diya/);
  });

  test('TCS tracking ID → remaining payment is demanded at once → paid', async () => {
    await uploadVideo();
    await enquire();
    const { id } = await lead();
    const booking = { tracking_number: 'TCS7788990011', amount: 145000 };
    assert.equal((await track(id, booking)).status, 409, 'not before the token is received');
    await sendImage(SHOP, 'tok-1', receipt());
    await act(id, 'received');
    const sent = await track(id, booking);
    assert.equal(sent.status, 200, JSON.stringify(sent.data));
    assert.match(lastText(), /TCS se book[\s\S]*TCS7788990011[\s\S]*145,000[\s\S]*poori payment abhi[\s\S]*03450000001/);
    assert.equal((await act(id, 'refunded')).status, 409, 'no token refund once the stock is booked');
    // Asking for the account again repeats the remaining payment, not the token.
    t.mocks.gemini.script.push(call('send_wholesale_payment_details', {}), say(''));
    await t.sendWebhook(t.text(SHOP, 'account number dobara bhej dein'));
    assert.match(lastText(), /TCS7788990011[\s\S]*145,000/);
    // The token's own transfer does not count a second time.
    await sendImage(SHOP, 'tok-again', receipt());
    assert.equal((await lead()).balance_note, 'Transaction ID already used for the token of this order');
    await act(id, 'rejected', 'balance');
    await sendImage(SHOP, 'bal-1', receipt({ amount: 145000, transaction_id: '0457776665' }));
    let l = await lead();
    assert.deepEqual([l.balance_status, l.balance_reference, l.balance_note], ['submitted', '0457776665', null]);
    assert.equal((await act(id, 'received', 'balance')).status, 200);
    assert.match(lastText(), /145,000 ki payment mil gayi/);
    l = await lead();
    assert.deepEqual([l.status, l.balance_status], ['won', 'received']);
  });

  test('a shoe photo is not taken as a payment', async () => {
    await uploadVideo();
    await enquire();
    await sendImage(SHOP, 'shoe-1', receipt({ is_payment_receipt: false, amount: null, transaction_id: null }));
    assert.equal((await lead()).token_status, 'requested');
  });

  test('one transfer cannot be used twice, across wholesale and retail', async () => {
    await uploadVideo();
    await enquire();
    await sendImage(SHOP, 'tok-1', receipt());
    await enquire(OTHER);
    t.mocks.gemini.script.push(call('submit_wholesale_payment_reference', { transaction_id: '0459998887' }));
    await t.sendWebhook(t.text(OTHER, 'TID 0459998887'));
    assert.match((await lead()).token_note, /already used for wholesale lead/);
    const { rows } = await t.pool.query(`select * from admin_notifications where type = 'payment_duplicate'`);
    assert.equal(rows.length, 1);

    await t.pool.query(`insert into products (sku, name, brand, category, sizes, price, quantity, is_retail) values ('RV-9', 'Nike Dunk', 'Nike', 'sneakers', '{42}', 7000, 2, true)`);
    const order = await placeOrder(t);
    const { acceptPaymentTerms, contextForOrder, submitCustomerReference } = await import('../src/services/orderFlow.js');
    const { getOrder } = await import('../src/services/orders.js');
    const fresh = await getOrder(order.id);
    await acceptPaymentTerms(await contextForOrder(fresh), fresh, 'button');
    const ready = await getOrder(order.id);
    const r = await submitCustomerReference(await contextForOrder(ready), ready, '0459998887');
    assert.equal(r.code, 'duplicate_reference');
  });

  test('"not found" asks for the proof again', async () => {
    await uploadVideo();
    await enquire();
    await sendImage(SHOP, 'tok-1', receipt());
    await act((await lead()).id, 'rejected');
    const l = await lead();
    assert.deepEqual([l.token_status, l.token_reference], ['requested', null]);
    assert.match(lastText(), /account mein nahi mili/);
  });

  test('the instructions carry the owner\'s facts; amount and videos are managed in the dashboard', async () => {
    t.mocks.gemini.script.push(say('Ji.'));
    await t.sendWebhook(t.text(SHOP, 'wholesale 45 size hai?'));
    const system = JSON.stringify(t.mocks.gemini.requests[0].body.systemInstruction ?? t.mocks.gemini.requests[0].body);
    assert.match(system, /every size from 37 to 49/);
    assert.match(system, /never say that a size or a type of shoe from this lot is not in stock/);
    // Money settings need the password.
    assert.notEqual((await api('PATCH', '/api/settings', { wholesale_token_small: 700 })).status, 200);
    await configurePayment(api, { wholesale_token_small: 700, wholesale_token_large: 700, wholesale_token_amount: 5000 });
    const v = await uploadVideo();
    assert.equal((await api('POST', '/api/wholesale-videos', { public_id: 'someone-else/x', format: 'mp4' })).status, 400);
    await enquire();
    assert.match(lastText(), /bhej dein: \*PKR 700\*\.\n/, 'the same number twice is one fixed amount');
    assert.equal((await api('DELETE', `/api/wholesale-videos/${v.id}`)).status, 200);
    assert.equal((await api('GET', '/api/wholesale-videos')).data.length, 0);
  });
});
