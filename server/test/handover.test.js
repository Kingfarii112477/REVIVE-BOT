import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { call, say, setupApp } from './helpers.js';
import { button, configurePayment, placeOrder } from './flow.js';

let t;
before(async () => { t = await setupApp(); });
after(async () => { await t.close(); });
const C = '923005556677';
beforeEach(async () => {
  await t.reset();
  await t.sendWebhook(t.text(C, 'salam'));
});

describe('human handover', () => {
  test('customer asking for a human pauses the AI, notifies admin, and admin can resume', async () => {
    await t.sendWebhook(t.text(C, 'mujhe kisi insaan se baat karni hai'));
    let { rows: [conv] } = await t.pool.query('select * from conversations');
    assert.equal(conv.mode, 'human');
    assert.match(t.mocks.graph.sent.at(-1).text.body, /connecting you/);
    const { rows: [h] } = await t.pool.query('select * from human_handover');
    assert.equal(h.status, 'active');
    assert.equal(h.triggered_by, 'keyword');
    assert.equal(h.category, 'customer_request');

    // While paused, the AI does not answer; conversation history is still stored.
    const sentBefore = t.mocks.graph.sent.length;
    await t.sendWebhook(t.text(C, 'hello? koi hai?'));
    assert.equal(t.mocks.gemini.requests.length, 0);
    assert.equal(t.mocks.graph.sent.length, sentBefore);
    const { rows: msgs } = await t.pool.query(`select count(*)::int as n from messages where direction = 'inbound'`);
    assert.equal(msgs[0].n, 3);

    const api = await t.login();
    const list = await api('GET', '/api/handovers');
    assert.equal(list.data.length, 1);
    const reply = await api('POST', `/api/conversations/${conv.id}/messages`, { text: 'Ji main Ahmed, REVIVE PK se. Batayein?' });
    assert.equal(reply.status, 201);
    assert.equal(t.mocks.graph.sent.at(-1).text.body, 'Ji main Ahmed, REVIVE PK se. Batayein?');

    const resumed = await api('POST', `/api/conversations/${conv.id}/resume`, {});
    assert.equal(resumed.data.mode, 'ai');
    ({ rows: [conv] } = await t.pool.query('select * from conversations'));
    assert.equal(conv.mode, 'ai');
    const { rows: [h2] } = await t.pool.query('select * from human_handover');
    assert.equal(h2.status, 'resolved');

    t.mocks.gemini.script.push(say('Ji, main madad kar sakta hoon!'));
    await t.sendWebhook(t.text(C, 'sneakers chahiye'));
    assert.equal(t.mocks.gemini.requests.length, 1);
    // The admin message appears in the AI history so it knows what the team said.
    const hist = JSON.stringify(t.mocks.gemini.requests[0].body.contents);
    assert.match(hist, /Ji main Ahmed/);
  });

  test('a data deletion request goes to a human instead of the AI', async () => {
    await t.sendWebhook(t.text(C, 'Please DELETE MY DATA'));
    const { rows: [conv] } = await t.pool.query('select * from conversations');
    assert.equal(conv.mode, 'human');
    assert.equal(t.mocks.gemini.requests.length, 0);
    const { rows: [h] } = await t.pool.query('select * from human_handover');
    assert.equal(h.triggered_by, 'keyword');
  });

  test('a payment dispute is handed to the team; a screenshot sent during the handover is still stored for verification', async () => {
    const api = await t.login();
    await configurePayment(api);
    await t.pool.query(`insert into products (sku, name, sizes, price, quantity) values ('RV-9', 'Test Shoe', '{42}', 3000, 2)`);
    const order = await placeOrder(t, { wa: C });
    await t.sendWebhook(button(t, C, `agree_terms:${order.order_number}`));
    t.mocks.gemini.script.push(call('request_human_handover', { reason: 'Customer says they paid twice', category: 'payment_dispute', order_number: order.order_number }));
    await t.sendWebhook(t.text(C, 'maine do baar payment kar di hai'));
    const { rows: [conv] } = await t.pool.query('select mode from conversations');
    assert.equal(conv.mode, 'human');
    const { rows: [h] } = await t.pool.query('select * from human_handover');
    assert.equal(h.category, 'payment_dispute');
    assert.equal(h.triggered_by, 'ai');
    assert.match(h.reason, /ORD-1001/);

    // In human mode the AI stays silent, but the screenshot is still fingerprinted and queued for the team.
    const sentBefore = t.mocks.graph.sent.length;
    t.mocks.graph.media['shot-x'] = { mimeType: 'image/jpeg', buffer: Buffer.from('jpeg:x') };
    t.mocks.gemini.script.push(say(JSON.stringify({ is_payment_receipt: true, amount: 520, transaction_id: '0457776665', looks_edited: false })));
    await t.sendWebhook(t.inbound(C, { type: 'image', image: { id: 'shot-x', mime_type: 'image/jpeg', caption: 'TID 0457776665' } }));
    const { rows: [o] } = await t.pool.query('select status, payment_status from orders');
    assert.equal(o.status, 'payment_verification');
    assert.equal(o.payment_status, 'awaiting_verification');
    const { rows: [proof] } = await t.pool.query('select status, length(image) as bytes from payment_proofs');
    assert.equal(proof.status, 'received');
    assert.ok(proof.bytes > 0);
    assert.ok(t.mocks.graph.sent.slice(sentBefore).every((m) => !/screenshot .* received/i.test(m.text?.body || '')), 'no automatic reply in human mode');
    const n = await api('GET', '/api/notifications');
    assert.ok(n.data.items.some((x) => x.type === 'payment_submitted'));
  });

  test('admin takeover from the dashboard pauses the AI', async () => {
    const api = await t.login();
    const { rows: [conv] } = await t.pool.query('select id from conversations');
    const r = await api('POST', `/api/conversations/${conv.id}/takeover`, {});
    assert.equal(r.data.mode, 'human');
    await t.sendWebhook(t.text(C, 'price?'));
    assert.equal(t.mocks.gemini.requests.length, 0);
    const n = await api('GET', '/api/notifications');
    assert.ok(n.data.items.some((x) => x.type === 'human_message'));
  });

  test('one tap gives every paused chat back to the AI, without writing to the customers', async () => {
    await t.sendWebhook(t.text(C, 'mujhe kisi insaan se baat karni hai'));
    await t.sendWebhook(t.text('923001112233', 'Please DELETE MY DATA'));
    await t.sendWebhook(t.text('923001112244', 'salam'));
    const api = await t.login();
    await t.sendWebhook(t.text(C, 'hello? koi hai?'));
    assert.deepEqual((await api('GET', '/api/conversations/paused')).data, { paused: 2, unanswered: 1 });
    const [messages, ai] = [t.mocks.graph.sent.length, t.mocks.gemini.requests.length];

    const r = await api('POST', '/api/conversations/resume-all', {});
    assert.equal(r.status, 200);
    assert.deepEqual(r.data, { resumed: 2 });
    assert.equal((await t.pool.query(`select count(*)::int n from conversations where mode = 'human' or needs_attention`)).rows[0].n, 0);
    const { rows } = await t.pool.query('select status, resolved_by, resolved_at from human_handover');
    assert.equal(rows.length, 2);
    assert.ok(rows.every((h) => h.status === 'resolved' && h.resolved_by && h.resolved_at));
    assert.equal(t.mocks.graph.sent.length, messages, 'nothing is sent by the button');
    assert.equal(t.mocks.gemini.requests.length, ai, 'the AI waits for the next message');
    assert.deepEqual((await api('POST', '/api/conversations/resume-all', {})).data, { resumed: 0 });
  });

  test('a member without access to customer chats cannot resume them', async () => {
    const api = await t.login();
    await api('POST', '/api/team', { email: 'stock@test.pk', name: 'Stock', role: 'agent', permissions: ['inventory'], account_ids: null, password: 'correct-horse-battery' });
    const stock = await t.login({ email: 'stock@test.pk' });
    assert.equal((await stock('POST', '/api/conversations/resume-all', {})).status, 403);
    assert.equal((await stock('GET', '/api/conversations/paused')).status, 403);
  });
});
