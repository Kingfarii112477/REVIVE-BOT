import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { say, setupApp } from './helpers.js';

let t;
before(async () => { t = await setupApp(); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

describe('webhook verification', () => {
  test('returns the challenge for the correct verify token', async () => {
    const r = await fetch(`${t.base}/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), '12345');
  });
  test('rejects a wrong verify token', async () => {
    const r = await fetch(`${t.base}/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`);
    assert.equal(r.status, 403);
  });
  test('rejects unsigned and wrongly signed payloads', async () => {
    const r1 = await t.sendWebhook(t.text('923001112233', 'hi'), { sign: false, wait: false });
    assert.equal(r1.status, 401);
    const r2 = await fetch(`${t.base}/webhook/whatsapp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` },
      body: JSON.stringify(t.text('923001112233', 'hi')),
    });
    assert.equal(r2.status, 401);
    const { rows } = await t.pool.query('select count(*)::int as n from messages');
    assert.equal(rows[0].n, 0);
  });
});

describe('inbound processing', () => {
  test('new customer greeting gets the instant welcome message without calling the AI', async () => {
    const r = await t.sendWebhook(t.text('923001112233', 'Assalam o Alaikum'));
    assert.equal(r.status, 200);
    assert.equal(t.mocks.gemini.requests.length, 0);
    assert.equal(t.mocks.graph.sent.length, 1);
    assert.match(t.mocks.graph.sent[0].text.body, /REVIVE PK\* mein khush aamdeed/);
    assert.equal(t.mocks.graph.sent[0].to, '923001112233');
    const { rows: [c] } = await t.pool.query('select * from customers');
    assert.equal(c.profile_name, 'Ali Khan');
    assert.ok(c.tags.includes('new-lead'));
    assert.deepEqual(t.mocks.graph.reads.length, 1, 'message marked as read');
  });

  test('a new customer whose first message is a question (e.g. from an ad) gets the welcome and an AI answer', async () => {
    t.mocks.gemini.script.push((body) => {
      // The welcome comes before the customer's message, so the model answers the question.
      assert.equal(body.contents.at(-1).role, 'user');
      assert.match(body.contents.at(-1).parts.at(-1).text, /I want RV-1023/);
      assert.match(body.contents.at(-2).parts[0].text, /REVIVE PK\* mein khush aamdeed/);
      return say('Ji! RV-1023 ki details bhej raha hoon.');
    });
    await t.sendWebhook(t.text('923001112233', 'Hi, I want RV-1023'));
    assert.equal(t.mocks.graph.sent.length, 2);
    assert.match(t.mocks.graph.sent[0].text.body, /REVIVE PK\* mein khush aamdeed/);
    assert.equal(t.mocks.graph.sent[1].text.body, 'Ji! RV-1023 ki details bhej raha hoon.');
    // A second run (e.g. a duplicate schedule) has nothing left to answer.
    const { runAgent } = await import('../src/agent/agent.js');
    const { rows: [cv] } = await t.pool.query('select id from conversations');
    assert.deepEqual(await runAgent(cv.id), { replied: false, reason: 'nothing_to_answer' });
  });

  test('an option picked from the welcome message gets the exact text of the owner, without the AI', async () => {
    const { updateSettings, DEFAULT_SETTINGS } = await import('../src/services/settings.js');
    const mine = 'Catalog: https://wa.me/c/923450000001\nTeam: 0345 0000001';
    await updateSettings({ welcome_reply_1: mine }, null);
    const picks = { 923001110001: ['1', mine], 923001110002: ['2️⃣', DEFAULT_SETTINGS.welcome_reply_2], 923001110003: ['۳', DEFAULT_SETTINGS.welcome_reply_3] };
    for (const [wa, [pick, expected]] of Object.entries(picks)) {
      await t.sendWebhook(t.text(wa, 'salam'));
      await t.sendWebhook(t.text(wa, pick));
      assert.equal(t.mocks.graph.sent.at(-1).to, wa);
      assert.equal(t.mocks.graph.sent.at(-1).text.body, expected);
    }
    assert.equal(t.mocks.graph.sent.length, 6);
    assert.equal(t.mocks.gemini.requests.length, 0);
    // Later in the chat a number answers the last question ("how many pairs?"), so it goes to the AI, which knows the options.
    t.mocks.gemini.script.push((body) => {
      assert.equal(body.contents.at(-1).parts.at(-1).text, '1');
      assert.ok(JSON.stringify(body.systemInstruction || body.system_instruction).includes('https://wa.me/c/923450000001'));
      return say('Kis city mein chahiye?');
    });
    await t.sendWebhook(t.text('923001110002', '1'));
    assert.equal(t.mocks.graph.sent.at(-1).text.body, 'Kis city mein chahiye?');
  });

  test('an empty option text leaves the answer to the AI', async () => {
    await t.sendWebhook(t.text('923001110004', 'salam'));
    t.mocks.gemini.script.push(say('Ji, aap ka size kya hai?'));
    await t.sendWebhook(t.text('923001110004', '1'));
    assert.equal(t.mocks.graph.sent.at(-1).text.body, 'Ji, aap ka size kya hai?');
  });

  test('only a plain option number counts as a pick', async () => {
    const { menuChoice } = await import('../src/webhook/processor.js');
    for (const [text, n] of [['1', '1'], [' 2. ', '2'], ['3️⃣', '3'], ['Option 1', '1'], ['٢', '2']]) assert.equal(menuChoice(text), n, text);
    for (const text of ['4', '12', '1 pair', 'size 1', '', null, '2 3']) assert.equal(menuChoice(text), null, String(text));
  });

  test('duplicate webhook deliveries are processed once', async () => {
    const payload = t.text('923001112233', 'hello', {});
    payload.entry[0].changes[0].value.messages[0].id = 'wamid.DUP1';
    await t.sendWebhook(payload);
    await t.sendWebhook(payload);
    const { rows } = await t.pool.query(`select count(*)::int as n from messages where direction = 'inbound'`);
    assert.equal(rows[0].n, 1);
    assert.equal(t.mocks.graph.sent.length, 1);
  });

  test('delivery and read statuses update outbound messages and never downgrade', async () => {
    await t.sendWebhook(t.text('923001112233', 'hi'));
    const { rows: [m] } = await t.pool.query(`select * from messages where direction = 'outbound'`);
    assert.equal(m.status, 'sent');
    const status = (s) => ({
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '111222333' },
        statuses: [{ id: m.wa_message_id, status: s, timestamp: '1', recipient_id: '923001112233' }] } }] }],
    });
    await t.sendWebhook(status('read'));
    await t.sendWebhook(status('delivered'));
    const { rows: [m2] } = await t.pool.query('select status from messages where id = $1', [m.id]);
    assert.equal(m2.status, 'read');
  });

  test('ignores events for a different phone number id', async () => {
    const p = t.text('923001112233', 'hi');
    p.entry[0].changes[0].value.metadata.phone_number_id = 'someone-else';
    await t.sendWebhook(p);
    const { rows } = await t.pool.query('select count(*)::int as n from messages');
    assert.equal(rows[0].n, 0);
  });

  test('STOP opts the customer out and START opts back in', async () => {
    await t.sendWebhook(t.text('923001112233', 'hi'));
    await t.sendWebhook(t.text('923001112233', 'STOP'));
    let { rows: [c] } = await t.pool.query('select opted_out from customers');
    assert.equal(c.opted_out, true);
    assert.match(t.mocks.graph.sent.at(-1).text.body, /unsubscribed/);
    await t.sendWebhook(t.text('923001112233', 'start'));
    ({ rows: [c] } = await t.pool.query('select opted_out from customers'));
    assert.equal(c.opted_out, false);
    assert.equal(t.mocks.gemini.requests.length, 0);
  });

  test('when Gemini is down the customer is handed to a human instead of being ignored', async () => {
    await t.sendWebhook(t.text('923001112233', 'hi'));
    t.mocks.gemini.failWith = 500;
    await t.sendWebhook(t.text('923001112233', 'sneakers dikhayein'));
    const { rows: [conv] } = await t.pool.query('select mode from conversations');
    assert.equal(conv.mode, 'human');
    assert.match(t.mocks.graph.sent.at(-1).text.body, /connecting you with a REVIVE PK team member/);
    const { rows: logs } = await t.pool.query(`select * from error_logs where source = 'agent.run'`);
    assert.equal(logs.length, 1);
  });
});

describe('serverless keep-alive', () => {
  test('webhook background work is handed to the keep-alive hook and settles after the reply is sent', async () => {
    const { setKeepAlive } = await import('../src/lib/runtime.js');
    const kept = [];
    setKeepAlive((p) => kept.push(p));
    try {
      const r = await t.sendWebhook(t.text('923001112233', 'hi'), { wait: false });
      assert.equal(r.status, 200);
      assert.equal(kept.length, 1);
      await kept[0];
      assert.equal(t.mocks.graph.sent.length, 1, 'reply sent before the kept promise resolved');
    } finally {
      setKeepAlive(null);
    }
  });
});
