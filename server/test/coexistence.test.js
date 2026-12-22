import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PHONE_ID, say, setupApp } from './helpers.js';

let t;
let resumeIdlePhoneHandovers;
before(async () => {
  t = await setupApp();
  // Import after setupApp so the module sees the test database settings.
  ({ resumeIdlePhoneHandovers } = await import('../src/services/handover.js'));
});
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const C = '923007778899';
let n = 0;

/** A reply the owner sent from the WhatsApp Business app (coexistence message echo). */
function echo(to, body, { id } = {}) {
  n++;
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: '999',
      changes: [{
        field: 'smb_message_echoes',
        value: {
          messaging_product: 'whatsapp',
          metadata: { display_phone_number: '923000000000', phone_number_id: PHONE_ID },
          message_echoes: [{
            from: '923000000000',
            to,
            id: id || `wamid.ECHO${Date.now()}${n}`,
            timestamp: String(Math.floor(Date.now() / 1000)),
            type: 'text',
            text: { body },
          }],
        },
      }],
    }],
  };
}

describe('replies from the WhatsApp Business app (coexistence)', () => {
  test('an owner reply is stored in the chat and pauses the AI for that customer', async () => {
    await t.sendWebhook(t.text(C, 'salam'));
    const sentBefore = t.mocks.graph.sent.length;

    const r = await t.sendWebhook(echo(C, 'Ji bhai, kaunsa size chahiye?'));
    assert.equal(r.status, 200);
    const { rows: [m] } = await t.pool.query(`select * from messages where sender = 'admin'`);
    assert.equal(m.direction, 'outbound');
    assert.equal(m.body, 'Ji bhai, kaunsa size chahiye?');
    assert.equal(m.metadata.source, 'whatsapp_business_app');
    const { rows: [conv] } = await t.pool.query('select * from conversations');
    assert.equal(conv.mode, 'human');
    const { rows: [h] } = await t.pool.query('select * from human_handover');
    assert.equal(h.triggered_by, 'phone');
    assert.equal(t.mocks.graph.sent.length, sentBefore, 'nothing is sent through the API for an echo');

    // The customer answers: the AI stays silent, and no "team will reply" auto-reply is sent.
    const api = await t.login();
    await api('PATCH', '/api/settings', { human_mode_auto_reply: 'Team member will reply shortly.' });
    await t.sendWebhook(t.text(C, '42 size'));
    assert.equal(t.mocks.gemini.requests.length, 0);
    assert.equal(t.mocks.graph.sent.length, sentBefore);
  });

  test('a repeated echo is stored once', async () => {
    const payload = echo(C, 'hello', { id: 'wamid.ECHO-DUP' });
    await t.sendWebhook(payload);
    await t.sendWebhook(payload);
    const { rows } = await t.pool.query(`select count(*)::int as n from messages where sender = 'admin'`);
    assert.equal(rows[0].n, 1);
  });

  test('the AI does not send if the owner replies from the phone while it is still writing', async () => {
    await t.sendWebhook(t.text(C, 'salam'));
    t.mocks.gemini.beforeRespond = async () => {
      t.mocks.gemini.beforeRespond = null;
      await t.sendWebhook(echo(C, 'Main dekh leta hoon'), { wait: false });
      await new Promise((r) => setTimeout(r, 200));
    };
    t.mocks.gemini.script.push(say('Ji, 42 size available hai.'));
    const sentBefore = t.mocks.graph.sent.length;
    await t.sendWebhook(t.text(C, '42 size hai?'));
    assert.equal(t.mocks.gemini.requests.length, 1);
    assert.equal(t.mocks.graph.sent.length, sentBefore, 'the AI reply was dropped');
  });

  test('the AI takes the chat back after the pause, unless the pause is 0', async () => {
    await t.sendWebhook(echo(C, 'Ji bhai'));
    assert.equal(await resumeIdlePhoneHandovers(3), 0, 'too recent to resume');
    assert.equal(await resumeIdlePhoneHandovers(0), 0, '0 keeps it paused');
    await t.pool.query(`update messages set created_at = now() - interval '4 hours' where sender = 'admin'`);
    assert.equal(await resumeIdlePhoneHandovers(3), 1);
    const { rows: [conv] } = await t.pool.query('select * from conversations');
    assert.equal(conv.mode, 'ai');
    const { rows: [h] } = await t.pool.query('select * from human_handover');
    assert.equal(h.status, 'resolved');
  });

  test('handovers that were not from the phone are never auto-resumed', async () => {
    await t.sendWebhook(t.text(C, 'mujhe insaan se baat karni hai'));
    await t.pool.query(`update human_handover set created_at = now() - interval '10 hours'`);
    assert.equal(await resumeIdlePhoneHandovers(3), 0);
  });

  test('the pause setting is validated', async () => {
    const api = await t.login();
    assert.equal((await api('PATCH', '/api/settings', { owner_reply_pause_hours: 100 })).status, 400);
    assert.equal((await api('PATCH', '/api/settings', { owner_reply_pause_hours: 6 })).status, 200);
  });
});
