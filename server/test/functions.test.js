// The app as Netlify Functions: several copies at once, the shared reply queue, handed-over jobs and team alerts.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { say, setupApp } from './helpers.js';
import { connectAll, mockFive, NUMBERS } from './accounts.js';

let t;
let queue;
let agent;
before(async () => {
  t = await setupApp({ extraEnv: () => ({ REVIVE_SERVERLESS: 'true', LOGIN_RATE_LIMIT: '3' }) });
  queue = await import('../src/services/agentQueue.js');
  agent = await import('../src/agent/agent.js');
});
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  await t.pool.query('truncate agent_queue, job_locks, rate_limits');
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = async (sql, params) => (await t.pool.query(sql, params)).rows;
const aiOnly = () => t.pool.query(`insert into automation_settings (key, value) values ('welcome_enabled', 'false') on conflict (key) do update set value = excluded.value`);
async function chat(wa = '923001112233') {
  const { upsertCustomerAndConversation } = await import('../src/services/customers.js');
  return (await upsertCustomerAndConversation(1, wa, 'Ali')).conversation.id;
}

describe('shared reply queue', () => {
  test('a burst handled by separate copies gets one answer, from the run of the newest message', async () => {
    const id = await chat();
    const ran = [];
    const results = await Promise.all([0, 10, 20].map(async (ms, i) => { await sleep(ms); return queue.answerInTurn(id, async () => ran.push(i), { wait: 60 }); }));
    assert.deepEqual(ran, [2]);
    assert.deepEqual(results, [false, false, true]);
    assert.equal((await rows('select waiting from agent_queue'))[0].waiting, false);
  });

  test('a message that arrives during an answer is answered after it, never at the same time', async () => {
    const id = await chat();
    let active = 0;
    let most = 0;
    let runs = 0;
    const answer = async () => { most = Math.max(most, ++active); runs++; await sleep(80); active--; };
    const first = queue.answerInTurn(id, answer, { wait: 5 });
    await sleep(40);
    const second = queue.answerInTurn(id, answer, { wait: 5 });
    assert.deepEqual(await Promise.all([first, second]), [true, false]);
    assert.deepEqual([runs, most], [2, 1]);
  });

  test('many messages at random moments: no overlap, and nothing is left waiting', async () => {
    const id = await chat();
    let active = 0;
    let most = 0;
    let seen = 0;
    let said = 0;
    const answer = async () => { most = Math.max(most, ++active); const now = said; await sleep(Math.random() * 25); seen = now; active--; };
    await Promise.all(Array.from({ length: 40 }, async () => { await sleep(Math.random() * 400); said++; await queue.answerInTurn(id, answer, { wait: 8 }); }));
    assert.equal(most, 1);
    assert.equal(seen, 40, 'the last answer saw every message');
    assert.equal((await rows('select waiting, running_until from agent_queue'))[0].waiting, false);
  });

  test('different chats do not wait for each other', async () => {
    const ids = [await chat('923000000001'), await chat('923000000002')];
    const started = Date.now();
    await Promise.all(ids.map((id) => queue.answerInTurn(id, () => sleep(150), { wait: 0 })));
    assert.ok(Date.now() - started < 280);
  });

  test('an error frees the chat; a run that was cut off is found and answered later, an old one is not', async () => {
    const id = await chat();
    await queue.answerInTurn(id, async () => { throw new Error('boom'); }, { wait: 0 });
    let ran = 0;
    assert.equal(await queue.answerInTurn(id, async () => { ran++; }, { wait: 0 }), true);
    // Cut off in the middle: still waiting, and its lease has run out.
    await t.pool.query(`update agent_queue set waiting = true, running_until = now() - interval '1 minute', requested_at = now() - interval '5 minutes'`);
    assert.equal(await queue.answerMissed(async () => { ran++; }), 1);
    assert.equal(ran, 2);
    await t.pool.query(`update agent_queue set waiting = true, requested_at = now() - interval '3 hours'`);
    assert.equal(await queue.answerMissed(async () => { ran++; }), 0);
  });

  test('through the real webhook: three quick messages, one AI answer that saw all of them', async () => {
    await aiOnly();
    const { config } = await import('../src/config.js');
    config.inboundDebounceMs = 80;
    try {
      t.mocks.gemini.script.push((body) => {
        const all = JSON.stringify(body.contents);
        for (const w of ['size 42', 'black', 'Lahore']) assert.ok(all.includes(w), w);
        return say('Ji, size 42 black dikhata hoon.');
      });
      for (const w of ['size 42', 'black', 'Lahore']) await t.sendWebhook(t.text('923001112233', w), { wait: false });
      await sleep(60);
      await t.processor.waitForIdle();
      assert.equal(t.mocks.gemini.requests.length, 1);
      assert.equal(t.mocks.graph.sent.length, 1);
    } finally {
      config.inboundDebounceMs = 0;
    }
  });
});

describe('jobs', () => {
  test('customer messages are handed to the background job, receipts are not; a failed hand-over is done in place', async () => {
    const { setJobSender } = await import('../src/lib/runtime.js');
    const { processDelivery } = await import('../src/webhook/router.js');
    const jobs = [];
    try {
      setJobSender(async (name, data) => { jobs.push({ name, data }); });
      await t.sendWebhook(t.text('923001112233', 'سلام hi'));
      assert.deepEqual(jobs.map((j) => j.name), ['webhook']);
      assert.equal((await rows('select count(*)::int as n from messages'))[0].n, 0, 'nothing is processed here');
      await processDelivery(jobs[0].data);
      assert.equal((await rows(`select count(*)::int as n from messages where direction = 'inbound'`))[0].n, 1);
      await assert.rejects(processDelivery({ ...jobs[0].data, raw: jobs[0].data.raw.replace('hi', 'ho') }), /signature/);

      const receipt = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '111222333' }, statuses: [{ id: 'x', status: 'read' }] } }] }] };
      await t.sendWebhook(receipt);
      assert.equal(jobs.length, 1);

      setJobSender(async () => { throw new Error('not reachable'); });
      await t.sendWebhook(t.text('923009998877', 'hi'));
      assert.equal((await rows(`select count(*)::int as n from messages where direction = 'inbound'`))[0].n, 2);
    } finally {
      setJobSender(null);
    }
  });

  test('receipts handled side by side never take a message back from read to delivered', async () => {
    await t.sendWebhook(t.text('923001112233', 'hi'));
    const receipt = (id, status) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '111222333' }, statuses: [{ id, status, recipient_id: '923001112233' }] } }] }] });
    const [m] = await rows(`select id, wa_message_id from messages where direction = 'outbound'`);
    for (let i = 0; i < 15; i++) {
      await t.pool.query(`update messages set status = 'sent' where id = $1`, [m.id]);
      await Promise.all(['read', 'delivered', 'sent'].map((s) => t.sendWebhook(receipt(m.wa_message_id, s))));
      assert.equal((await rows('select status from messages where id = $1', [m.id]))[0].status, 'read');
    }
  });

  test('the scheduled jobs run once at a time, also across copies', async () => {
    const { runScheduledJobs } = await import('../src/jobs/scheduler.js');
    await t.pool.query(`insert into job_locks values ('scheduled', now() + interval '5 minutes')`);
    assert.deepEqual(await runScheduledJobs(), { skipped: 'already running' });
    await t.pool.query(`update job_locks set locked_until = now() - interval '1 second'`);
    assert.equal((await runScheduledJobs()).missed, 0);
    assert.equal((await runScheduledJobs()).missed, 0, 'the lock is free again');
  });

  test('login attempts are counted in the database', async () => {
    const attempt = () => fetch(`${t.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@test.pk', password: 'wrong' }) }).then((r) => r.status);
    assert.deepEqual([await attempt(), await attempt(), await attempt(), await attempt()], [401, 401, 401, 429]);
    assert.equal((await rows('select hits from rate_limits'))[0].hits, 4);
    await t.pool.query(`update rate_limits set reset_at = now() - interval '1 second'`);
    assert.equal(await attempt(), 401);
  });

  test('only the Supabase session pooler address is changed, and only for functions', async () => {
    const { databaseUrlFor } = await import('../src/config.js');
    const url = 'postgresql://postgres.ab:p%405432@aws-0-ap-south-1.pooler.supabase.com:5432/postgres';
    assert.equal(databaseUrlFor(url, true), url.replace('.com:5432', '.com:6543'));
    assert.equal(databaseUrlFor(url, false), url);
    for (const other of ['postgres://u:p@localhost:5432/x', 'postgresql://postgres:p@db.ab.supabase.co:5432/postgres', '']) assert.equal(databaseUrlFor(other, true), other);
  });
});

describe('alerts to the team', () => {
  const refused = { status: 400, json: { error: { message: '(#133010) Account not registered', code: 133010 } } };
  const alerts = () => wa.sent.filter((m) => m.to === '923330001111');
  let wa;
  let notify;
  beforeEach(async () => {
    wa = mockFive(t);
    await t.pool.query('truncate rate_limits');
    await connectAll(await t.login(), [2, 3]);
    await t.pool.query(`insert into automation_settings (key, value) values ('notify_admin_whatsapp', 'true'), ('admin_whatsapp_number', '"03330001111"'), ('dispatch_whatsapp_number', '"03330001111"')
      on conflict (key) do update set value = excluded.value`);
    (await import('../src/services/settings.js')).invalidateSettings();
    notify = await import('../src/services/notifications.js');
  });

  test('a number that is not registered with Meta does not swallow the alert: the next number sends it', async () => {
    wa.down[1] = refused;
    await notify.notifyAdmin({ type: 'wholesale_lead', title: 'New wholesale lead', body: '50 pairs, Lahore' });
    assert.deepEqual(alerts().map((m) => m.slot), [2]);
    assert.match(alerts()[0].text.body, /New wholesale lead\n50 pairs, Lahore/);
    assert.equal((await rows(`select status from whatsapp_accounts where id = 1`))[0].status, 'blocked');
    assert.equal((await rows('select count(*)::int as n from error_logs'))[0].n, 0);
    // From now on the working number is used first.
    delete wa.down[1];
    await notify.notifyAdmin({ type: 'handover', title: 'Human needed' });
    assert.deepEqual(alerts().map((m) => m.slot), [2, 2]);
  });

  test('when every number refuses, the reason is logged and the dashboard still has the alert', async () => {
    for (const s of [1, 2, 3]) wa.down[s] = refused;
    await notify.notifyAdmin({ type: 'wholesale_lead', title: 'New wholesale lead' });
    const [log] = await rows(`select source, message from error_logs`);
    assert.equal(log.source, 'notify.admin_whatsapp');
    for (const s of ['WhatsApp 1', 'WhatsApp 2', 'WhatsApp 3']) assert.ok(log.message.includes(s));
    assert.equal((await rows(`select count(*)::int as n from admin_notifications where type = 'wholesale_lead'`))[0].n, 1);
  });

  test('an alert Meta could not deliver is reported in the dashboard, once a day', async () => {
    const failed = (id, to) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: NUMBERS[2].phoneId },
      statuses: [{ id, status: 'failed', recipient_id: to, errors: [{ code: 131047, title: 'Re-engagement message' }] }] } }] }] });
    await t.sendWebhook(failed('a', '923330001111'));
    await t.sendWebhook(failed('b', '923330001111'));
    await t.sendWebhook(failed('c', '923007777777'));
    const notes = await rows(`select body, account_id from admin_notifications where type = 'alert_undelivered'`);
    assert.equal(notes.length, 1);
    assert.match(notes[0].body, /Send any message from 923330001111 to \+92 300 0000002/);
    assert.equal(notes[0].account_id, 2);
  });
});

describe('half-hourly schedule', () => {
  test('starts the jobs and keeps the list of the shop warm on the CDN', async () => {
    const { createServer } = await import('node:http');
    const seen = [];
    const site = createServer((req, res) => { seen.push(req.url); res.statusCode = req.url.startsWith('/api/shop') ? 500 : 202; res.end(); });
    await new Promise((r) => site.listen(0, r));
    const was = { url: process.env.URL, on: process.env.ENABLE_SCHEDULER };
    process.env.URL = `http://localhost:${site.address().port}`;
    delete process.env.ENABLE_SCHEDULER;
    try {
      const { default: cron } = await import('../../netlify/functions/cron.mjs');
      await cron(); // a shop that does not answer must not stop the jobs
      assert.deepEqual(seen.sort(), ['/.netlify/functions/worker', '/.netlify/functions/worker', '/api/shop/catalog?v=2']);
    } finally {
      for (const [k, v] of [['URL', was.url], ['ENABLE_SCHEDULER', was.on]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      site.close();
    }
  });
});
