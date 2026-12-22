import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { call, say, setupApp } from './helpers.js';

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
    assert.match(hist, /team member\) Ji main Ahmed/);
  });

  test('a data deletion request goes to a human instead of the AI', async () => {
    await t.sendWebhook(t.text(C, 'Please DELETE MY DATA'));
    const { rows: [conv] } = await t.pool.query('select * from conversations');
    assert.equal(conv.mode, 'human');
    assert.equal(t.mocks.gemini.requests.length, 0);
    const { rows: [h] } = await t.pool.query('select * from human_handover');
    assert.equal(h.triggered_by, 'keyword');
  });

  test('AI-initiated handover for payment verification marks payment as awaiting verification', async () => {
    await t.pool.query(`insert into products (sku, name, sizes, price, quantity) values ('RV-1', 'Test Shoe', '{40}', 3000, 2)`);
    t.mocks.gemini.script.push(call('create_order_draft', {
      items: [{ product_id: 'RV-1', quantity: 1 }], customer_name: 'Hina', phone: '03005556677', address: 'Street 9, Model Town', city: 'Multan', payment_method: 'bank_transfer',
    }), say(''));
    await t.sendWebhook(t.text(C, 'order'));
    await t.sendWebhook(t.inbound(C, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'confirm_order:RV-1001', title: 'Confirm' } } }));
    t.mocks.gemini.script.push(call('request_human_handover', { reason: 'Customer sent payment screenshot', category: 'payment_verification', order_number: 'RV-1001' }));
    await t.sendWebhook(t.inbound(C, { type: 'image', image: { id: 'media-1', mime_type: 'image/jpeg', caption: 'payment kar di' } }));
    const { rows: [o] } = await t.pool.query('select payment_status from orders');
    assert.equal(o.payment_status, 'awaiting_verification');
    const { rows: [conv] } = await t.pool.query('select mode from conversations');
    assert.equal(conv.mode, 'human');
    const { rows: [h] } = await t.pool.query('select * from human_handover');
    assert.equal(h.category, 'payment_verification');
    assert.equal(h.triggered_by, 'ai');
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
});
