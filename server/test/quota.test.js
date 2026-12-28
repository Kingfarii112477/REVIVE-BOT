// When the free limit of the AI is used up: a clear alert, no useless requests, and the waiting customers get their answer later.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { say, setupApp } from './helpers.js';

const DAILY = 'You exceeded your current quota. \n* Quota exceeded for metric: generate_content_free_tier_requests, limit: 500, model: gemini-test, description: Generate content requests per day limit exceeded on Free Tier.\nPlease retry in 1h31m29.4s.';
const WA = '923001112233';
let t;
let config;
let recovery;
let agent;
before(async () => {
  t = await setupApp();
  ({ config } = await import('../src/config.js'));
  recovery = await import('../src/services/aiRecovery.js');
  agent = await import('../src/agent/agent.js');
});
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  await t.pool.query('truncate agent_queue');
  await t.pool.query(`insert into automation_settings (key, value) values ('welcome_enabled', 'false') on conflict (key) do update set value = excluded.value`);
  config.gemini.fallbackModel = '';
  config.gemini.paidApiKey = '';
});

const rows = async (sql, params) => (await t.pool.query(sql, params)).rows;
const full = () => { t.mocks.gemini.failWith = 429; t.mocks.gemini.failMessage = DAILY; };
const free = () => { t.mocks.gemini.failWith = null; t.mocks.gemini.failMessage = null; };
const mode = async () => (await rows('select mode from conversations order by id')).map((r) => r.mode);
const texts = () => t.mocks.graph.sent.map((m) => m.text?.body);
const recover = () => recovery.answerAfterFailure(agent.runAgent);

describe('free limit used up', () => {
  test('every model is asked once, and the alert says in plain words what to do', async () => {
    config.gemini.fallbackModel = 'gemini-spare';
    full();
    await t.sendWebhook(t.text(WA, 'size 42 hai?'));
    assert.equal(t.mocks.gemini.requests.length, 2);
    assert.deepEqual(await mode(), ['human']);
    const [n] = await rows(`select body from admin_notifications where type = 'handover'`);
    assert.match(n.body, /daily limit of Gemini is used up. Please answer this customer. From about \d+:\d\d [ap]m/i);
    assert.doesNotMatch(n.body, /googleapis|https/);
  });

  test('the customer who is still waiting is answered when the AI works again, without a second "please wait"', async () => {
    full();
    await t.sendWebhook(t.text(WA, 'size 42 hai?'));
    const before = t.mocks.graph.sent.length;
    const alerts = (await rows('select id from admin_notifications')).length;

    assert.equal(await recover(), 0);
    assert.deepEqual(await mode(), ['human'], 'still full: the team keeps the chat');
    assert.equal(t.mocks.graph.sent.length, before);
    assert.equal((await rows('select id from admin_notifications')).length, alerts);
    assert.equal((await rows(`select id from human_handover where status = 'active'`)).length, 1);

    free();
    t.mocks.gemini.script.push(say('Ji, size 42 dekh leta hoon.'));
    assert.equal(await recover(), 1);
    assert.equal(texts().at(-1), 'Ji, size 42 dekh leta hoon.');
    assert.deepEqual(await mode(), ['ai']);
    assert.equal(await recover(), 0, 'nobody is answered twice');
  });

  test('a full limit stops the round at the first chat', async () => {
    full();
    for (const wa of ['923000000001', '923000000002', '923000000003']) await t.sendWebhook(t.text(wa, 'hi'));
    const from = t.mocks.gemini.requests.length;
    await recover();
    assert.equal(t.mocks.gemini.requests.length - from, 1);
    assert.deepEqual(await mode(), ['human', 'human', 'human']);
  });

  test('chats the team answered, other takeovers and chats older than a day stay with the team', async () => {
    full();
    for (const wa of ['923000000001', '923000000002', '923000000003']) await t.sendWebhook(t.text(wa, 'hi'));
    free();
    const ids = (await rows('select id, customer_id from conversations order by id'));
    await t.pool.query(`insert into messages (conversation_id, customer_id, direction, sender, type, body) values ($1, $2, 'outbound', 'admin', 'text', 'Ji sir')`, [ids[0].id, ids[0].customer_id]);
    await t.pool.query(`update human_handover set category = 'customer_request' where conversation_id = $1`, [ids[1].id]);
    await t.pool.query(`update conversations set last_inbound_at = now() - interval '25 hours' where id = $1`, [ids[2].id]);
    const from = t.mocks.gemini.requests.length;
    assert.equal(await recover(), 0);
    assert.equal(t.mocks.gemini.requests.length, from);
    assert.deepEqual(await mode(), ['human', 'human', 'human']);
  });

  test('the paid key answers only what the free limit cannot', async () => {
    config.gemini.paidApiKey = 'paid-key';
    config.gemini.fallbackModel = 'gemini-spare';
    const g = t.mocks.gemini;
    g.script.push(say('Free.'));
    await t.sendWebhook(t.text(WA, 'hi'));
    assert.deepEqual(g.requests.map((r) => r.key), ['test-gemini-key']);

    g.requests.length = 0;
    g.beforeRespond = () => { if (g.requests.at(-1).key === 'paid-key') free(); else full(); };
    g.script.push(say('Paid.'));
    await t.sendWebhook(t.text(WA, 'size 42?'));
    assert.deepEqual(g.requests.map((r) => r.key), ['test-gemini-key', 'test-gemini-key', 'paid-key']);
    assert.equal(texts().at(-1), 'Paid.');

    // An error that is not about the limit never costs money.
    g.requests.length = 0;
    g.beforeRespond = null;
    g.failWith = 500;
    await t.sendWebhook(t.text(WA, 'aur?'));
    assert.ok(g.requests.every((r) => r.key === 'test-gemini-key'));
  });
});
