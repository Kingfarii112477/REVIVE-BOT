import { after, before, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { call, PHONE_ID, say, setupApp } from './helpers.js';
import { configurePayment, PAYMENT, placeOrder } from './flow.js';

let t;
let api;
const SHOP = '921005550001';
const OTHER = '921005550002';
before(async () => { t = await setupApp({ extraEnv: () => ({ CLOUDINARY_CLOUD_NAME: 'testcloud', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' }) }); });
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  t.mocks.graph.sent.length = 0;
  t.mocks.gemini.script.length = 0;
  t.mocks.gemini.requests.length = 0;
  api = await t.login();
  await configurePayment(api, { wholesale_price: 2100, wholesale_advertised_price: 2400 });
  mock.restoreAll();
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
/** Cloudinary's converted copy: ready says whether WhatsApp could fetch it already. */
const cloudinary = { ready: true };
const watchCloudinary = () => {
  const real = globalThis.fetch;
  mock.method(globalThis, 'fetch', (url, init) => (String(url).startsWith('https://res.cloudinary.com/')
    ? Promise.resolve(new Response(null, { status: cloudinary.ready ? 200 : 423 })) : real(url, init)));
};
const selectedVideo = async (id, name = 'sel-1') => {
  const r = await api('POST', `/api/wholesale-leads/${id}/videos`, { public_id: `revive-pk/products/videos/${name}`, format: 'mp4', duration: 80, bytes: 9000000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const sendSelected = (id, videoId) => api('POST', `/api/wholesale-leads/${id}/videos/${videoId}/send`);
const lastText = () => t.mocks.graph.sent.filter((m) => m.type === 'text').at(-1).text.body;

describe('wholesale: refundable token, video of the selected pairs, bilty', () => {
  test('the process with the price goes first, then the token account; both exactly from the settings', async () => {
    await enquire();
    const sent = t.mocks.graph.sent.filter((m) => m.type === 'video' || m.type === 'text');
    assert.deepEqual(sent.map((m) => m.type), ['text', 'text']);
    const [how, account] = sent.map((m) => m.text.body);
    assert.match(how, /60 pairs × PKR 2,100 = PKR 126,000/);
    assert.match(how, /chahe \*PKR 500\* ho, \*PKR 1,000\* ho ya koi aur raqam/);
    assert.match(how, /team aap ke liye lot mein se 60 pairs select karegi[\s\S]*approval ke baghair lot final nahi hota[\s\S]*poora refund[\s\S]*Token is mein se minus hoga/);
    assert.match(account, /TEST ACCOUNT HOLDER[\s\S]*03450000001/);
    const l = await lead();
    assert.deepEqual([l.token_status, l.token_amount, l.videos_sent_at], ['requested', null, null]);
    // The account itself is never shown to the model.
    assert.ok(!JSON.stringify(t.mocks.gemini.requests).includes('03450000001'));

    // Asked again: only the account, not the whole process.
    t.mocks.graph.sent.length = 0;
    t.mocks.gemini.script.push(call('send_wholesale_payment_details', {}), say(''));
    await t.sendWebhook(t.text(SHOP, 'account number dobara bhej dein'));
    const again = t.mocks.graph.sent.filter((m) => m.type === 'text');
    assert.equal(again.length, 1);
    assert.match(again[0].text.body, /03450000001/);
  });

  test('token received → the team is told to select the pairs → their video is sent once WhatsApp can fetch it', async () => {
    watchCloudinary();
    const general = await uploadVideo();
    await enquire();
    const { id } = await lead();
    const v = await selectedVideo(id);
    assert.equal((await sendSelected(id, v.id)).status, 409, 'not before the token');
    await sendImage(SHOP, 'tok-1', receipt({ amount: 1500 }));
    t.mocks.graph.sent.length = 0;
    assert.equal((await api('POST', `/api/wholesale-leads/${id}/payment`, { stage: 'token', action: 'received' })).status, 400, 'the amount is needed');
    const ok = await act(id, 'received', 'token', 1500);
    assert.deepEqual([ok.data.customer_told, ok.data.general_videos], [true, 1]);
    const sent = t.mocks.graph.sent.filter((m) => m.type === 'video' || m.type === 'text');
    assert.match(sent[0].text.body, /1,500 token mil gaya hai[\s\S]*60 pairs select kar ke un ki detailed video yahin bhejegi/);
    assert.equal(sent[1].video.link, general.url);
    assert.match(sent[1].video.caption, /general video/, 'never passed off as the selected pairs');
    const { rows: n } = await t.pool.query(`select * from admin_notifications where type = 'wholesale_video_needed'`);
    assert.match(n[0].title, /Select 60 pairs and send the video/);
    // The general video does not count as the video of the selected pairs, for the AI either.
    assert.equal((await lead()).videos_sent_at, null);
    t.mocks.gemini.script.push(call('send_wholesale_videos', {}), (body) => {
      assert.match(body.contents.at(-1).parts[0].functionResponse.response.error, /not sent yet/);
      return say('Team video tayyar kar rahi hai.');
    });
    await t.sendWebhook(t.text(SHOP, 'video kahan hai'));
    assert.match(JSON.stringify(t.mocks.gemini.requests.at(-1).body), /video_of_selected_pairs[^,]*not sent yet/);

    t.mocks.graph.sent.length = 0;
    cloudinary.ready = false;
    assert.deepEqual((await sendSelected(id, v.id)).data, { ready: false });
    assert.equal(t.mocks.graph.sent.length, 0);
    cloudinary.ready = true;
    assert.deepEqual((await sendSelected(id, v.id)).data, { ready: true, sent: true });
    const [video] = t.mocks.graph.sent.filter((m) => m.type === 'video');
    assert.equal(video.video.link, v.url);
    assert.match(video.video.caption, /select kiya gaya stock[\s\S]*Pasand aaye to yahin bata dein/);
    assert.ok((await lead()).videos_sent_at);
    assert.equal((await api('GET', '/api/wholesale-leads')).data[0].videos.length, 1);
    assert.equal((await api('GET', '/api/wholesale-videos')).data.length, 1, 'the video of one buyer is not a general lot video');

    assert.match(JSON.stringify(t.mocks.gemini.requests.at(-1).body), /the token IS received[^}]*rest_after_token[^}]*PKR 124,500/);

    // Asked again: the same video, from the AI.
    t.mocks.graph.sent.length = 0;
    t.mocks.gemini.script.push(call('send_wholesale_videos', {}), say('Ji, dobara bhej di.'));
    await t.sendWebhook(t.text(SHOP, 'video dobara bhej dein'));
    assert.deepEqual(t.mocks.graph.sent.filter((m) => m.type === 'video').map((m) => m.video.link), [v.url]);
    // One buyer's video cannot be sent to another.
    await enquire(OTHER);
    assert.equal((await sendSelected((await lead()).id, v.id)).status, 404);
  });

  test('no stock video before the token is received', async () => {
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

  test('outside the 24 hours nothing is sent and the team is told', async () => {
    watchCloudinary();
    await enquire();
    const { id } = await lead();
    const v = await selectedVideo(id);
    await t.pool.query(`update customers set last_inbound_at = now() - interval '30 hours' where wa_id = $1`, [SHOP]);
    t.mocks.graph.sent.length = 0;
    const late = await act(id, 'received');
    assert.deepEqual([late.status, late.data.customer_told, late.data.general_videos], [200, false, 0]);
    const { rows } = await t.pool.query(`select * from admin_notifications where type = 'wholesale_video_needed'`);
    assert.match(rows[0].body, /could not be told/);
    assert.equal((await sendSelected(id, v.id)).status, 409);
    assert.equal(t.mocks.graph.sent.length, 0);
  });

  test('a video sent from the WhatsApp Business app on the phone counts as the video of the selected pairs', async () => {
    await enquire();
    const { id } = await lead();
    let n = 0;
    const videoFromPhone = () => t.sendWebhook({
      object: 'whatsapp_business_account',
      entry: [{ id: 'WABA', changes: [{ field: 'smb_message_echoes', value: {
        messaging_product: 'whatsapp', metadata: { display_phone_number: '921000000000', phone_number_id: PHONE_ID },
        message_echoes: [{ from: '921000000000', to: SHOP, id: `wamid.PHONE-VIDEO-${++n}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'video', video: { id: 'v1', mime_type: 'video/mp4' } }],
      } }] }],
    });
    await videoFromPhone();
    assert.equal((await lead()).videos_sent_at, null, 'not before the token');
    await act(id, 'received');
    await videoFromPhone();
    assert.ok((await lead()).videos_sent_at);
  });

  test('the price: exact totals from the system, and the team\'s rate when no price is set', async () => {
    const ask = async (pairs) => {
      let answer;
      t.mocks.gemini.script.push(call('get_wholesale_price', { pairs }), (body) => {
        answer = body.contents.at(-1).parts[0].functionResponse.response;
        return say('Ji.');
      });
      await t.sendWebhook(t.text(SHOP, `${pairs} pair ka rate?`));
      return answer;
    };
    assert.equal((await ask(75)).total, 'PKR 157,500');
    assert.equal((await ask(500)).total, 'PKR 1,050,000');
    assert.match((await ask(20)).error, /starts at 50 pairs \(PKR 105,000\)/);
    assert.match((await ask(800)).error, /arranged by the team/);
    const prompt = () => JSON.stringify(t.mocks.gemini.requests.at(-1).body);
    assert.match(prompt(), /PKR 2,100 per pair, the special wholesale price \(advertised price: PKR 2,400\)/);
    await configurePayment(api, { wholesale_price: 0 });
    assert.match((await ask(75)).error, /team gives the rate/);
    assert.match(prompt(), /Price: never guess one/);
    t.mocks.graph.sent.length = 0;
    await enquire(OTHER);
    assert.ok(!t.mocks.graph.sent.some((m) => /×/.test(m.text?.body)), 'no price line without a price');
  });

  test('the shop address is given only when the owner entered one', async () => {
    const prompt = async () => {
      t.mocks.gemini.script.push(say('Ji.'));
      await t.sendWebhook(t.text(SHOP, 'dukan kahan hai?'));
      return JSON.stringify(t.mocks.gemini.requests.at(-1).body);
    };
    assert.doesNotMatch(await prompt(), /Shop address \(a fact/);
    assert.equal((await api('PATCH', '/api/settings', { business_address: 'Test Plaza, Test Road, Quetta' })).status, 200);
    assert.match(await prompt(), /Shop address \(a fact; customers may visit\): Test Plaza, Test Road, Quetta/);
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
    assert.match(lastText(), /token mil gaya hai[\s\S]*approval ke baad hi final/);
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
    const booking = { tracking_number: 'TCS7788990011', total: 126000 };
    assert.equal((await track(id, booking)).status, 409, 'not before the token is received');
    await sendImage(SHOP, 'tok-1', receipt());
    await act(id, 'received');
    assert.equal((await track(id, { ...booking, total: 500 })).status, 400, 'the total must be more than the token');
    const sent = await track(id, booking);
    assert.equal(sent.status, 200, JSON.stringify(sent.data));
    assert.match(lastText(), /TCS se book[\s\S]*TCS7788990011[\s\S]*Total: PKR 126,000[\s\S]*− PKR 500[\s\S]*Baqi payment: PKR 125,500[\s\S]*poori payment abhi[\s\S]*03450000001/);
    assert.equal((await act(id, 'refunded')).status, 409, 'no token refund once the stock is booked');
    // Asking for the account again repeats the remaining payment, not the token.
    t.mocks.gemini.script.push(call('send_wholesale_payment_details', {}), say(''));
    await t.sendWebhook(t.text(SHOP, 'account number dobara bhej dein'));
    assert.match(lastText(), /TCS7788990011[\s\S]*125,500/);
    // The token's own transfer does not count a second time.
    await sendImage(SHOP, 'tok-again', receipt());
    assert.equal((await lead()).balance_note, 'Transaction ID already used for the token of this order');
    await act(id, 'rejected', 'balance');
    await sendImage(SHOP, 'bal-1', receipt({ amount: 125500, transaction_id: '0457776665' }));
    let l = await lead();
    assert.deepEqual([l.balance_status, l.balance_reference, l.balance_note], ['submitted', '0457776665', null]);
    assert.equal((await act(id, 'received', 'balance')).status, 200);
    assert.match(lastText(), /125,500 ki payment mil gayi/);
    l = await lead();
    assert.deepEqual([l.status, l.balance_status], ['won', 'received']);
  });

  test('the photo of the bilty receipt goes to the customer without a public link', async () => {
    await enquire();
    const { id } = await lead();
    await act(id, 'received');
    t.mocks.graph.sent.length = 0;
    const send = async (type) => {
      const form = new FormData();
      form.append('tracking_number', 'TCS7788990011');
      form.append('total', '126000');
      form.append('receipt', new Blob([Buffer.from('jpeg:receipt')], { type }), 'r.jpg');
      return api('POST', `/api/wholesale-leads/${id}/tracking`, form);
    };
    assert.equal((await send('image/webp')).status, 400);
    const r = await send('image/jpeg');
    assert.deepEqual([r.status, r.data.receipt_sent, r.data.customer_told], [200, true, true], JSON.stringify(r.data));
    const [photo, text] = t.mocks.graph.sent;
    assert.deepEqual([photo.type, Boolean(photo.image.id), photo.image.link], ['image', true, undefined]);
    assert.match(text.text.body, /Baqi payment: PKR 125,500/);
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
    assert.ok(t.mocks.graph.sent.some((m) => /chahe \*PKR 700\* ho ya koi aur/.test(m.text?.body)), 'the same number twice is one suggestion');
    assert.equal((await api('DELETE', `/api/wholesale-videos/${v.id}`)).status, 200);
    assert.equal((await api('GET', '/api/wholesale-videos')).data.length, 0);
  });
});
