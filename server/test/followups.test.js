import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setupApp } from './helpers.js';

let t;
let runFollowups;
before(async () => {
  t = await setupApp();
  ({ runFollowups } = await import('../src/jobs/followups.js'));
});
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

async function quietConversation(waId, hoursAgo) {
  await t.sendWebhook(t.text(waId, 'hi'));
  await t.pool.query(
    `update conversations set last_inbound_at = now() - make_interval(hours => $1), last_outbound_at = now() - make_interval(hours => $1) + interval '1 minute',
            last_message_at = now() - make_interval(hours => $1) + interval '1 minute'`,
    [hoursAgo],
  );
  await t.pool.query(`update customers set last_inbound_at = now() - make_interval(hours => $1)`, [hoursAgo]);
  t.mocks.graph.sent.length = 0;
}

describe('abandoned inquiry follow-ups', () => {
  test('sends one free-form follow-up inside the 24h window', async () => {
    await quietConversation('923001000001', 8);
    const r = await runFollowups();
    assert.equal(r.sent, 1);
    assert.match(t.mocks.graph.sent[0].text.body, /Just checking in/);
    const again = await runFollowups();
    assert.equal(again.sent, 0, 'respects follow-up max count');
  });

  test('does not message opted-out customers', async () => {
    await quietConversation('923001000002', 8);
    await t.pool.query('update customers set opted_out = true');
    assert.equal((await runFollowups()).sent, 0);
  });

  test('outside the 24h window it uses an approved template, or skips if none', async () => {
    await quietConversation('923001000003', 30);
    let r = await runFollowups();
    assert.equal(r.sent, 0);
    assert.equal(t.mocks.graph.sent.length, 0);

    await t.reset();
    await quietConversation('923001000004', 30);
    const api = await t.login();
    await api('PATCH', '/api/settings', { followup_template_name: 'followup_v1' });
    r = await runFollowups();
    assert.equal(r.sent, 1);
    assert.equal(t.mocks.graph.sent[0].type, 'template');
    assert.equal(t.mocks.graph.sent[0].template.name, 'followup_v1');
  });

  test('does not follow up too early or in human mode', async () => {
    await quietConversation('923001000005', 2);
    assert.equal((await runFollowups()).checked, 0);
    await t.reset();
    await quietConversation('923001000006', 8);
    await t.pool.query(`update conversations set mode = 'human'`);
    assert.equal((await runFollowups()).checked, 0);
  });
});
