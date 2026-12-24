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
/** The AI saves the enquiry and sends the videos, as it is told to. */
const enquire = async (wa = SHOP, pairs = 60) => {
  t.mocks.gemini.script.push(call('create_wholesale_lead', { approx_quantity: pairs, city: 'Lahore' }), call('send_wholesale_videos', {}),
    say('Team aap ko yahin video bhejegi.'));
  await t.sendWebhook(t.text(wa, `mujhe dukan ke liye ${pairs} pair chahiye Lahore mein`));
  t.mocks.gemini.script.length = 0;
};
const receipt = (extra = {}) => say(JSON.stringify({
  is_payment_receipt: true, app: 'Easypaisa', status_text: 'Successful', amount: 5000, transaction_id: '0459998887', receiver_name: PAYMENT.payment_account_title,
  receiver_account: PAYMENT.payment_account_number, sender_name: 'Usman', date_time: '2026-12-24 12:00', looks_edited: false, notes: '', ...extra,
}));
const sendImage = async (wa, id, reading) => {
  t.mocks.graph.media[id] = { mimeType: 'image/jpeg', buffer: Buffer.from(`jpeg:${id}`) };
  t.mocks.gemini.script.push(reading);
  await t.sendWebhook(t.inbound(wa, { type: 'image', image: { id, mime_type: 'image/jpeg' } }));
};
const act = (id, action, stage = 'token') => api('POST', `/api/wholesale-leads/${id}/payment`, { stage, action });
const track = (id, body) => api('POST', `/api/wholesale-leads/${id}/tracking`, body);
const lastText = () => t.mocks.graph.sent.filter((m) => m.type === 'text').at(-1).text.body;

describe('wholesale: lot video, refundable token, bilty', () => {
  test('the lot video goes first and the fixed token message right after it', async () => {
    const v = await uploadVideo();
    await enquire();
    const sent = t.mocks.graph.sent.filter((m) => m.type === 'video' || m.type === 'text');
    assert.deepEqual(sent.map((m) => m.type), ['video', 'text']);
    assert.equal(sent[0].video.link, v.url);
    const text = sent[1].text.body;
    assert.match(text, /5,000/);
    assert.match(text, /TEST ACCOUNT HOLDER/);
    assert.match(text, /03450000001/);
    assert.match(text, /token poora wapas/);
    assert.match(text, /TCS se bilty[\s\S]*tracking ID milte hi baqi poori payment/);
    const l = await lead();
    assert.equal(l.token_status, 'requested');
    assert.equal(Number(l.token_amount), 5000);
    assert.ok(l.videos_sent_at);
    // The account itself is never shown to the model.
    assert.ok(!JSON.stringify(t.mocks.gemini.requests).includes('03450000001'));
  });

  test('without a lot video nothing is asked for and the team is alerted', async () => {
    await enquire();
    assert.equal(lastText(), 'Team aap ko yahin video bhejegi.');
    assert.equal((await lead()).token_status, 'none');
    const { rows } = await t.pool.query(`select * from admin_notifications where type = 'wholesale_video_needed'`);
    assert.equal(rows.length, 1);
    t.mocks.gemini.script.push(call('send_wholesale_payment_details', {}), (body) => {
      assert.match(body.contents.at(-1).parts[0].functionResponse.response.error, /videos come first/);
      return say('Pehle video.');
    });
    await t.sendWebhook(t.text(SHOP, 'account number do'));
    assert.equal(lastText(), 'Pehle video.');
  });

  test('too few and too many pairs are not sent into the token steps', async () => {
    await uploadVideo();
    for (const [wa, pairs, reason] of [[SHOP, 20, /starts at 50 pairs/], [OTHER, 900, /More than 500 pairs/]]) {
      t.mocks.gemini.script.push(call('create_wholesale_lead', { approx_quantity: pairs }), call('send_wholesale_videos', {}), (body) => {
        assert.match(body.contents.at(-1).parts[0].functionResponse.response.error, reason);
        return say('Ji.');
      });
      await t.sendWebhook(t.text(wa, `${pairs} pair chahiye`));
      assert.equal(lastText(), 'Ji.');
    }
    assert.ok(!t.mocks.graph.sent.some((m) => m.type === 'video'));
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
    assert.match(n[0].body, /Expected 5000.*screenshot reads 5000.*0459998887/);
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
    assert.match(lastText(), /wapas bhej diya/);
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
    assert.notEqual((await api('PATCH', '/api/settings', { wholesale_token_amount: 7000 })).status, 200);
    await configurePayment(api, { wholesale_token_amount: 7000 });
    const v = await uploadVideo();
    assert.equal((await api('POST', '/api/wholesale-videos', { public_id: 'someone-else/x', format: 'mp4' })).status, 400);
    await enquire();
    assert.match(lastText(), /7,000/);
    assert.equal((await api('DELETE', `/api/wholesale-videos/${v.id}`)).status, 200);
    assert.equal((await api('GET', '/api/wholesale-videos')).data.length, 0);
  });
});
