// The mandatory test list of the multi-WhatsApp specification, against a stand-in for Meta's API.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { call, lastToolResponse, say, setupApp } from './helpers.js';
import { connectAll, mockFive, NUMBERS } from './accounts.js';
import { button, configurePayment, PASSWORD, payAdvance, verify } from './flow.js';

let t;
let api;
let wa; // the mocked Meta side
before(async () => { t = await setupApp(); });
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  wa = mockFive(t);
  api = await t.login();
  await connectAll(api);
});

const SLOTS = [1, 2, 3, 4, 5];
const from = (slot, who, body, opts = {}) => t.inbound(who, { type: 'text', text: { body } }, { phoneId: NUMBERS[slot].phoneId, ...opts });
const texts = (slot) => wa.sent.filter((m) => m.slot === slot).map((m) => m.text?.body || m.interactive?.body?.text || `[${m.type}]`);
const aiOnly = () => api('PATCH', '/api/settings', { welcome_enabled: false });
const rows = async (sql, params) => (await t.pool.query(sql, params)).rows;
const newProduct = (data = {}) => api('POST', '/api/products', { sku: 'RV-9', name: 'Asics Gel Kayano', price: 9000, quantity: 1, sizes: ['42'], ...data });

/** An order on one account, driven to "waiting for the customer's approval" through the real workflow. */
async function readyOrder(slot, who, ref) {
  await t.sendWebhook(from(slot, who, 'hi'));
  const { saveOrderDraft, getOrder } = await import('../src/services/orders.js');
  const { sendPaymentTerms } = await import('../src/services/orderFlow.js');
  const { getSettings } = await import('../src/services/settings.js');
  const [customer] = await rows('select * from customers where wa_id = $1 and account_id = $2', [who, slot]);
  const [conversation] = await rows('select * from conversations where customer_id = $1', [customer.id]);
  const settings = await getSettings({ fresh: true });
  const r = await saveOrderDraft({
    customer, conversation, settings,
    input: { items: [{ product_id: 'RV-9', size: '42', quantity: 1 }], customer_name: 'Zain Ahmed', phone: `0${who.slice(2)}`, address: 'House 5, Block C, Johar Town', city: 'Lahore', new_order: true },
  });
  assert.deepEqual(r.problems, []);
  await sendPaymentTerms({ customer, conversation, settings }, await getOrder(r.order.id));
  const viaSlot = { ...t, inbound: (a, m, o) => t.inbound(a, m, { ...o, phoneId: NUMBERS[slot].phoneId }) };
  // The payment screenshot comes from this account's media store.
  const base = t.mocks.graph.handler;
  t.mocks.graph.handler = (req, url, raw) => {
    if (/shot-|media-file/.test(url.pathname)) {
      assert.equal(req.headers.authorization, `Bearer ${NUMBERS[slot].token}`, 'media is downloaded with the token of the same account');
      if (url.pathname.includes('media-file')) return { body: Buffer.from(`jpeg:${ref}`), type: 'image/jpeg' };
      return { json: { url: `${t.mocks.graph.base}/media-file/${ref}`, mime_type: 'image/jpeg' } };
    }
    return base(req, url, raw);
  };
  await payAdvance(viaSlot, r.order, { wa: who, ref: `TID ${ref}`, screenshot: ref });
  t.mocks.graph.handler = base;
  const v = await verify(api, r.order, { ref });
  assert.equal(v.summary.sent, true, JSON.stringify(v.summary));
  return { order: r.order, customer, approve: button(viaSlot, who, `order_confirm:${r.order.order_number}:v${v.summary.version}`, '✅ CONFIRM ORDER') };
}

describe('five WhatsApp accounts', () => {
  test('1. connects five accounts; credentials are checked with Meta, encrypted and never returned', async () => {
    const list = (await api('GET', '/api/accounts')).data.accounts;
    assert.deepEqual(list.map((a) => [a.id, a.configured, a.status]).slice(1), [2, 3, 4, 5].map((i) => [i, true, 'connected']));
    assert.equal(list[1].display_phone, NUMBERS[2].display);
    assert.deepEqual([...new Set(wa.subscribed)].sort(), ['92000', '93000', '94000'], 'our app is subscribed to every business account');
    const body = JSON.stringify(list);
    for (const n of Object.values(NUMBERS)) assert.equal(body.includes(n.token), false);
    const [row] = await rows('select * from whatsapp_accounts where id = 2');
    assert.equal(JSON.stringify(row).includes(NUMBERS[2].token), false, 'encrypted in the database');

    // Wrong combinations are refused and change nothing.
    let r = await api('POST', '/api/accounts/3/connect', { access_token: NUMBERS[2].token, phone_number_id: NUMBERS[3].phoneId, waba_id: NUMBERS[3].waba });
    assert.equal(r.status, 400);
    r = await api('POST', '/api/accounts/3/connect', { access_token: NUMBERS[2].token, phone_number_id: NUMBERS[2].phoneId, waba_id: NUMBERS[2].waba });
    assert.equal(r.status, 409, 'one number cannot be connected twice');
    r = await api('POST', '/api/accounts/3/connect', { access_token: 'x'.repeat(30), phone_number_id: NUMBERS[3].phoneId, waba_id: NUMBERS[3].waba });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /did not accept the access token/);
    assert.equal((await api('GET', '/api/accounts')).data.accounts[2].phone_number_id, NUMBERS[3].phoneId);
  });

  test('2-4. simultaneous messages on all five: every reply leaves from the number that was written to, with the same AI instructions', async () => {
    await aiOnly();
    await api('PATCH', '/api/settings', { ai_extra_instructions: 'Always mention the 7-day exchange.' });
    for (const s of SLOTS) t.mocks.gemini.script.push(() => say(`reply ${s}`));
    await Promise.all(SLOTS.map((s) => t.sendWebhook(from(s, `92300000000${s}`, `salam from ${s}`))));
    for (const s of SLOTS) {
      const out = wa.sent.filter((m) => m.slot === s);
      assert.equal(out.length, 1, `account ${s} answered once`);
      assert.equal(out[0].to, `92300000000${s}`, 'to its own customer');
      assert.ok(wa.reads.some((r) => r.slot === s), 'read receipt from the same number');
    }
    const prompts = t.mocks.gemini.requests.map((r) => r.body.systemInstruction.parts[0].text.split('# Current customer profile')[0]);
    assert.deepEqual((await api('GET', '/api/accounts')).data.accounts.map((a) => a.replies_this_month), [1, 1, 1, 1, 1]);
    assert.equal(prompts.length, 5);
    assert.equal(new Set(prompts).size, 1, 'one personality, one knowledge base');
    assert.match(prompts[0], /Always mention the 7-day exchange/);
  });

  test('5. business information changed once applies to all accounts', async () => {
    await aiOnly();
    await api('PATCH', '/api/settings', { business_info: 'We moved to Gulberg, Lahore.' });
    for (const s of SLOTS) {
      t.mocks.gemini.script.push(say('ok'));
      await t.sendWebhook(from(s, '923001234567', 'where are you?'));
      assert.match(t.mocks.gemini.requests.at(-1).body.systemInstruction.parts[0].text, /We moved to Gulberg/);
    }
  });

  test('6. a product added once is available to the AI on every account', async () => {
    await aiOnly();
    await newProduct();
    for (const s of SLOTS) {
      t.mocks.gemini.script.push(call('search_products', { query: 'kayano' }), say('Yes, we have it.'));
      await t.sendWebhook(from(s, '923001234567', 'kayano hai?'));
      assert.equal(lastToolResponse(t.mocks.gemini, 'search_products').results[0].product_id, 'RV-9');
    }
    assert.equal((await rows('select count(*)::int as n from products'))[0].n, 1, 'no copies');
  });

  test('7-8. one last pair, approved on two numbers at the same moment: one sale, no overselling, stock updated everywhere', async () => {
    await configurePayment(api);
    await newProduct();
    const a = await readyOrder(1, '923001110001', '0451111111');
    const b = await readyOrder(3, '923001110003', '0453333333');
    await Promise.all([t.sendWebhook(a.approve), t.sendWebhook(b.approve)]);
    const orders = await rows('select id, account_id, status, stock_deducted from orders order by id');
    assert.equal(orders.filter((o) => o.status === 'confirmed').length, 1);
    assert.equal((await rows('select quantity from products'))[0].quantity, 0);
    const winner = orders.find((o) => o.status === 'confirmed');
    const sales = await rows(`select * from inventory_movements where reason = 'sale'`);
    assert.equal(sales.length, 1);
    assert.deepEqual([sales[0].change, sales[0].quantity_after, sales[0].account_id, sales[0].order_id], [-1, 0, winner.account_id, winner.id], 'the sale names its WhatsApp account');
    assert.ok((await rows(`select 1 from admin_notifications where type = 'low_stock' and title like '%sold out%'`)).length, 'the team is told');

    // Every other account now sees it as sold.
    await aiOnly();
    for (const s of [2, 4, 5]) {
      t.mocks.gemini.script.push(call('get_product_details', { product_id: 'RV-9' }), say('sold'));
      await t.sendWebhook(from(s, '923007654321', 'RV-9?'));
      assert.equal(lastToolResponse(t.mocks.gemini, 'get_product_details').product.quantity_in_stock, 0);
    }
    // Cancelling puts the pair back once and is recorded for the same account.
    await api('POST', `/api/orders/${winner.id}/status`, { status: 'cancelled', note: 'refund 520', notify_customer: false });
    assert.equal((await rows('select quantity from products'))[0].quantity, 1);
    const report = (await api('GET', '/api/stock/report')).data;
    assert.deepEqual(report.sold_by_account, [{ account_id: winner.account_id, sold: 1, came_back: 1 }]);
  });

  test('9-11. the same person on two numbers is two customers with separate chats, and the AI sees only its own chat', async () => {
    await aiOnly();
    t.mocks.gemini.script.push(call('save_customer_details', { name: 'Bilal', city: 'Multan' }), say('Shukriya Bilal'));
    await t.sendWebhook(from(1, '923009990000', 'my secret address is Street 77'));
    t.mocks.gemini.script.push(say('Hello'));
    await t.sendWebhook(from(2, '923009990000', 'hello'));
    const prompt = JSON.stringify(t.mocks.gemini.requests.at(-1).body);
    assert.equal(/Street 77|Multan|Bilal/.test(prompt), false, 'nothing of account 1 reaches the chat on account 2');
    const cs = await rows('select id, account_id, name from customers order by account_id');
    assert.deepEqual(cs.map((c) => [c.account_id, c.name]), [[1, 'Bilal'], [2, null]]);

    const one = (await api('GET', '/api/conversations?account=1')).data;
    const two = (await api('GET', '/api/conversations?account=2')).data;
    assert.equal(one.length, 1);
    assert.equal(two.length, 1);
    assert.notEqual(one[0].id, two[0].id);
    assert.equal((await api('GET', '/api/conversations')).data.length, 2);
    assert.equal((await api('GET', '/api/customers?account=2')).data.total, 1);
    const found = (await api('GET', '/api/messages/search?q=street%2077')).data;
    assert.deepEqual(found.map((m) => m.account_id), [1]);
    assert.equal((await api('GET', '/api/messages/search?q=street%2077&account=2')).data.length, 0);
    // The database itself refuses a chat or an order that mixes two accounts.
    const [fresh] = await rows(`insert into customers (account_id, wa_id) values (1, '923005556677') returning id`);
    await assert.rejects(t.pool.query('insert into conversations (customer_id, account_id) values ($1, 2)', [fresh.id]), /foreign key/);
    await assert.rejects(t.pool.query(`update conversations set account_id = 3 where customer_id = $1`, [cs[0].id]), /foreign key/);
    const { sendToCustomer } = await import('../src/services/messaging.js');
    const [c1] = await rows('select * from customers where account_id = 1');
    const [v2] = await rows('select * from conversations where account_id = 2');
    await assert.rejects(sendToCustomer({ conversation: v2, customer: c1, sender: 'admin', text: 'x' }), /different WhatsApp accounts/);
  });

  test('14. shared automation: a follow-up rule set once runs on every account, through its own number', async () => {
    await api('PATCH', '/api/settings', { followup_message: 'Still looking?', followup_delay_hours: 6 });
    for (const s of SLOTS) await t.sendWebhook(from(s, `92300111000${s}`, 'hi'));
    await t.pool.query(`update conversations set last_inbound_at = now() - interval '8 hours', last_outbound_at = now() - interval '7 hours', last_message_at = now() - interval '7 hours'`);
    await t.pool.query(`update customers set last_inbound_at = now() - interval '8 hours'`);
    wa.sent.length = 0;
    wa.down[4] = { status: 401, json: { error: { message: 'Session has expired', code: 190 } } };
    const { runFollowups } = await import('../src/jobs/followups.js');
    const r = await runFollowups();
    assert.equal(r.sent, 4);
    for (const s of [1, 2, 3, 5]) assert.deepEqual(wa.sent.filter((m) => m.slot === s).map((m) => [m.to, m.text.body]), [[`92300111000${s}`, 'Still looking?']]);
  });

  test('15-17. orders and figures per account and for the whole business', async () => {
    await configurePayment(api);
    await newProduct({ quantity: 5 });
    const a = await readyOrder(2, '923001110002', '0452222222');
    await t.sendWebhook(a.approve);
    const b = await readyOrder(5, '923001110005', '0455555555');
    await t.sendWebhook(b.approve);
    assert.deepEqual((await api('GET', '/api/orders?account=2')).data.items.map((o) => o.account_id), [2]);
    assert.equal((await api('GET', '/api/orders')).data.total, 2);
    const ov = async (q) => (await api('GET', `/api/overview${q}`)).data;
    assert.equal(Number((await ov('')).orders.revenue), 18000);
    assert.equal(Number((await ov('?account=2')).orders.revenue), 9000);
    assert.equal(Number((await ov('?account=3')).orders.revenue), 0);
    const an = (await api('GET', '/api/analytics?days=30&account=5')).data;
    assert.equal(Number(an.channels.retail_orders), 1);
    assert.equal(Number(an.funnel.confirmed), 1);
    assert.equal(Number(an.payments.verified), 1);
    const cmp = (await api('GET', '/api/analytics/accounts?days=30')).data.accounts;
    assert.deepEqual(cmp.map((x) => [x.id, Number(x.orders), Number(x.revenue)]), [[1, 0, 0], [2, 1, 9000], [3, 0, 0], [4, 0, 0], [5, 1, 9000]]);
    // Exactly one confirmation left, and through the right number.
    assert.equal(texts(2).filter((x) => /confirm/i.test(x) && x.includes(a.order.order_number)).length > 0, true);
    assert.equal(texts(5).some((x) => x.includes(a.order.order_number)), false);
  });

  test('18. human takeover, manual reply, assignment and notes stay on the chat\'s own number', async () => {
    await aiOnly();
    t.mocks.gemini.script.push(say('hello'));
    await t.sendWebhook(from(4, '923004440000', 'salam'));
    const [conv] = (await api('GET', '/api/conversations?account=4')).data;
    await api('POST', `/api/conversations/${conv.id}/takeover`);
    wa.sent.length = 0;
    await t.sendWebhook(from(4, '923004440000', 'are you there?'));
    assert.equal(wa.sent.length, 0, 'the AI is silent');
    assert.equal((await api('POST', `/api/conversations/${conv.id}/messages`, { text: 'Ji, main Ahmed' })).status, 201);
    assert.deepEqual(wa.sent.map((m) => [m.slot, m.to]), [[4, '923004440000']]);
    await api('POST', `/api/conversations/${conv.id}/notes`, { body: 'Wants size 43' });
    const me = (await api('GET', '/api/auth/me')).data.admin;
    await api('POST', `/api/conversations/${conv.id}/assign`, { admin_id: me.id });
    const full = (await api('GET', `/api/conversations/${conv.id}`)).data;
    assert.equal(full.notes[0].body, 'Wants size 43');
    assert.equal(full.conversation.assigned_to, me.id);
    assert.equal(full.account.id, 4);
    assert.equal(full.assignments.length, 1);
    assert.equal((await api('GET', '/api/conversations?assigned=me')).data.length, 1);
    assert.equal(wa.sent.length, 1, 'notes are never sent');
  });

  test('19. an expired token stops only its own account; the team is told once; a new token brings it back', async () => {
    await aiOnly();
    wa.down[2] = { status: 401, json: { error: { message: 'Session has expired', code: 190 } } };
    for (let i = 0; i < 2; i++) {
      t.mocks.gemini.script.push(say('A'), say('A'));
      await t.sendWebhook(from(2, '923002220000', `hi ${i}`));
      await t.sendWebhook(from(3, '923003330000', `hi ${i}`));
    }
    assert.equal(wa.sent.filter((m) => m.slot === 3).length, 2, 'account 3 keeps answering');
    assert.equal(wa.sent.filter((m) => m.slot === 2).length, 0);
    const failed = await rows(`select status, error from messages where direction = 'outbound' and status = 'failed'`);
    assert.equal(failed.length, 2, 'never recorded as sent');
    let acc = (await api('GET', '/api/accounts')).data.accounts;
    assert.deepEqual(acc.map((a) => a.status).slice(1, 3), ['token_expired', 'connected']);
    assert.equal((await rows(`select 1 from admin_notifications where type = 'whatsapp_account_problem'`)).length, 1);
    const checks = (await api('POST', '/api/accounts/check')).data.results;
    assert.deepEqual(checks.map((c) => c.ok), [true, false, true, true, true]);
    delete wa.down[2];
    await connectAll(api, [2]);
    acc = (await api('GET', '/api/accounts')).data.accounts;
    assert.equal(acc[1].status, 'connected');
    // A temporary token is accepted, but its end date is shown.
    wa.expires[3] = Math.floor(Date.now() / 1000) + 3600;
    assert.match((await api('POST', '/api/accounts/3/connect', { access_token: NUMBERS[3].token, phone_number_id: NUMBERS[3].phoneId, waba_id: NUMBERS[3].waba })).data.warnings[0], /expires/);
  });

  test('20-21. repeated webhooks are answered once; a slow account does not delay the others; unknown numbers and foreign apps are ignored', async () => {
    await aiOnly();
    t.mocks.gemini.script.push(say('once'));
    const msg = from(2, '923002220000', 'hi');
    await Promise.all([t.sendWebhook(msg), t.sendWebhook(msg), t.sendWebhook(msg)]);
    assert.equal(wa.sent.length, 1);

    // One payload with a slow account 4 and a fast account 5.
    wa.delay[4] = 1200;
    t.mocks.gemini.script.push(say('fast'), say('slow'));
    const both = from(4, '923004440000', 'hi');
    both.entry.push(...from(5, '923005550000', 'hi').entry);
    wa.sent.length = 0;
    const pending = t.sendWebhook(both);
    await new Promise((r) => setTimeout(r, 700));
    assert.deepEqual(wa.sent.map((m) => m.slot), [5], 'account 5 was answered while account 4 still waits');
    await pending;
    assert.deepEqual(wa.sent.map((m) => m.slot).sort(), [4, 5]);

    const before = (await rows('select count(*)::int as n from customers'))[0].n;
    await t.sendWebhook(t.inbound('923008880000', { type: 'text', text: { body: 'hi' } }, { phoneId: '999999999' }));
    assert.equal((await rows('select count(*)::int as n from customers'))[0].n, before, 'an unknown number is never put into some account');
    assert.ok((await rows(`select 1 from error_logs where source = 'webhook.unknown_number'`)).length);

    // Account 3 moves to another Meta app: only that app's signature is accepted for it, and only for it.
    const secret = 'ab'.repeat(16);
    await api('POST', '/api/accounts/3/connect', { access_token: NUMBERS[3].token, phone_number_id: NUMBERS[3].phoneId, waba_id: NUMBERS[3].waba, app_secret: secret });
    const count = async (slot) => (await rows('select count(*)::int as n from customers where account_id = $1', [slot]))[0].n;
    await t.sendWebhook(from(3, '923003331111', 'main app'));
    assert.equal(await count(3), 0);
    t.mocks.gemini.script.push(say('ok'));
    await t.sendWebhook(from(3, '923003331111', 'own app'), { secret });
    assert.equal(await count(3), 1);
    const n2 = await count(2);
    await t.sendWebhook(from(2, '923002229999', 'forged with app 3'), { secret });
    assert.equal(await count(2), n2);
    assert.equal((await t.sendWebhook(from(2, '923002229999', 'x'), { secret: 'cd'.repeat(16) })).status, 401);
  });

  test('delivery receipts change only messages of the number they came for', async () => {
    await aiOnly();
    t.mocks.gemini.script.push(say('hello'));
    await t.sendWebhook(from(2, '923002220000', 'hi'));
    const status = (slot) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: NUMBERS[slot].phoneId }, statuses: [{ id: wa.sent[0].id, status: 'read' }] } }] }] });
    const now = async () => (await rows('select status from messages where wa_message_id = $1', [wa.sent[0].id]))[0].status;
    await t.sendWebhook(status(3));
    assert.equal(await now(), 'sent');
    await t.sendWebhook(status(2));
    assert.equal(await now(), 'read');
  });

  test('22. team members with selected accounts cannot see or change anything of the others', async () => {
    await configurePayment(api);
    await newProduct({ quantity: 3 });
    const own = await readyOrder(2, '923001110002', '0452222222');
    const other = await readyOrder(3, '923001110003', '0453333333');
    const add = await api('POST', '/api/team', { email: 'sara@test.pk', name: 'Sara', role: 'agent', permissions: ['customers', 'orders', 'approve_payments', 'dispatch', 'analytics', 'marketing', 'inventory'], account_ids: [2], password: PASSWORD });
    assert.equal(add.status, 201);
    const sara = await t.login({ email: 'sara@test.pk', password: PASSWORD });
    assert.deepEqual((await sara('GET', '/api/accounts')).data.accounts.map((a) => a.id), [2]);
    assert.equal(JSON.stringify((await sara('GET', '/api/accounts')).data).includes('phone_number_id'), false);
    for (const list of ['/api/conversations', '/api/wholesale-leads', '/api/handovers', '/api/orders/payment-queue']) {
      assert.ok((await sara('GET', list)).data.every((x) => x.account_id === 2), list);
    }
    assert.deepEqual((await sara('GET', '/api/orders')).data.items.map((o) => o.account_id), [2]);
    assert.deepEqual((await sara('GET', '/api/customers')).data.items.map((c) => c.account_id), [2]);
    assert.equal((await sara('GET', '/api/customers?account=3')).status, 403);
    assert.equal((await sara('GET', '/api/overview')).data.customers.total, 1);
    assert.deepEqual((await sara('GET', '/api/analytics/accounts')).data.accounts.map((a) => a.id), [2]);

    const [conv] = await rows('select id from conversations where account_id = 3');
    const o = other.order.id;
    const tries = [
      ['GET', `/api/orders/${o}`], ['PATCH', `/api/orders/${o}`, { notes: 'x' }], ['PATCH', `/api/orders/${o}abc`, { notes: 'x' }],
      ['POST', `/api/orders/${o}/status`, { status: 'cancelled', note: 'x' }], ['POST', `/api/orders/${o}/payment/verify`, { transaction_ref: '0459999999', amount: 520 }],
      ['GET', `/api/customers/${other.customer.id}`], ['PATCH', `/api/customers/${other.customer.id}`, { notes: 'x' }],
      ['GET', `/api/conversations/${conv.id}`], ['POST', `/api/conversations/${conv.id}/messages`, { text: 'x' }],
      ['POST', `/api/conversations/${conv.id}/takeover`], ['POST', `/api/conversations/${conv.id}/notes`, { body: 'x' }],
      ['GET', `/api/conversations/${conv.id}/recommendations`],
    ];
    for (const [m, path, body] of tries) assert.equal((await sara(m, path, body)).status, 404, `${m} ${path}`);
    assert.equal((await sara('GET', `/api/orders/${own.order.id}`)).status, 200);
    // Owner-only areas, and no login at all.
    assert.equal((await sara('POST', '/api/accounts/2/connect', {})).status, 403);
    assert.equal((await sara('PATCH', '/api/accounts/2', { enabled: false })).status, 403);
    assert.equal((await sara('GET', '/api/audit')).status, 403);
    assert.equal((await fetch(`${t.base}/api/accounts`)).status, 401);
    assert.equal((await fetch(`${t.base}/api/campaigns`)).status, 401);
    // A campaign cannot be used as a way around it.
    assert.equal((await sara('POST', '/api/campaigns/preview', { template_name: 'new_arrivals', template_language: 'en', template_params: ['x'], account_ids: [2, 3], audience: {} })).status, 403);
    // The chat cannot be given to someone without access.
    assert.equal((await api('POST', `/api/conversations/${conv.id}/assign`, { admin_id: add.data.id })).status, 400);
    const log = (await api('GET', '/api/audit')).data;
    assert.ok(log.some((l) => l.action === 'team_member_added' && l.target === 'sara@test.pk'));
    assert.ok(log.some((l) => l.action === 'whatsapp_account_connected'));
    assert.equal(JSON.stringify(log).includes(PASSWORD), false);
  });

  test('22b. resuming the AI in all chats stays inside the chosen account and the accounts of the member', async () => {
    for (const slot of [1, 2, 3]) await t.sendWebhook(from(slot, `92300111000${slot}`, 'mujhe kisi insaan se baat karni hai'));
    const paused = async () => (await rows(`select account_id from conversations where mode = 'human' order by 1`)).map((r) => r.account_id);
    assert.deepEqual(await paused(), [1, 2, 3]);
    await api('POST', '/api/team', { email: 'sara@test.pk', name: 'Sara', role: 'agent', permissions: ['customers'], account_ids: [2], password: PASSWORD });
    const sara = await t.login({ email: 'sara@test.pk', password: PASSWORD });
    assert.equal((await sara('POST', '/api/conversations/resume-all?account=3', {})).status, 403);
    assert.equal((await sara('GET', '/api/conversations/paused')).data.paused, 1);
    assert.deepEqual((await sara('POST', '/api/conversations/resume-all', {})).data, { resumed: 1 });
    assert.deepEqual(await paused(), [1, 3]);
    assert.deepEqual((await api('POST', '/api/conversations/resume-all?account=3', {})).data, { resumed: 1 });
    assert.deepEqual(await paused(), [1]);
    assert.equal((await rows(`select 1 from human_handover where status = 'active'`)).length, 1);
  });

  test('switching an account off keeps incoming messages but sends nothing; its customers stay', async () => {
    await aiOnly();
    await api('PATCH', '/api/accounts/2', { enabled: false, name: 'Lahore' });
    await t.sendWebhook(from(2, '923002220000', 'hi'));
    assert.equal(wa.sent.length, 0);
    const [conv] = (await api('GET', '/api/conversations?account=2')).data;
    assert.equal(conv.needs_attention, true);
    const r = await api('POST', `/api/conversations/${conv.id}/messages`, { text: 'x' });
    assert.equal(r.status, 502);
    assert.match(r.data.error, /Lahore is switched off/);
    // A used slot is not silently given another number.
    const move = await api('POST', '/api/accounts/2/connect', { access_token: NUMBERS[5].token, phone_number_id: '123450000', waba_id: NUMBERS[5].waba });
    assert.equal(move.status, 428);
    await api('POST', '/api/accounts/2/disconnect');
    assert.equal((await api('GET', '/api/customers?account=2')).data.total, 1);
    assert.equal((await rows('select token_encrypted from whatsapp_accounts where id = 2'))[0].token_encrypted, null);
  });
});

describe('campaigns', () => {
  const draft = (extra = {}) => ({
    name: 'New arrivals', template_name: 'new_arrivals', template_language: 'en', template_params: ['{name}'], account_ids: [1, 2, 3],
    audience: { consent: 'all_contacts' }, ...extra,
  });
  const finish = async () => { const { runCampaigns } = await import('../src/services/campaigns.js'); await new Promise((r) => setTimeout(r, 150)); return runCampaigns({ budgetMs: 5000 }); };

  test('12-13. one shared campaign: each customer once, from their own number, with a delivery log per account', async () => {
    await api('PATCH', '/api/settings', { welcome_enabled: false, ai_enabled: false });
    for (const s of [1, 2, 3]) await t.sendWebhook(from(s, `92300700000${s}`, 'hi', { name: `Ali${s} Khan` }));
    await t.sendWebhook(from(4, '923007000004', 'hi')); // not part of the campaign
    await t.sendWebhook(from(1, '923007000009', 'hi'));
    await t.sendWebhook(from(2, '923007000009', 'hi')); // the same person on two numbers
    await t.sendWebhook(from(1, '923007000008', 'hi'));
    await t.sendWebhook(from(4, '923007000008', 'stop')); // opted out on another number: counts everywhere
    wa.sent.length = 0;

    const p = (await api('POST', '/api/campaigns/preview', draft())).data;
    assert.deepEqual({ matched: p.matched, recipients: p.recipients, opted_out: p.opted_out, on_another_number: p.on_another_number, by_account: p.by_account },
      { matched: 6, recipients: 4, opted_out: 1, on_another_number: 1, by_account: { 1: 1, 2: 2, 3: 1 } });
    assert.equal((await api('POST', '/api/campaigns/preview', draft({ audience: { consent: 'opted_in' } }))).data.recipients, 0, 'default: only customers who agreed');

    const c = (await api('POST', '/api/campaigns', draft())).data;
    assert.equal((await api('POST', `/api/campaigns/${c.id}/launch`, {})).status, 400, 'the permission must be stated');
    const clicks = await Promise.all([1, 2, 3].map(() => api('POST', `/api/campaigns/${c.id}/launch`, { consent_note: 'They ticked the box in our shop' })));
    assert.deepEqual(clicks.map((r) => r.status).sort(), [200, 409, 409], 'three clicks start it once');
    await finish();
    assert.equal(wa.sent.length, 4);
    assert.equal(new Set(wa.sent.map((m) => m.to)).size, 4);
    for (const s of [1, 3]) assert.deepEqual(wa.sent.filter((m) => m.slot === s).map((m) => m.to), [`92300700000${s}`]);
    assert.equal(wa.sent.find((m) => m.slot === 3).template.components[0].parameters[0].text, 'Ali3');
    const done = (await api('GET', `/api/campaigns/${c.id}`)).data;
    assert.equal(done.status, 'completed');
    assert.deepEqual(done.results.map((r) => [r.account_id, r.sent, r.failed]), [[1, 1, 0], [2, 2, 0], [3, 1, 0]]);
    const [msg] = await rows(`select body from messages where metadata->>'campaign_id' is not null order by id limit 1`);
    assert.match(msg.body, /^Hi \w+, new pairs have arrived/, 'the chat shows the real text');

    // The same template again: everybody just had it.
    const again = (await api('POST', '/api/campaigns', draft({ name: 'Again' }))).data;
    assert.equal((await api('POST', `/api/campaigns/${again.id}/launch`, { consent_note: 'They ticked the box' })).status, 409);
    assert.equal(wa.sent.length, 4);
  });

  test('a broken account keeps its recipients waiting while the others finish; the template must be approved everywhere', async () => {
    await api('PATCH', '/api/settings', { welcome_enabled: false, ai_enabled: false });
    for (const s of [1, 2, 3]) await t.sendWebhook(from(s, `92300700000${s}`, 'start'));
    wa.templates[NUMBERS[3].waba][0].status = 'PENDING';
    const c = (await api('POST', '/api/campaigns', draft({ audience: { consent: 'opted_in' } }))).data;
    const r = await api('POST', `/api/campaigns/${c.id}/launch`, {});
    assert.equal(r.status, 409);
    assert.match(r.data.error, /PENDING in WhatsApp 3/);
    wa.templates[NUMBERS[3].waba][0].status = 'APPROVED';
    wa.sent.length = 0;
    assert.equal((await api('POST', `/api/campaigns/${c.id}/launch`, {})).status, 200, 'START counts as consent');
    await finish();
    assert.equal(wa.sent.length, 3);

    // Second campaign with another template; the token of account 2 dies after the check.
    for (const waba of ['999', '92000', '93000']) wa.templates[waba].push({ ...structuredClone(wa.templates[waba][0]), name: 'eid_offer' });
    const c2 = (await api('POST', '/api/campaigns', draft({ name: 'Eid', template_name: 'eid_offer', audience: { consent: 'opted_in' } }))).data;
    const base = t.mocks.graph.handler;
    t.mocks.graph.handler = (req, url, raw) => (req.method === 'POST' && url.pathname.includes(NUMBERS[2].phoneId)
      ? { status: 400, json: { error: { message: 'API access blocked.', code: 200 } } } : base(req, url, raw));
    wa.sent.length = 0;
    await api('POST', `/api/campaigns/${c2.id}/launch`, {});
    await finish();
    let k = (await api('GET', `/api/campaigns/${c2.id}`)).data;
    assert.equal(k.status, 'sending');
    assert.deepEqual(k.results.map((x) => [x.account_id, x.sent, x.waiting]), [[1, 1, 0], [2, 0, 1], [3, 1, 0]]);
    t.mocks.graph.handler = base;
    await finish();
    k = (await api('GET', `/api/campaigns/${c2.id}`)).data;
    assert.equal(k.status, 'completed');
    assert.deepEqual(wa.sent.map((m) => m.slot).sort(), [1, 2, 3], 'nobody twice, nobody missed');
  });

  test('templates can be copied to other business accounts for approval', async () => {
    const r = await api('POST', '/api/campaigns/templates/copy', { from: 1, to: [2, 3], name: 'new_arrivals', language: 'en' });
    assert.deepEqual(r.data.results.map((x) => [x.account_id, x.ok, x.status]), [[2, true, 'PENDING'], [3, true, 'PENDING']]);
    assert.deepEqual(wa.created.map((x) => x.waba), ['92000', '93000']);
  });
});

describe('shared configuration and stock', () => {
  test('settings versions: every change is kept, can be compared and restored; two editors do not overwrite each other', async () => {
    const start = (await api('GET', '/api/settings')).data;
    await configurePayment(api);
    await api('PATCH', '/api/settings', { business_info: 'Version A' });
    const seen = (await api('GET', '/api/settings')).data.version;
    await api('PATCH', '/api/settings', { business_info: 'Version B', expected_version: seen });
    const clash = await api('PATCH', '/api/settings', { business_info: 'Version C', expected_version: seen });
    assert.equal(clash.status, 409);
    assert.equal((await api('PATCH', '/api/settings', { delivery_info: 'Other field', expected_version: seen })).status, 200, 'another field is no conflict');
    const versions = (await api('GET', '/api/settings/versions')).data;
    const a = versions.find((v) => v.id === seen);
    const diff = (await api('GET', `/api/settings/versions/${a.id}`)).data;
    assert.deepEqual(diff.map((d) => d.key).sort(), ['business_info', 'delivery_info']);
    const back = await api('POST', `/api/settings/versions/${a.id}/restore`);
    assert.equal(back.data.settings.business_info, 'Version A');
    assert.equal(back.data.settings.delivery_info, start.settings.delivery_info);
    assert.equal(back.data.settings.payment_account_title, 'TEST ACCOUNT HOLDER', 'payment details are never touched by a restore');
    assert.equal((await rows(`select count(*)::int as n from config_versions where snapshot ? 'payment_account_number'`))[0].n, 0);
  });

  test('every stock change is in the history with person and reason; an old form cannot overwrite a sale', async () => {
    const p = (await newProduct({ quantity: 5 })).data;
    await api('POST', `/api/products/${p.id}/stock`, { change: -2, note: 'Sold in the shop' });
    assert.equal((await api('POST', `/api/products/${p.id}/stock`, { change: -9, note: 'too many' })).status, 409);
    await api('PATCH', `/api/products/${p.id}`, { quantity: 4, quantity_was: 3 });
    assert.equal((await api('PATCH', `/api/products/${p.id}`, { quantity: 9, quantity_was: 3 })).status, 409);
    await api('POST', '/api/inventory/bulk', { action: 'update', ids: [p.id], patch: { quantity: 1 } });
    const m = (await api('GET', `/api/stock/movements?product_id=${p.id}`)).data.items;
    assert.deepEqual(m.map((x) => [x.reason, x.change, x.quantity_after]), [['adjustment', -3, 1], ['adjustment', 1, 4], ['adjustment', -2, 3], ['created', 5, 5]]);
    assert.ok(m.every((x) => x.actor === 'owner@test.pk'));
    assert.equal(m[2].note, 'Sold in the shop');
  });

  test('VIP customers are recognised per account by the shared rule', async () => {
    await configurePayment(api, { vip_min_orders: 1 });
    await newProduct({ quantity: 3 });
    const a = await readyOrder(2, '923001110002', '0452222222');
    await t.sendWebhook(from(3, '923001110002', 'hi'));
    await t.sendWebhook(a.approve);
    const cs = await rows('select account_id, tags from customers order by account_id');
    assert.deepEqual(cs.map((c) => [c.account_id, c.tags.includes('vip')]), [[2, true], [3, false]]);
    assert.ok((await rows(`select 1 from admin_notifications where type = 'vip_customer'`)).length);
  });
});
