import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { APP_SECRET, say, setupApp } from './helpers.js';

let t;
let api;
let mods;
const TOKEN = 'system-user-token-0001';
const FOREIGN = 'other-app-token-000002';
const DAY = 86400000;
const pk = (n = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date(Date.now() + n * DAY));

/* ---------------------------------------------------------------- Meta stand-in */

const meta = {};
const calls = [];
function resetMeta() {
  calls.length = 0;
  const ad = (id, set, camp, extra = {}) => ({
    id, name: `Ad ${id}`, status: 'ACTIVE', effective_status: 'ACTIVE', created_time: '2026-01-05T10:00:00+0500', adset_id: set, campaign_id: camp, preview_shareable_link: `https://fb.me/p${id}`,
    creative: { id: `9${id}`, object_type: 'VIDEO', thumbnail_url: 'https://scontent.test/t.jpg', object_story_spec: { page_id: '700', instagram_user_id: '800', video_data: { title: 'Bulk deal', message: 'Call 0300 1234567', video_id: '55', image_url: 'https://scontent.test/v.jpg', call_to_action: { type: 'WHATSAPP_MESSAGE', value: { link: 'https://api.whatsapp.com/send' } } } } }, ...extra,
  });
  Object.assign(meta, {
    permissions: ['ads_read'], fail: null, expired: new Set(), businessDenied: false, smallThumbs: false,
    accounts: [
      { account_id: '100', name: 'Main', currency: 'PKR', timezone_name: 'Asia/Karachi', account_status: 1, amount_spent: '1234500', spend_cap: '0', balance: '5000', business: { id: '1', name: 'Revive' } },
      { account_id: '200', name: 'Dollar', currency: 'USD', timezone_name: 'America/New_York', account_status: 1, amount_spent: '9900', spend_cap: '50000', balance: '0' },
    ],
    campaigns: { 100: [
      { id: '1001', name: 'Chats', objective: 'OUTCOME_ENGAGEMENT', status: 'ACTIVE', effective_status: 'ACTIVE', daily_budget: '100000', start_time: '2026-01-01T00:00:00+0500' },
      { id: '1002', name: 'Old', objective: 'OUTCOME_ENGAGEMENT', status: 'PAUSED', effective_status: 'PAUSED', lifetime_budget: '500000', stop_time: '2026-02-01T00:00:00+0500' },
    ], 200: [{ id: '2001', name: 'Dollar chats', objective: 'OUTCOME_ENGAGEMENT', status: 'ACTIVE', effective_status: 'ACTIVE' }] },
    sets: { 100: [
      { id: '1101', name: 'Set A', campaign_id: '1001', status: 'ACTIVE', effective_status: 'ACTIVE', optimization_goal: 'CONVERSATIONS', destination_type: 'WHATSAPP', promoted_object: { page_id: '700', whatsapp_phone_number: '+92 300 0000000' }, targeting: { age_min: 18, age_max: 45, geo_locations: { countries: ['PK'] } } },
      { id: '1102', name: 'Set B', campaign_id: '1002', status: 'PAUSED', effective_status: 'PAUSED', destination_type: 'WHATSAPP' },
    ], 200: [{ id: '2101', name: 'Set D', campaign_id: '2001', status: 'ACTIVE', effective_status: 'ACTIVE' }] },
    ads: { 100: [ad('1201', '1101', '1001'), ad('1202', '1101', '1001'), ad('1203', '1102', '1002', { status: 'PAUSED', effective_status: 'PAUSED' })], 200: [ad('2201', '2101', '2001')] },
    insights: { 100: [], 200: [] },
    week: { 100: [], 200: [] },
  });
}
const insight = (adId, day, spend, extra = {}) => {
  const camp = adId.startsWith('2') ? '2001' : adId === '1203' ? '1002' : '1001';
  const { conversations = 0, ...rest } = extra;
  return { ad_id: adId, ad_name: `Ad ${adId}`, adset_id: camp === '2001' ? '2101' : camp === '1002' ? '1102' : '1101', adset_name: 'S', campaign_id: camp, campaign_name: 'C', date_start: day, date_stop: day,
    spend: String(spend), impressions: '1000', reach: '900', clicks: '50', inline_link_clicks: '30', actions: [
      { action_type: 'onsite_conversion.messaging_conversation_started_7d', value: String(conversations) }, { action_type: 'onsite_conversion.total_messaging_connection', value: '99' },
      { action_type: 'lead', value: '4' }, { action_type: 'onsite_conversion.lead_grouped', value: '4' }], ...rest };
};

function graphHandler(req, url) {
  const m = /^\/v27\.0\/(.+)$/.exec(url.pathname);
  if (!m) return undefined;
  const p = m[1];
  const q = Object.fromEntries(url.searchParams);
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  calls.push({ method: req.method, path: p, q, token, url: req.url });
  const error = (status, code, message, headers) => ({ status, json: { error: { message, code } }, headers });
  if (meta.fail) { const f = meta.fail(p, q, token); if (f) return error(...f); }
  if (![TOKEN, FOREIGN].includes(token) || meta.expired.has(token)) return error(400, 190, 'Error validating access token: Session has expired');
  const proof = crypto.createHmac('sha256', APP_SECRET).update(token).digest('hex');
  if (token === FOREIGN && q.appsecret_proof) return error(400, 100, 'Invalid appsecret_proof provided in the API argument');
  if (token === TOKEN && q.appsecret_proof !== proof) return error(400, 100, 'API calls from the server require an appsecret_proof argument');
  if (p === 'me') return { id: token === TOKEN ? '5001' : '5002', name: token === TOKEN ? 'Employee' : 'Partner' };
  if (p === 'me/permissions') return { data: meta.permissions.map((permission) => ({ permission, status: 'granted' })) };
  if (p === 'debug_token') return { data: { app_id: '42', is_valid: true, expires_at: 0 } };
  if (p === 'me/adaccounts') {
    if (meta.businessDenied && q.fields.includes('business{')) return error(403, 200, 'Requires business_management permission');
    const accounts = meta.accounts.map(({ business, ...a }) => (q.fields.includes('business{') ? { business, ...a } : a));
    return { data: token === TOKEN ? accounts : [{ ...meta.accounts[0], account_id: '300', name: 'Partner account' }] };
  }
  const act = /^act_(\d+)\/(\w+)$/.exec(p);
  if (!act) return error(400, 100, `unknown ${p}`);
  const [, account, edge] = act;
  const page = (list) => {
    const from = Number(q.after || 0);
    const size = Math.min(Number(q.limit), 2); // small pages, so paging is always used
    const next = from + size < list.length;
    return { data: list.slice(from, from + size), paging: { cursors: { after: String(from + size) }, ...(next ? { next: `https://graph.facebook.com/x?access_token=${token}&after=${from + size}` } : {}) } };
  };
  if (edge === 'campaigns') return page(meta.campaigns[account] || []);
  if (edge === 'adsets') return page(meta.sets[account] || []);
  if (edge === 'ads') return meta.smallThumbs && q.fields.includes('thumbnail_width') ? error(400, 100, 'Syntax error') : page(meta.ads[account] || []);
  if (edge === 'promote_pages') return { data: [{ id: '700', name: 'Revive Page' }] };
  if (edge === 'instagram_accounts') return error(403, 10, 'no access');
  if (edge === 'insights') {
    if (q.date_preset === 'last_7d') return page(meta.week[account] || []);
    const range = JSON.parse(q.time_range);
    const rows = (meta.insights[account] || []).filter((r) => r.date_start >= range.since && r.date_start <= range.until);
    if (!q.level) return { data: [{ reach: '1500', frequency: '1.5', impressions: '2250', spend: '10' }] };
    return page(rows);
  }
  return error(400, 100, `unknown ${edge}`);
}

/* ---------------------------------------------------------------- shop data */

let n = 0;
async function customer({ daysAgo = 0, account = 1 } = {}) {
  n += 1;
  const { rows: [c] } = await t.pool.query(`insert into customers (wa_id, phone, name, account_id, created_at) values ($1, $1, $2, $3, now() - make_interval(days => $4)) returning id`, [`92300${1000000 + n}`, `Customer ${n}`, account, daysAgo]);
  const { rows: [v] } = await t.pool.query('insert into conversations (customer_id, account_id) values ($1, $2) returning id', [c.id, account]);
  return { id: c.id, conv: v.id, account };
}
async function touch(c, adId, at = new Date()) {
  n += 1;
  const { rows: [m] } = await t.pool.query(`insert into messages (conversation_id, customer_id, direction, sender, type, body, wa_message_id, status) values ($1, $2, 'inbound', 'customer', 'text', 'hi', $3, 'received') returning id`, [c.conv, c.id, `wamid.T${n}`]);
  await t.pool.query(`insert into ad_touches (customer_id, conversation_id, account_id, message_id, ad_id, source_type, source_id, touched_at) values ($1, $2, $3, $4, $5, 'ad', $5, $6)`, [c.id, c.conv, c.account, m.id, adId, at]);
}
/** items: [price, cost or null]. status 'delivered' | 'confirmed' | 'returned' | 'cancelled' | 'new_inquiry' */
async function order(c, items, { status = 'delivered', payment = 'unpaid', at = new Date(), discount = 0, delivered = new Date() } = {}) {
  n += 1;
  const subtotal = items.reduce((s, [p]) => s + p, 0);
  const done = ['confirmed', 'delivered', 'returned'].includes(status);
  const { rows: [o] } = await t.pool.query(
    `insert into orders (customer_id, conversation_id, account_id, status, payment_method, payment_status, subtotal, bundle_discount, delivery_charge, advance_amount, total, created_at, confirmed_at, delivered_at, paid_verified_by, terms_sent_at, approved_at, stock_deducted)
     values ($1, $2, $3, $4::text, 'cod', $5, $6::numeric, $7, 520, 520, $6::numeric + 520, $8, $9, $10, (select id from admin_users limit 1), $9, $9, $9::timestamptz is not null and $4::text <> 'returned') returning id`,
    [c.id, c.conv, c.account, status, payment, subtotal, discount, at, done ? at : null, ['delivered', 'returned'].includes(status) ? delivered : null]);
  for (const [price, cost] of items) {
    await t.pool.query(`insert into order_items (order_id, sku, product_name, size, quantity, unit_price, line_total, unit_cost) values ($1, $2, 'Shoe', '42', 1, $3, $3, $4)`, [o.id, `SKU-${n}`, price, cost]);
  }
  return o.id;
}
const startTracking = (daysAgo) => t.pool.query('update meta_settings set tracking_started_at = now() - make_interval(days => $1)', [daysAgo]);
const connectMain = async () => {
  const r = await api('POST', '/api/ads/connect/token', { token: TOKEN });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
};
const get = async (path) => {
  const r = await api('GET', `/api/ads${path}`);
  assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.data)}`);
  return r.data;
};
const json = (o) => [{ text: JSON.stringify(o) }];

before(async () => {
  t = await setupApp({ extraEnv: () => ({ META_APP_ID: '42', PUBLIC_URL: 'https://shop.test' }) });
  mods = {
    sync: await import('../src/services/ads/sync.js'), metrics: await import('../src/services/ads/metrics.js'), alerts: await import('../src/services/ads/alerts.js'),
    guard: await import('../src/services/ads/guard.js'), daily: await import('../src/services/ads/daily.js'), exports: await import('../src/services/ads/export.js'), findings: await import('../src/services/ads/findings.js'),
    settings: await import('../src/services/ads/settings.js'),
  };
});
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  resetMeta();
  t.mocks.graph.handler = graphHandler;
  await t.pool.query('update meta_settings set auto_reports = false');
  api = await t.login();
});

describe('connection', () => {
  test('a token is checked, stored encrypted and never shown; its accounts are discovered and synced', async () => {
    const c = await connectMain();
    assert.deepEqual(c.accounts.map((a) => a.id), ['100', '200']);
    const row = (await t.pool.query('select * from meta_connections')).rows[0];
    assert.ok(!JSON.stringify(row).includes(TOKEN));
    assert.equal(row.token_hint, '…0001');
    const list = await get('/accounts');
    assert.ok(!JSON.stringify(list).includes(TOKEN) && !JSON.stringify(list).includes('token_encrypted'));
    const main = list.accounts.find((a) => a.id === '100');
    assert.equal(main.amount_spent, 12345, 'Meta sends the smallest unit');
    assert.equal(main.spend_cap, null, '0 means no limit');
    assert.equal(main.remaining, null);
    assert.equal(main.business_name, 'Revive');
    assert.equal(list.accounts.find((a) => a.id === '200').remaining, 401);
    assert.ok(main.last_synced_at);
    const log = (await t.pool.query(`select detail::text as d, target from audit_log where action = 'ads_connected'`)).rows;
    assert.equal(log.length, 1);
    assert.ok(!log[0].d.includes(TOKEN));
  });

  test('refused: invalid token, missing ads_read, no ad account; nothing is saved', async () => {
    let r = await api('POST', '/api/ads/connect/token', { token: 'wrong-token-wrong-token' });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /did not accept/);
    meta.permissions = ['business_management'];
    r = await api('POST', '/api/ads/connect/token', { token: TOKEN });
    assert.match(r.data.error, /ads_read/);
    meta.permissions = ['ads_read'];
    meta.accounts = [];
    r = await api('POST', '/api/ads/connect/token', { token: TOKEN });
    assert.match(r.data.error, /no ad account/);
    assert.equal((await t.pool.query('select 1 from meta_connections')).rowCount, 0);
  });

  test('a token of another Meta app works without our app secret, next to the first login', async () => {
    await connectMain();
    const r = await api('POST', '/api/ads/connect/token', { token: FOREIGN });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const list = await get('/accounts');
    assert.equal(list.connections.length, 2);
    assert.deepEqual(list.accounts.map((a) => a.id).sort(), ['100', '200', '300']);
  });

  test('without the business permission the accounts still work', async () => {
    meta.businessDenied = true;
    await connectMain();
    assert.equal((await get('/accounts')).accounts.find((a) => a.id === '100').business_name, null);
  });

  test('Facebook Login: signed state, only read permissions, foreign state refused', async () => {
    const { data } = await api('POST', '/api/ads/connect/login');
    const url = new URL(data.url);
    assert.equal(url.searchParams.get('scope'), 'ads_read,business_management');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://shop.test/api/ads/callback');
    const bad = await api.raw('GET', '/api/ads/callback?code=x&state=forged', undefined, {}, { redirect: 'manual' });
    assert.equal(bad.status, 302);
    assert.match(decodeURIComponent(bad.headers.get('location')), /expired/);
  });

  test('disconnecting deletes the token and keeps the numbers', async () => {
    meta.insights[100] = [insight('1201', pk(-1), 500)];
    await connectMain();
    const { connections } = await get('/accounts');
    assert.equal((await api('DELETE', `/api/ads/connections/${connections[0].id}`)).status, 200);
    assert.equal((await t.pool.query('select 1 from meta_connections')).rowCount, 0);
    assert.equal((await get('/overview')).now.ads.spend, 500);
    assert.equal((await api('POST', '/api/ads/sync', {})).status, 400);
  });
});

describe('sync', () => {
  test('only reads from Meta, pages with the cursor and keeps tokens out of addresses', async () => {
    meta.insights[100] = [0, -1, -2, -3, -4].map((d) => insight('1201', pk(d), 100, { conversations: 2 }));
    await connectMain();
    assert.ok(calls.length > 20);
    assert.ok(calls.every((c) => c.method === 'GET'));
    assert.ok(calls.filter((c) => c.path !== 'debug_token').every((c) => !c.url.includes(TOKEN)));
    assert.ok(calls.some((c) => c.q.after));
    const c = (await get('/campaigns')).find((x) => x.id === '1001');
    assert.equal(c.daily_budget, 1000);
    assert.equal(c.spend, 500);
    assert.equal(c.conversations, 10);
    assert.equal(c.cost_per_conversation, 50);
    assert.equal(c.ad_count, 2);
    assert.equal(c.state, 'ACTIVE');
    assert.equal((await get('/campaigns')).find((x) => x.id === '1002').state, 'COMPLETED');
    const ad = (await get('/ads')).find((x) => x.id === '1201');
    assert.equal(ad.headline, 'Bulk deal');
    assert.equal(ad.call_to_action, 'WHATSAPP_MESSAGE');
    assert.equal(ad.page_name, 'Revive Page');
    assert.equal(ad.instagram_name, null, 'refused by Meta: unknown, not guessed');
    assert.equal(ad.meta_leads, 20, 'the same lead under two names counts once');
  });

  test('90 days first; a later run fetches 3 days, replaces corrected numbers and does not double them', async () => {
    meta.insights[100] = [insight('1201', pk(-1), 100), insight('1201', pk(-80), 70)];
    await connectMain();
    assert.equal((await t.pool.query('select count(*) as n, sum(spend) as s from meta_daily_insights')).rows[0].s, 170);
    assert.equal((await get('/accounts')).accounts.find((a) => a.id === '100').history_from, pk(-89));
    meta.insights[100] = [insight('1201', pk(-1), 130), insight('1201', pk(0), 20)];
    calls.length = 0;
    assert.deepEqual(await mods.sync.runAdsSync({}), { skipped: 'nothing due' });
    await t.pool.query(`update meta_ad_accounts set last_synced_at = now() - interval '2 hours'`);
    await mods.sync.runAdsSync({});
    const first = JSON.parse(calls.find((c) => c.path === 'act_100/insights').q.time_range);
    assert.deepEqual(first, { since: pk(-2), until: pk(0) });
    assert.equal((await t.pool.query('select sum(spend) as s from meta_daily_insights')).rows[0].s, 220);
  });

  test('older months on request', async () => {
    meta.insights[100] = [insight('1201', pk(-150), 40)];
    await connectMain();
    assert.equal((await t.pool.query('select 1 from meta_daily_insights')).rowCount, 0);
    assert.equal((await api('POST', '/api/ads/sync', { account: '100', older: true })).status, 202);
    assert.equal((await t.pool.query('select 1 from meta_daily_insights')).rowCount, 1);
    assert.equal((await get('/accounts')).accounts.find((a) => a.id === '100').history_from, pk(-179));
  });

  test('an ad deleted before the first sync keeps its results; one that disappears is marked, not removed', async () => {
    meta.insights[100] = [insight('1999', pk(-1), 60)];
    await connectMain();
    assert.equal((await get('/ads')).find((a) => a.id === '1999').effective_status, 'DELETED');
    meta.ads[100] = meta.ads[100].slice(1);
    await mods.sync.runAdsSync({ force: true });
    assert.equal((await get('/ads')).find((a) => a.id === '1201').effective_status, 'DELETED');
  });

  test('a rate limit pauses only that account and keeps the old numbers', async () => {
    meta.insights[100] = [insight('1201', pk(-1), 100)];
    await connectMain();
    meta.fail = (p) => (p.startsWith('act_100') ? [400, 80004, 'There have been too many calls to this ad-account.'] : null);
    const r = await mods.sync.runAdsSync({ force: true });
    assert.match(r[100].error, /too many calls/);
    assert.ok(!r[200].error);
    const { accounts } = await get('/accounts');
    assert.ok(new Date(accounts.find((a) => a.id === '100').rate_limited_until) > new Date());
    assert.equal((await get('/overview')).now.ads.spend, 100);
    calls.length = 0;
    await mods.sync.runAdsSync({ force: true });
    assert.ok(!calls.some((c) => c.path.startsWith('act_100')), 'it is left alone until Meta accepts calls again');
  });

  test('temporary errors are tried again; the smaller thumbnail is used when Meta refuses the large one', async () => {
    let first = true;
    meta.smallThumbs = true;
    meta.fail = (p) => (p === 'act_100/campaigns' && first ? ((first = false), [500, 2, 'Service temporarily unavailable']) : null);
    await connectMain();
    assert.equal((await get('/ads')).length, 4);
    assert.equal((await get('/accounts')).accounts.find((a) => a.id === '100').last_error, null);
  });

  test('an expired login is reported once and stays visible', async () => {
    await connectMain();
    meta.expired.add(TOKEN);
    await mods.sync.runAdsSync({ force: true });
    await mods.sync.runAdsSync({ force: true });
    const { connections } = await get('/accounts');
    assert.equal(connections[0].status, 'expired');
    assert.equal((await t.pool.query(`select 1 from admin_notifications where type = 'ads_connection'`)).rowCount, 1);
    meta.expired.clear();
    await connectMain();
    assert.equal((await get('/accounts')).connections[0].status, 'connected');
  });

  test('two syncs never run side by side', async () => {
    await connectMain();
    await t.pool.query(`update job_locks set locked_until = now() + interval '5 minutes' where name = 'ads'`);
    assert.deepEqual(await mods.sync.runAdsSync({ force: true }), { skipped: 'already running' });
    assert.equal((await api('POST', '/api/ads/sync', {})).status, 409);
  });

  test('reach is asked for the whole period, never added up from days', async () => {
    await connectMain();
    const r = await get(`/reach?from=${pk(-3)}&to=${pk(0)}`);
    assert.equal(r[0].reach, 1500);
    assert.equal(calls.filter((c) => c.path === 'act_100/insights' && !c.q.level).length, 1);
  });
});

describe('attribution', () => {
  const referral = { source_url: 'https://fb.me/x', source_type: 'ad', source_id: '1201', headline: 'Bulk deal', body: 'b', media_type: 'video', ctwa_clid: 'clid-1' };

  test('the referral of a real webhook is stored once; a message without it is not an ad customer', async () => {
    await connectMain();
    t.mocks.gemini.script.push(say('Ji'), say('Ji'));
    const hook = t.inbound('923011111111', { type: 'text', text: { body: 'Salam, price?' }, referral });
    await t.sendWebhook(hook);
    await t.sendWebhook(hook); // Meta delivers again
    await t.sendWebhook(t.text('923022222222', 'Salam, price?'));
    const rows = (await t.pool.query('select * from ad_touches')).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].ad_id, '1201');
    assert.equal(rows[0].ctwa_clid, 'clid-1');
    assert.equal(t.mocks.graph.sent.length > 0, true, 'the customer is still answered');
    const num = (await get('/numbers')).numbers.find((x) => x.id === 1);
    assert.deepEqual([num.customers, num.from_ads, num.organic, num.unknown], [2, 1, 1, 0]);
    const { leads } = await get('/leads');
    assert.equal(leads.length, 1);
    assert.equal(leads[0].ad_name, 'Ad 1201');
  });

  test('a post is not counted as an ad, and a strange referral never blocks the message', async () => {
    t.mocks.gemini.script.push(say('Ji'), say('Ji'));
    await t.sendWebhook(t.inbound('923011111111', { type: 'text', text: { body: 'a' }, referral: { source_type: 'post', source_id: '777' } }));
    await t.sendWebhook(t.inbound('923011111112', { type: 'text', text: { body: 'b' }, referral: { source_url: 'https://fb.me/only' } }));
    const rows = (await t.pool.query('select ad_id, source_type from ad_touches order by id')).rows;
    assert.deepEqual(rows, [{ ad_id: null, source_type: 'post' }, { ad_id: null, source_type: null }]);
    assert.equal((await t.pool.query(`select 1 from messages where direction = 'inbound'`)).rowCount, 2);
  });

  test('last touch, first touch, the window, and the labels unknown, organic and unattributed', async () => {
    await connectMain();
    await startTracking(20);
    const ago = (d) => new Date(Date.now() - d * DAY);
    const both = await customer({ daysAgo: 10 });
    await touch(both, '1202', ago(9));
    await touch(both, '1201', ago(3));
    await order(both, [[1000, 600]], { at: ago(2) });
    await touch(both, '1202', ago(1)); // after the order: does not count for it
    const organic = await customer({ daysAgo: 5 });
    await order(organic, [[500, 100]]);
    const old = await customer({ daysAgo: 40 });
    await order(old, [[300, 100]]);
    const lost = await customer({ daysAgo: 5 });
    await touch(lost, '9999', ago(2));
    await order(lost, [[200, 100]]);
    const late = await customer({ daysAgo: 10 });
    await touch(late, '1201', ago(9));
    await order(late, [[700, 100]]);
    await t.pool.query('update meta_settings set touch_window_days = 7');
    const by = async (model) => Object.fromEntries((await mods.metrics.adRows({ from: pk(-15), to: pk(0), model })).filter((r) => r.revenue).map((r) => [r.id, r.revenue]));
    assert.deepEqual(await by('last'), { 1201: 1000 });
    await t.pool.query('update meta_settings set touch_window_days = 30');
    assert.deepEqual(await by('last'), { 1201: 1700 });
    assert.deepEqual(await by('first'), { 1201: 700, 1202: 1000 });
    const { origins } = (await get(`/overview?from=${pk(-15)}&to=${pk(0)}`)).now;
    assert.deepEqual(Object.fromEntries(Object.entries(origins).map(([k, v]) => [k, v.revenue])), { AD: 1700, ORGANIC: 500, UNKNOWN: 300, UNATTRIBUTED: 200 });
  });

  test('where the number of an ad is known from; text in an ad proves nothing', async () => {
    await connectMain();
    await t.pool.query(`update whatsapp_accounts set display_phone = '+92 300 0000000' where id = 1`);
    const find = async (x) => (await get('/ads')).find((a) => a.id === x).destination;
    assert.deepEqual([(await find('1201')).source, (await find('1201')).name], ['meta', 'WhatsApp 1']);
    assert.equal((await find('1203')).source, 'unknown');
    assert.equal((await find('1203')).phone, null);
    assert.equal((await api('PUT', '/api/ads/ads/1203/number', { phone: '0300 1112223' })).status, 200);
    assert.deepEqual([(await find('1203')).source, (await find('1203')).phone], ['owner', '923001112223']);
    await touch(await customer(), '1203');
    assert.equal((await find('1203')).source, 'messages', 'a real chat is better proof than a typed number');
    assert.equal(mods.sync.numberInLink('https://wa.me/923001112223?text=hi'), '923001112223');
    assert.equal(mods.sync.numberInLink('https://api.whatsapp.com/send'), null);
    assert.equal(mods.sync.numberInLink('https://evil-wa.me/923001112223'), null);
  });
});

describe('money', () => {
  test('revenue and profit: delivered only, discounts off, delivery separate, unknown purchase prices never guessed', async () => {
    meta.insights[100] = [insight('1201', pk(-1), 400, { conversations: 4 })];
    await connectMain();
    await startTracking(20);
    const c = await customer({ daysAgo: 3 });
    await touch(c, '1201', new Date(Date.now() - 2 * DAY));
    await order(c, [[2000, 1200], [1000, 500]], { payment: 'paid', discount: 100 });
    await order(c, [[900, null]]); // purchase price unknown
    await order(c, [[5000, 1]], { status: 'returned' });
    await order(c, [[6000, 1]], { status: 'cancelled' });
    await order(c, [[7000, 1]], { payment: 'refunded' });
    await order(c, [[800, 300]], { status: 'confirmed' });
    await api('POST', '/api/ads/expenses', { day: pk(0), category: 'Packing', amount: 150 });
    const { now } = await get('/profit');
    assert.equal(now.ads.confirmed_orders, 3);
    assert.equal(now.ads.delivered_orders, 2);
    assert.equal(now.ads.revenue, 2900 + 900);
    assert.equal(now.ads.roas, 3800 / 400);
    assert.equal(now.ads.gross_profit, 2900 - 1700);
    assert.equal(now.ads.net_profit, 800);
    assert.equal(now.ads.cost_missing, 1);
    assert.equal(now.ads.cost_per_lead, 400);
    assert.equal(now.business.delivery_collected, 520);
    assert.equal(now.business.other_expenses, 150);
    assert.equal(now.business.true_net, 650);
    assert.ok(Math.abs(now.business.margin - 65000 / 2900) < 1e-9);
    const { missing_costs: missing, months, days } = await get('/profit');
    assert.equal(months.length, 12);
    assert.equal(months.at(-1).revenue_all + months.at(-2).revenue_all, 3800);
    assert.equal(months[0].spend, null, 'not fetched: unknown');
    assert.equal(days.reduce((x, d) => x + d.qualified_leads, 0), 1);
    assert.equal(missing.length, 1);
    await api('POST', '/api/ads/costs', { sku: missing[0].sku, cost: 400 });
    const after = (await get('/profit')).now;
    assert.equal(after.ads.gross_profit, 1700);
    assert.equal(after.business.cost_missing, 0);
  });

  test('profit is unknown, not zero, when no purchase price is known', async () => {
    await connectMain();
    const c = await customer();
    await order(c, [[900, null]]);
    const { business } = (await get('/profit')).now;
    assert.equal(business.gross_profit, null);
    assert.equal(business.true_net, null);
    assert.equal(business.margin, null);
  });

  test('the purchase price is copied into the order, so a later price does not change old profit', async () => {
    const { rows: [p] } = await t.pool.query(`insert into products (sku, name, price, purchase_price, quantity) values ('K-1', 'Shoe', 3000, 1100, 5) returning id`);
    const c = await customer();
    const id = await order(c, [[1, 1]]);
    await t.pool.query(`insert into order_items (order_id, product_id, sku, product_name, quantity, unit_price, line_total) values ($1, $2, 'K-1', 'Shoe', 1, 3000, 3000)`, [id, p.id]);
    await t.pool.query('update products set purchase_price = 2000 where id = $1', [p.id]);
    assert.equal((await t.pool.query(`select unit_cost from order_items where sku = 'K-1'`)).rows[0].unit_cost, 1100);
  });

  test('currencies are not mixed: without a rate dollars stay out and are named; with a rate they are converted', async () => {
    meta.insights[100] = [insight('1201', pk(-1), 1000)];
    meta.insights[200] = [insight('2201', pk(-1), 10)];
    await connectMain();
    let { now } = await get('/overview');
    assert.equal(now.ads.spend, 1000);
    assert.deepEqual(now.coverage.missing_rates, ['USD']);
    const dollar = (await get('/ads')).find((a) => a.id === '2201');
    assert.deepEqual([dollar.spend, dollar.spend_own, dollar.cpc], [null, 10, null]);
    assert.equal(now.ads.roas, null, 'spend is missing, so nothing calculated from it is shown');
    assert.equal(now.business.net_after_ads, null);
    await api('PUT', '/api/ads/settings', { rate: { currency: 'USD', value: 280 } });
    ({ now } = await get('/overview'));
    assert.equal(now.ads.spend, 3800);
    assert.deepEqual(now.coverage.missing_rates, []);
    assert.ok((await get('/settings')).settings.rates.USD.set_at);
    assert.equal((await get('/overview?account=100')).now.ads.spend, 1000);
  });

  test('before the first fetched day numbers are unknown, not zero', async () => {
    assert.equal((await get('/overview')).now.ads, null);
    await connectMain();
    const r = await get(`/overview?from=${pk(-100)}&to=${pk(-85)}`);
    assert.equal(r.now.coverage.meta, 'partial');
    assert.equal(r.days[0].spend, null);
    assert.equal(r.days.at(-1).spend, 0);
    assert.equal(r.previous.ads, null);
    assert.equal(r.now.business.net_after_ads, null, 'part of the spend was never fetched');
    assert.equal((await get(`/overview?from=${pk(-60)}&to=${pk(0)}`)).previous.ads, null, 'a half-known period is no comparison');
    assert.equal(r.now.coverage.tracking, 'none');
    assert.equal((await api('GET', `/api/ads/overview?from=${pk(0)}&to=${pk(-1)}`)).status, 400);
    assert.equal((await api('GET', '/api/ads/overview?from=2026-02-31&to=2026-03-01')).status, 400);
  });
});

describe('alerts and findings', () => {
  test('budget steps are raised once, the owner hears from 90%, and nothing is changed at Meta', async () => {
    meta.insights[100] = [insight('1201', pk(0), 920, { conversations: 9 })];
    await connectMain();
    await api('PUT', '/api/ads/settings', { daily_limit: 1000 });
    await mods.alerts.checkAlerts();
    await mods.alerts.checkAlerts();
    let { alerts, budgets } = await get('/settings');
    assert.deepEqual(alerts.filter((a) => a.kind === 'budget').map((a) => a.title), ['90% of the daily budget is used']);
    assert.equal(budgets.find((b) => b.period === 'daily').percent, 92);
    meta.insights[100] = [insight('1201', pk(0), 1100, { conversations: 9 })];
    await mods.sync.runAdsSync({ force: true });
    ({ alerts } = await get('/settings'));
    assert.equal(alerts.filter((a) => a.kind === 'budget').length, 2);
    assert.equal((await t.pool.query(`select 1 from admin_notifications where type = 'ads_alert'`)).rowCount, 2);
    assert.ok(calls.every((c) => c.method === 'GET'));
  });

  test('money without results, billing trouble and a refused ad raise alerts', async () => {
    meta.insights[100] = [insight('1201', pk(-1), 1500, { actions: [] })];
    meta.accounts[0].account_status = 3;
    meta.ads[100][1].effective_status = 'DISAPPROVED';
    meta.ads[100][1].issues_info = [{ error_code: 1, error_summary: 'Policy', error_message: 'x' }];
    await connectMain();
    const kinds = (await get('/settings')).alerts.map((a) => a.kind).sort();
    assert.deepEqual(kinds, ['billing', 'delivery', 'no_results']);
  });

  test('findings need enough data and compare with the own usual level', async () => {
    const day = pk(-1);
    const strong = { impressions: '20000', clicks: '400', inline_link_clicks: '400', conversations: 40 };
    meta.insights[100] = [insight('1201', day, 1000, strong), insight('1202', day, 1000, strong), insight('1203', day, 3000, { impressions: '20000', clicks: '100', inline_link_clicks: '100', conversations: 10 })];
    meta.week[100] = [{ ad_id: '1201', reach: '1000', impressions: '4200', frequency: '4.2' }];
    await connectMain();
    const { findings } = await get('/director');
    const codes = findings.map((f) => `${f.code}:${f.id}`);
    for (const c of ['HIGH_CPM:1203', 'LOW_CTR:1203', 'HIGH_CPC:1203', 'HIGH_COST_PER_CONVERSATION:1203', 'HIGH_FREQUENCY:1201', 'BUDGET_INEFFICIENCY:1002']) assert.ok(codes.includes(c), `${c} in ${codes}`);
    assert.ok(!codes.some((c) => /:1202$/.test(c)));
    assert.ok(findings.every((f) => f.evidence && f.improvement && f.success_measurement && f.confidence));
    meta.insights[100] = [insight('1201', day, 1, { impressions: '100' }), insight('1202', day, 1, { impressions: '100' }), insight('1203', day, 90, { impressions: '100' })];
    meta.week[100] = [];
    await mods.sync.runAdsSync({ force: true });
    assert.deepEqual((await get('/director')).findings, [], 'too little data: no conclusion');
  });
});

describe('AI director', () => {
  const setup = async () => {
    const strong = { impressions: '20000', clicks: '400', inline_link_clicks: '400', conversations: 40 };
    meta.insights[100] = [insight('1201', pk(-1), 1000, strong), insight('1202', pk(-1), 1000, strong), insight('1203', pk(-1), 3000, { impressions: '20000', clicks: '100', inline_link_clicks: '100', conversations: 10 })];
    await connectMain();
  };

  test('the number guard keeps real and correctly calculated numbers and drops invented ones', () => {
    const { allowedNumbers, keepKnown, calculate } = mods.guard;
    assert.equal(calculate('(5,000 - 1000) / 4'), 1000);
    assert.equal(calculate('process.exit()'), null);
    assert.equal(calculate('1/0'), null);
    const { list, checked } = allowedNumbers({ spend: 5000, orders: 4 }, [{ label: 'x', expression: '5000 / 4' }, { label: 'fake', expression: '9999 * 2' }]);
    assert.equal(checked.length, 1);
    const r = keepKnown('Kharcha PKR 5,000 hua. Har order PKR 1,250 ka para. Agle hafte 50 order aayenge. Pehle 3 second behtar karein.', list);
    assert.equal(r.text, 'Kharcha PKR 5,000 hua. Har order PKR 1,250 ka para. Pehle 3 second behtar karein.');
    assert.equal(r.removed, 1);
    assert.equal(keepKnown('خرچہ ۵۰۰۰ روپے۔ آرڈر ۷۷۷ ہوئے۔', list).text, 'خرچہ ۵۰۰۰ روپے۔');
  });

  test('a report stores the real numbers, drops invented sentences and gets no customer data', async () => {
    await setup();
    const c = await customer();
    await touch(c, '1201');
    t.mocks.gemini.script.push(json({
      headline: 'Kharcha PKR 5,000 raha.', summary: 'Meta ke mutabiq 90 chats aayin. Agle mahine 987 orders honge.', good: ['Ad 1201 par 40 chats.'], watch: ['ROAS 12.5 hai.'],
      recommendations: [{ finding: 1, issue: 'Mehnga ad', possible_cause: 'Shayad tasveer', improvement: 'Nayi tasveer', expected_impact: 'Kharcha kam ho sakta hai', success_measurement: 'CPM' }, { finding: 99, issue: 'x', possible_cause: 'x', improvement: 'x', expected_impact: 'x', success_measurement: 'x' }],
      learnings: [{ kind: 'worked', body: 'Ad 1201 ne sab se zyada chats laayin', evidence: '40 chats' }],
    }));
    const r = await api('POST', '/api/ads/reports', { from: pk(-1), to: pk(-1) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.content.summary, 'Meta ke mutabiq 90 chats aayin.');
    assert.deepEqual(r.data.content.watch, []);
    assert.equal(r.data.content.removed_sentences, 2);
    assert.equal(r.data.content.recommendations.length, 1);
    assert.equal(r.data.metrics.period.ads.spend, 5000);
    const sent = JSON.stringify(t.mocks.gemini.requests.at(-1).body);
    assert.ok(!/Customer \d|92300100/.test(sent), 'no names or phone numbers of customers');
    const { recommendations } = await get('/director');
    assert.ok(recommendations.length > 1);
    assert.ok(recommendations.some((x) => x.issue === 'Mehnga ad' && /PKR/.test(x.evidence)));
    assert.equal((await get('/learnings'))[0].source, 'ai');
  });

  test('when the AI cannot answer, the numbers and the fixed advice are still saved', async () => {
    await setup();
    t.mocks.gemini.failWith = 429;
    const r = await api('POST', '/api/ads/reports', { from: pk(-1), to: pk(-1) });
    assert.equal(r.status, 201);
    assert.equal(r.data.content, null);
    assert.ok(r.data.error);
    assert.equal(r.data.metrics.period.ads.meta_conversations, 90);
    assert.ok((await get('/director')).recommendations.every((x) => x.improvement));
  });

  test('a decided suggestion goes into the memory and does not come back at once', async () => {
    await setup();
    t.mocks.gemini.failWith = 429;
    await api('POST', '/api/ads/reports', { from: pk(-1), to: pk(-1) });
    const rec = (await get('/director')).recommendations[0];
    assert.equal((await api('PATCH', `/api/ads/recommendations/${rec.id}`, { status: 'worked', outcome: 'Chats sasti huin' })).status, 200);
    const l = (await get('/learnings'))[0];
    assert.deepEqual([l.kind, l.source], ['worked', 'team']);
    assert.match(l.evidence, /Chats sasti huin/);
    await api('POST', '/api/ads/reports', { from: pk(-1), to: pk(-1) });
    const same = (await get('/director')).recommendations.filter((x) => x.finding === rec.finding && x.ad_id === rec.ad_id && x.campaign_id === rec.campaign_id);
    assert.equal(same.length, 1);
  });

  test('questions are answered from the numbers; an invented answer is withheld', async () => {
    await setup();
    t.mocks.gemini.script.push(json({ calculations: [{ label: 'Per chat', expression: '5000 / 90' }], answer: 'Kal PKR 5,000 kharch hua. Har chat PKR 55.56 ki pari.', period: `${pk(-1)} to ${pk(-1)}`, estimate: false }));
    let r = await api('POST', '/api/ads/ask', { question: 'Kal kitna kharch hua?' });
    assert.equal(r.data.answer, 'Kal PKR 5,000 kharch hua. Har chat PKR 55.56 ki pari.');
    assert.equal(r.data.calculations.length, 1);
    t.mocks.gemini.script.push(json({ answer: 'Kal PKR 77,777 kharch hua.', period: 'kal', estimate: false }));
    r = await api('POST', '/api/ads/ask', { question: 'Kal kitna kharch hua?' });
    assert.match(r.data.answer, /pakka jawab nahi/);
  });

  test('ideas come only from proven winners', async () => {
    await connectMain();
    assert.equal((await api('POST', '/api/ads/ideas', {})).status, 400);
    assert.equal(t.mocks.gemini.requests.length, 0);
    await setup();
    t.mocks.gemini.script.push(json({ ideas: [{ title: 'Unboxing', format: 'Reel', hook: 'Dekhein andar kya hai', script: 'Lot kholein', based_on: 'Ad 1201', why: '40 chats' }] }));
    const r = await api('POST', '/api/ads/ideas', {});
    assert.equal(r.data[0].based_on, 'Ad 1201');
  });

  test('daily, weekly and monthly reports are due once, and not when nothing was advertised', async () => {
    assert.deepEqual(mods.daily.dueReports('2026-06-01').map((r) => [r.kind, r.from, r.to]), [['daily', '2026-05-31', '2026-05-31'], ['weekly', '2026-05-25', '2026-05-31'], ['monthly', '2026-05-01', '2026-05-31']]);
    await setup();
    await t.pool.query('update meta_settings set auto_reports = true');
    t.mocks.gemini.failWith = 429;
    const noon = new Date(`${pk(0)}T07:00:00Z`); // 12:00 in Karachi
    assert.ok((await mods.daily.afterSync(noon)).reports.length >= 1);
    assert.equal((await mods.daily.afterSync(noon)).reports.length, 0);
    await t.pool.query('delete from meta_reports; delete from meta_daily_insights');
    assert.equal((await mods.daily.afterSync(noon)).reports.length, 0);
  });
});

describe('access and export', () => {
  const member = async (body) => {
    const r = await api('POST', '/api/team', { password: 'team-member-pass-1', name: 'Member', ...body });
    assert.ok(r.status < 300, JSON.stringify(r.data));
    return t.login({ email: body.email, password: 'team-member-pass-1' });
  };

  test('only people with the ads permission get in; logins to Meta belong to the owner; names need the customers permission', async () => {
    await connectMain();
    await touch(await customer(), '1201');
    assert.equal((await fetch(`${t.base}/api/ads/overview`)).status, 401);
    const agent = await member({ email: 'a@test.pk', role: 'agent', permissions: ['customers', 'orders'] });
    assert.equal((await agent('GET', '/api/ads/overview')).status, 403);
    const marketer = await member({ email: 'm@test.pk', role: 'marketing', permissions: ['ads'] });
    assert.equal((await marketer('GET', '/api/ads/overview')).status, 200);
    assert.equal((await marketer('POST', '/api/ads/connect/token', { token: TOKEN })).status, 403);
    assert.equal((await marketer('DELETE', '/api/ads/connections/1')).status, 403);
    const { leads } = (await marketer('GET', '/api/ads/leads')).data;
    assert.deepEqual([leads.length, leads[0].customer_name, leads[0].phone], [1, null, null]);
    assert.equal((await marketer('POST', '/api/ads/costs', { sku: 'x', cost: 5 })).status, 403);
    await t.pool.query(`update admin_users set account_ids = '{1}' where email = 'm@test.pk'`);
    assert.equal((await marketer('GET', '/api/ads/overview')).status, 403, 'limited to one WhatsApp number');
  });

  test('there is no route that could change an ad', async () => {
    const files = fs.readdirSync(new URL('../src/services/ads/', import.meta.url)).map((f) => fs.readFileSync(new URL(`../src/services/ads/${f}`, import.meta.url), 'utf8'));
    const posts = files.join('\n').match(/method: '[A-Z]+'/g) || [];
    assert.deepEqual(posts, ["method: 'POST'"], 'only the exchange of the Facebook Login code');
  });

  test('CSV and Excel hold the same numbers; formulas in ad names are harmless', async () => {
    meta.campaigns[100][0].name = '=HYPERLINK("http://x")';
    meta.insights[100] = [insight('1201', pk(-1), 123.456)];
    await connectMain();
    const csv = await (await api.raw('GET', '/api/ads/export?type=campaigns&format=csv')).text();
    assert.match(csv, /"'=HYPERLINK\(""http:\/\/x""\)"/);
    assert.match(csv, /,123\.46,/);
    const res = await api.raw('GET', '/api/ads/export');
    assert.match(res.headers.get('content-disposition'), /revive-ads-all-.*\.xlsx/);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ads-'));
    fs.writeFileSync(path.join(dir, 'a.xlsx'), Buffer.from(await res.arrayBuffer()));
    // Python's zip and XML readers check the checksums and the structure.
    const out = execFileSync('python3', ['-I', '-c', `
import sys, zipfile, xml.dom.minidom as x
z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None
[x.parseString(z.read(n)) for n in z.namelist()]
print(len([n for n in z.namelist() if 'worksheets' in n]), b'<v>123.46</v>' in z.read('xl/worksheets/sheet2.xml'))`, path.join(dir, 'a.xlsx')]).toString().trim();
    fs.rmSync(dir, { recursive: true });
    assert.equal(out, '4 True');
    assert.equal((await api('GET', '/api/ads/export?type=all&format=csv')).status, 400);
  });

  test('every detail page works', async () => {
    meta.insights[100] = [insight('1201', pk(-1), 100, { conversations: 5 })];
    await connectMain();
    const c = await get('/campaigns/1001');
    assert.deepEqual([c.ads.length, c.ad_sets.length, c.item.spend, c.days.length], [2, 1, 100, 7]);
    assert.equal((await get('/ad-sets/1101')).ads.length, 2);
    assert.equal((await get('/ads/1201')).days.at(-2).conversations, 5);
    assert.equal((await api('GET', '/api/ads/ads/5')).status, 404);
  });
});
