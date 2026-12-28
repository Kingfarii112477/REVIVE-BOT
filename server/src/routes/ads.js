import express from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { many, one, query } from '../db/pool.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { normalizePhone } from '../lib/phone.js';
import { requireAuth } from '../middleware/auth.js';
import { hasPermission, requireOwner, requirePermission } from '../middleware/permissions.js';
import { accountState, budgetStatus, listAlerts } from '../services/ads/alerts.js';
import { completeLogin, connect, disconnect, isLoginConfigured, listConnections, loginUrl, redirectUri, SCOPES } from '../services/ads/connections.js';
import { ask, createReport, creativeIdeas, decide, getReport, LANGUAGE_KEYS, listRecommendations, listReports } from '../services/ads/director.js';
import { toCsv, toXlsx } from '../services/ads/export.js';
import { findFindings, rankAds } from '../services/ads/findings.js';
import { adRows, byNumber, comparable, daily, destinations, groupRows, leadList, monthly, summary, total } from '../services/ads/metrics.js';
import { addDays, dayIn, daysBetween, getAdsSettings, updateAdsSettings } from '../services/ads/settings.js';
import { isSyncing, rangeReach, startSync, waNumber } from '../services/ads/sync.js';
import { audit } from '../services/audit.js';

/** Meta ads command center. Reading needs the "ads" permission; logins to Meta are the owner's. No route can change an ad. */
export const adsRouter = express.Router();
adsRouter.use(requireAuth, requirePermission('ads'));
// Sales and profit here are those of the whole business, so they are not for someone limited to one WhatsApp number.
adsRouter.use((req, _res, next) => next(req.admin.account_ids ? new HttpError(403, 'Meta ads show the whole business. The owner must give you access to all WhatsApp numbers first.') : undefined));

const baseUrl = (req) => `${req.protocol}://${req.get('host')}`;
const id = z.coerce.number().int().positive();
const metaId = z.string().regex(/^\d{1,30}$/, 'Invalid id');
const isDay = z.string().regex(/^\d{4}-\d\d-\d\d$/).refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'Not a date');
const amount = z.coerce.number().positive().max(1e10);

/** from, to, account and model of a request. Without dates: the last 7 days including today. */
function range(q) {
  const today = dayIn();
  const r = z.object({ from: isDay.default(addDays(today, -6)), to: isDay.default(today), account: metaId.optional(), model: z.enum(['last', 'first']).default('last') })
    .parse({ from: q.from || undefined, to: q.to || undefined, account: q.account && q.account !== 'all' ? q.account : undefined, model: q.model || undefined });
  if (r.from > r.to) throw new HttpError(400, 'The first day must be before the last day');
  if (daysBetween(r.from, r.to) > 1100) throw new HttpError(400, 'Choose at most 3 years');
  return { from: r.from, to: r.to, accountId: r.account || null, model: r.model };
}
const measured = (s) => ({ ...s, ads: comparable(s.ads, s.coverage) });
const before = (r) => ({ ...r, from: addDays(r.from, -daysBetween(r.from, r.to)), to: addDays(r.from, -1) });

/* ---------------------------------------------------------------- overview */

adsRouter.get('/overview', asyncHandler(async (req, res) => {
  const r = range(req.query);
  const settings = await getAdsSettings();
  const [now, previous, days, rows, freshness, budgets, alerts] = await Promise.all([
    summary({ ...r, settings }), summary({ ...before(r), settings }).then(measured), daily({ ...r, settings }), adRows({ ...r, settings }),
    one(`select min(last_synced_at) as synced_at, count(*) as accounts, count(*) filter (where last_error is not null) as failing from meta_ad_accounts where enabled and ($1::text is null or id = $1)`, [r.accountId]),
    budgetStatus(settings), listAlerts(5),
  ]);
  const has = (key, list) => new Set(list.map((x) => x[key])).size;
  const running = rows.filter((x) => x.effective_status === 'ACTIVE');
  const campaigns = await one(
    `select count(*) as total, count(*) filter (where effective_status = 'ACTIVE') as active, count(*) filter (where effective_status = 'PAUSED') as paused
       from meta_campaigns where effective_status <> 'DELETED' and ($1::text is null or account_id = $1)`, [r.accountId]);
  res.json({
    now, previous, days, freshness: { ...freshness, syncing: await isSyncing() }, budgets, alerts,
    counts: { campaigns: campaigns.total, campaigns_active: campaigns.active, campaigns_paused: campaigns.paused, ad_sets: has('ad_set_id', rows.filter((x) => x.effective_status !== 'DELETED')), ads_active: running.length },
    top_campaigns: [...groupRows(rows, 'campaign_id')].map(([cid, list]) => ({ id: cid, name: list[0].campaign_name, ...total(list) })).filter((c) => c.spend > 0).sort((a, b) => b.spend - a.spend).slice(0, 8),
  });
}));

// Reach comes live from Meta, so it has its own request and never holds up the page.
adsRouter.get('/reach', asyncHandler(async (req, res) => {
  const { from, to, accountId } = range(req.query);
  const campaignId = req.query.campaign ? metaId.parse(req.query.campaign) : null;
  const accounts = await many(
    `select id from meta_ad_accounts a where enabled and connection_id is not null and ($1::text is null or id = $1)
        and ($2::text is null or exists (select 1 from meta_campaigns c where c.id = $2 and c.account_id = a.id)) order by id limit 10`, [accountId, campaignId]);
  res.json(await Promise.all(accounts.map((a) => rangeReach({ accountId: a.id, from, to, campaignId }))));
}));

/* ---------------------------------------------------------------- accounts and connection */

const accountList = () => many(
  `select a.id, a.name, a.business_id, a.business_name, a.currency, a.timezone, a.account_status, a.disable_reason, a.amount_spent, a.spend_cap, a.balance, a.enabled,
          to_char(a.history_from, 'YYYY-MM-DD') as history_from, a.last_synced_at, a.last_error, a.last_error_at, a.rate_limited_until, a.connection_id, c.status as connection_status, c.name as connection_name,
          (select count(*) from meta_campaigns k where k.account_id = a.id and k.effective_status = 'ACTIVE') as active_campaigns, (select count(*) from meta_ads x where x.account_id = a.id) as ads
     from meta_ad_accounts a left join meta_connections c on c.id = a.connection_id order by a.name nulls last, a.id`);

adsRouter.get('/accounts', asyncHandler(async (req, res) => {
  const r = range(req.query);
  const settings = await getAdsSettings();
  const rows = groupRows(await adRows({ ...r, accountId: null, settings }), 'account_id');
  res.json({
    accounts: (await accountList()).map((a) => {
      const list = rows.get(a.id) || [];
      const own = list.some((x) => x.spend_own !== null) ? list.reduce((s, x) => s + (x.spend_own || 0), 0) : 0;
      return { ...a, state: accountState(a.account_status), remaining: a.spend_cap ? a.spend_cap - a.amount_spent : null, rate: a.currency === 'PKR' ? null : settings.rates[a.currency] || null, spend_own: own, metrics: total(list) };
    }),
    connections: await listConnections(),
    login: { configured: isLoginConfigured(), redirect_uri: redirectUri(baseUrl(req)), scopes: SCOPES },
    syncing: await isSyncing(),
  });
}));

adsRouter.post('/connect/login', requireOwner, asyncHandler(async (req, res) => {
  res.json({ url: loginUrl(req.admin, baseUrl(req)) });
}));

adsRouter.get('/callback', requireOwner, asyncHandler(async (req, res) => {
  const back = (params) => res.redirect(`/ads/accounts?${new URLSearchParams(params)}`);
  if (req.query.error) return back({ error: String(req.query.error_description || req.query.error).slice(0, 200) });
  try {
    const c = await completeLogin({ admin: req.admin, code: req.query.code, state: req.query.state, baseUrl: baseUrl(req) });
    await audit(req.admin, 'ads_connected', { target: c.name, detail: { method: 'facebook_login', accounts: c.accounts.length } });
    await startSync({ force: true });
    return back({ connected: String(c.accounts.length) });
  } catch (err) {
    await logger.error('ads.connect', err);
    return back({ error: err.message.slice(0, 200) });
  }
}));

adsRouter.post('/connect/token', requireOwner, asyncHandler(async (req, res) => {
  const { token } = z.object({ token: z.string().trim().min(20, 'This is not an access token').max(1000).regex(/^\S+$/, 'A token has no spaces') }).parse(req.body);
  const c = await connect({ token, admin: req.admin });
  await audit(req.admin, 'ads_connected', { target: c.name, detail: { method: 'token', accounts: c.accounts.length } });
  await startSync({ force: true });
  res.json(c);
}));

adsRouter.delete('/connections/:id', requireOwner, asyncHandler(async (req, res) => {
  const c = await disconnect(id.parse(req.params.id));
  await audit(req.admin, 'ads_disconnected', { target: c.name });
  res.json({ ok: true });
}));

adsRouter.patch('/accounts/:id', requireOwner, asyncHandler(async (req, res) => {
  const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
  const a = await one('update meta_ad_accounts set enabled = $2 where id = $1 returning name', [metaId.parse(req.params.id), enabled]);
  if (!a) throw new HttpError(404, 'Ad account not found');
  await audit(req.admin, enabled ? 'ads_account_on' : 'ads_account_off', { target: a.name || req.params.id });
  res.json({ ok: true });
}));

adsRouter.post('/sync', asyncHandler(async (req, res) => {
  const body = z.object({ account: metaId.optional(), older: z.boolean().default(false) }).parse(req.body || {});
  if (!(await one('select 1 from meta_connections limit 1'))) throw new HttpError(400, 'Connect a Meta login first');
  if (await isSyncing()) throw new HttpError(409, 'A sync is already running');
  await startSync({ accountId: body.account || null, force: true, older: body.older });
  await audit(req.admin, 'ads_sync', { target: body.account || 'all', detail: { older: body.older } });
  res.status(202).json({ started: true });
}));

/* ---------------------------------------------------------------- campaigns, ad sets, ads */

const campaignState = (c) => {
  if (['ARCHIVED', 'DELETED'].includes(c.effective_status)) return 'ARCHIVED';
  if (c.stop_time && new Date(c.stop_time) < new Date()) return 'COMPLETED';
  if (c.effective_status === 'ACTIVE' && c.start_time && new Date(c.start_time) > new Date()) return 'SCHEDULED';
  return c.effective_status === 'ACTIVE' ? 'ACTIVE' : c.effective_status || 'UNKNOWN';
};

/** WhatsApp numbers of a group of ads, each once. */
const numbersOf = (list, where) => [...new Map(list.map((a) => where.get(a.id)).filter((d) => d && d.source !== 'unknown').map((d) => [`${d.phone}|${d.source}`, d])).values()];

async function campaignRows(r) {
  const [rows, where] = [await adRows(r), await destinations(r.accountId)];
  const groups = groupRows(rows, 'campaign_id');
  const list = await many(
    `select c.*, m.name as account_name, m.currency from meta_campaigns c join meta_ad_accounts m on m.id = c.account_id where $1::text is null or c.account_id = $1 order by c.created_time desc nulls last`, [r.accountId]);
  return list.map((c) => {
    const ads = groups.get(c.id) || [];
    return { ...c, state: campaignState(c), numbers: numbersOf(ads, where), ad_count: ads.length, active_ads: ads.filter((a) => a.effective_status === 'ACTIVE').length, ...total(ads) };
  });
}

async function adSetRows(r) {
  const groups = groupRows(await adRows(r), 'ad_set_id');
  const list = await many(
    `select s.*, c.name as campaign_name, c.objective, c.daily_budget as campaign_daily_budget, m.name as account_name, m.currency from meta_ad_sets s join meta_campaigns c on c.id = s.campaign_id
       join meta_ad_accounts m on m.id = s.account_id where $1::text is null or s.account_id = $1 order by s.start_time desc nulls last`, [r.accountId]);
  return list.map((s) => ({ ...s, state: campaignState({ ...s, stop_time: s.end_time }), ad_count: groups.get(s.id)?.length || 0, ...total(groups.get(s.id) || []) }));
}

async function adList(r) {
  const [rows, where, accounts] = [await adRows(r), await destinations(r.accountId), await many('select id, assets from meta_ad_accounts')];
  const assets = new Map(accounts.map((a) => [a.id, a.assets]));
  return rows.map((a) => ({
    ...a, destination: where.get(a.id), page_name: assets.get(a.account_id)?.pages?.[a.page_id] || null, instagram_name: assets.get(a.account_id)?.instagram?.[a.instagram_user_id] || null,
  }));
}

adsRouter.get('/campaigns', asyncHandler(async (req, res) => res.json(await campaignRows(range(req.query)))));
adsRouter.get('/ad-sets', asyncHandler(async (req, res) => res.json(await adSetRows(range(req.query)))));
adsRouter.get('/ads', asyncHandler(async (req, res) => {
  const rows = await adList(range(req.query));
  const rank = new Map(rankAds(rows).map((a) => [a.id, a]));
  res.json(rows.map((a) => ({ ...a, rank: rank.get(a.id)?.rank || null, proven: rank.get(a.id)?.proven || false })).sort((a, b) => (b.created_time || '') > (a.created_time || '') ? 1 : -1));
}));

/** One campaign, ad set or ad with its parts, days and findings. */
const detail = (kind) => asyncHandler(async (req, res) => {
  const r = range(req.query);
  const key = metaId.parse(req.params.id);
  const [field, list] = { campaign: ['campaign_id', campaignRows], adset: ['ad_set_id', adSetRows], ad: ['id', adList] }[kind];
  const item = (await list(r)).find((x) => x.id === key);
  if (!item) throw new HttpError(404, 'Not found. It may belong to another ad account.');
  const scope = { campaign: { campaignId: key }, adset: { adSetId: key }, ad: { adId: key } }[kind];
  const [ads, sets, days, previous, earlier, findings] = await Promise.all([
    kind === 'ad' ? [] : adList(r).then((x) => x.filter((a) => a[field] === key)),
    kind === 'campaign' ? adSetRows(r).then((x) => x.filter((s) => s.campaign_id === key)) : [],
    daily({ ...r, ...scope }),
    adRows(before(r)).then((x) => total(x.filter((a) => a[field] === key))),
    summary({ ...before(r), accountId: item.account_id }),
    findFindings(r).then((x) => x.filter((f) => (kind === 'campaign' ? f.campaign_id === key : f.id === key))),
  ]);
  res.json({ item, ads, ad_sets: sets, days, previous: comparable(previous, earlier.coverage) || {}, findings, recommendations: (await listRecommendations()).filter((x) => (kind === 'campaign' ? x.campaign_id : x.ad_id) === key) });
});
adsRouter.get('/campaigns/:id', detail('campaign'));
adsRouter.get('/ad-sets/:id', detail('adset'));
adsRouter.get('/ads/:id', detail('ad'));

adsRouter.put('/ads/:id/number', asyncHandler(async (req, res) => {
  const key = metaId.parse(req.params.id);
  const { phone } = z.object({ phone: z.string().max(30).nullable() }).parse(req.body);
  const number = phone && waNumber(normalizePhone(phone));
  if (phone && !number) throw new HttpError(400, 'Write the number with country code, e.g. 923001234567');
  if (!(await one('select 1 from meta_ads where id = $1', [key]))) throw new HttpError(404, 'Ad not found');
  if (number) {
    await query('insert into meta_ad_destinations (ad_id, whatsapp_number, set_by) values ($1, $2, $3) on conflict (ad_id) do update set whatsapp_number = excluded.whatsapp_number, set_by = excluded.set_by, set_at = now()', [key, number, req.admin.email]);
  } else await query('delete from meta_ad_destinations where ad_id = $1', [key]);
  await audit(req.admin, 'ads_number_set', { target: key, detail: { number: number || null } });
  res.json({ ok: true });
}));

/* ---------------------------------------------------------------- numbers, leads, profit */

adsRouter.get('/numbers', asyncHandler(async (req, res) => {
  const r = range(req.query);
  const [numbers, ads, now] = await Promise.all([byNumber(r), adList(r), summary(r)]);
  res.json({ numbers, coverage: now.coverage, ads: ads.filter((a) => a.effective_status === 'ACTIVE' || a.impressions || a.chats).map((a) => ({ id: a.id, name: a.name, campaign_name: a.campaign_name, effective_status: a.effective_status, destination: a.destination, conversations: a.conversations, chats: a.chats, spend: a.spend })) });
}));

adsRouter.get('/leads', asyncHandler(async (req, res) => {
  const r = range(req.query);
  const list = await leadList({ from: r.from, to: r.to, adId: req.query.ad ? metaId.parse(req.query.ad) : null });
  const people = hasPermission(req.admin, 'customers');
  const now = await summary(r);
  res.json({
    leads: list.map((l) => (people ? l : { ...l, customer_name: null, phone: null, customer_id: null })),
    // Only orders of one chosen ad account when an account is chosen; the origins are always the whole business.
    funnel: now.ads && { conversations: now.ads.conversations, chats: now.ads.chats, qualified_leads: now.ads.qualified_leads, confirmed_orders: now.ads.confirmed_orders, delivered_orders: now.ads.delivered_orders },
    origins: now.origins, coverage: now.coverage,
  });
}));

adsRouter.get('/profit', asyncHandler(async (req, res) => {
  const r = range(req.query);
  const settings = await getAdsSettings();
  const [now, previous, days, months, expenses, missing] = await Promise.all([
    summary({ ...r, settings }), summary({ ...before(r), settings }).then(measured), daily({ ...r, settings }), monthly({ ...r, to: dayIn(), settings }),
    many(`select id, to_char(day, 'YYYY-MM-DD') as day, category, amount, note, created_by from business_expenses where day between $1 and $2 order by day desc, id desc limit 500`, [r.from, r.to]),
    many(
      `select i.sku, i.product_name, count(distinct o.id) as orders from order_items i join orders o on o.id = i.order_id
        where i.unit_cost is null and o.status = 'delivered' and o.payment_status <> 'refunded' and (o.delivered_at at time zone 'Asia/Karachi')::date between $1 and $2 group by 1, 2 order by 3 desc limit 50`, [r.from, r.to]),
  ]);
  res.json({ now, previous, days, months, expenses, missing_costs: missing });
}));

adsRouter.post('/expenses', asyncHandler(async (req, res) => {
  const e = z.object({ day: isDay, category: z.string().trim().min(1).max(60), amount, note: z.string().trim().max(300).nullish() }).parse(req.body);
  const row = await one('insert into business_expenses (day, category, amount, note, created_by) values ($1, $2, $3, $4, $5) returning id', [e.day, e.category, e.amount, e.note || null, req.admin.email]);
  await audit(req.admin, 'expense_added', { target: e.category, detail: { day: e.day, amount: e.amount } });
  res.status(201).json(row);
}));
adsRouter.delete('/expenses/:id', asyncHandler(async (req, res) => {
  const e = await one('delete from business_expenses where id = $1 returning category, amount', [id.parse(req.params.id)]);
  if (!e) throw new HttpError(404, 'Expense not found');
  await audit(req.admin, 'expense_deleted', { target: e.category, detail: { amount: e.amount } });
  res.json({ ok: true });
}));

/** The purchase price of items sold before it was entered; only where none is known. */
adsRouter.post('/costs', requirePermission('pricing'), asyncHandler(async (req, res) => {
  const { sku, cost } = z.object({ sku: z.string().trim().min(1).max(60), cost: amount }).parse(req.body);
  const r = await query('update order_items set unit_cost = $2 where sku = $1 and unit_cost is null', [sku, cost]);
  await audit(req.admin, 'order_cost_set', { target: sku, detail: { cost, items: r.rowCount } });
  res.json({ updated: r.rowCount });
}));

/* ---------------------------------------------------------------- director, reports, memory */

const language = z.enum(LANGUAGE_KEYS).default('roman_urdu');

adsRouter.get('/director', asyncHandler(async (req, res) => {
  const r = range(req.query);
  res.json({ findings: await findFindings(r), recommendations: await listRecommendations(), reports: (await listReports()).slice(0, 5) });
}));
adsRouter.post('/ask', asyncHandler(async (req, res) => {
  const body = z.object({
    question: z.string().trim().min(2).max(500), language,
    history: z.array(z.object({ role: z.enum(['user', 'ai']), text: z.string().max(2000) })).max(12).default([]),
  }).parse(req.body);
  res.json(await ask({ ...body, ...range(req.body) }));
}));
adsRouter.patch('/recommendations/:id', asyncHandler(async (req, res) => {
  const body = z.object({ status: z.enum(['open', 'trying', 'worked', 'did_not_work', 'dismissed']), outcome: z.string().trim().max(500).nullish() }).parse(req.body);
  const row = await decide(id.parse(req.params.id), body, req.admin.email);
  await audit(req.admin, 'ads_recommendation', { target: row.finding, detail: { status: body.status } });
  res.json(row);
}));

adsRouter.get('/reports', asyncHandler(async (_req, res) => res.json(await listReports())));
adsRouter.get('/reports/:id', asyncHandler(async (req, res) => res.json(await getReport(id.parse(req.params.id)))));
adsRouter.post('/reports', asyncHandler(async (req, res) => {
  const body = z.object({ language }).parse(req.body);
  const { from, to } = range(req.body);
  res.status(201).json(await createReport({ kind: 'on_demand', from, to, language: body.language, by: req.admin.email }));
}));

const learning = z.object({ kind: z.enum(['worked', 'failed', 'learned', 'test_next', 'avoid']), body: z.string().trim().min(3).max(1000), evidence: z.string().trim().max(1000).nullish() });
adsRouter.get('/learnings', asyncHandler(async (_req, res) => res.json(await many(
  `select l.*, to_char(l.period_from, 'YYYY-MM-DD') as period_from, to_char(l.period_to, 'YYYY-MM-DD') as period_to from marketing_learnings l order by l.created_at desc limit 300`))));
adsRouter.post('/learnings', asyncHandler(async (req, res) => {
  const l = learning.parse(req.body);
  res.status(201).json(await one(`insert into marketing_learnings (kind, body, evidence, source, created_by) values ($1, $2, $3, 'team', $4) returning *`, [l.kind, l.body, l.evidence || null, req.admin.email]));
}));
adsRouter.delete('/learnings/:id', asyncHandler(async (req, res) => {
  const r = await query('delete from marketing_learnings where id = $1', [id.parse(req.params.id)]);
  if (!r.rowCount) throw new HttpError(404, 'Not found');
  res.json({ ok: true });
}));
adsRouter.post('/ideas', asyncHandler(async (req, res) => {
  const body = z.object({ language }).parse(req.body);
  res.json(await creativeIdeas({ ...range(req.body), ...body }));
}));

/* ---------------------------------------------------------------- budgets, alerts, settings */

adsRouter.get('/settings', asyncHandler(async (_req, res) => {
  const settings = await getAdsSettings();
  const currencies = (await many('select distinct currency from meta_ad_accounts')).map((c) => c.currency);
  res.json({ settings, budgets: await budgetStatus(settings), alerts: await listAlerts(), currencies, api_version: config.meta.adsApiVersion });
}));
adsRouter.put('/settings', asyncHandler(async (req, res) => {
  const limit = amount.nullable().optional();
  const patch = z.object({
    sync_minutes: z.coerce.number().int().min(30).max(1440).optional(), touch_window_days: z.coerce.number().int().min(1).max(365).optional(),
    daily_limit: limit, weekly_budget: limit, monthly_budget: limit,
    cost_increase_percent: z.coerce.number().int().min(10).max(500).optional(), no_result_spend: amount.optional(), auto_reports: z.boolean().optional(),
    rate: z.object({ currency: z.string().regex(/^[A-Z]{3}$/), value: amount }).optional(),
  }).strict().parse(req.body);
  const settings = await updateAdsSettings(patch, req.admin.email);
  await audit(req.admin, 'ads_settings', { detail: patch });
  res.json(settings);
}));

/* ---------------------------------------------------------------- export */

const col = (key, label) => ({ key, label });
const RESULT_COLUMNS = [
  col('spend', 'Spend (PKR)'), col('impressions', 'Impressions'), col('clicks', 'Clicks'), col('link_ctr', 'Link click rate %'), col('cpc', 'Cost per click (PKR)'), col('cpm', 'Cost per 1000 views (PKR)'),
  col('conversations', 'Conversations (Meta)'), col('cost_per_conversation', 'Cost per conversation (PKR)'), col('chats', 'People who wrote (app)'), col('qualified_leads', 'Qualified leads'), col('cost_per_lead', 'Cost per qualified lead (PKR)'),
  col('confirmed_orders', 'Confirmed orders'), col('cost_per_order', 'Cost per confirmed order (PKR)'), col('delivered_orders', 'Delivered orders'), col('revenue', 'Delivered revenue (PKR)'), col('roas', 'ROAS'),
  col('gross_profit', 'Gross profit (PKR)'), col('net_profit', 'Profit after ads (PKR)'), col('cost_missing', 'Delivered orders without purchase price'),
];
const EXPORTS = {
  campaigns: { name: 'Campaigns', columns: [col('id', 'Campaign ID'), col('name', 'Campaign'), col('account_name', 'Ad account'), col('state', 'Status'), col('objective', 'Objective'), ...RESULT_COLUMNS], rows: campaignRows },
  'ad-sets': { name: 'Ad sets', columns: [col('id', 'Ad set ID'), col('name', 'Ad set'), col('campaign_name', 'Campaign'), col('state', 'Status'), ...RESULT_COLUMNS], rows: adSetRows },
  ads: { name: 'Ads', columns: [col('id', 'Ad ID'), col('name', 'Ad'), col('ad_set_name', 'Ad set'), col('campaign_name', 'Campaign'), col('effective_status', 'Status'), col('number', 'WhatsApp number'), col('number_source', 'Number known from'), col('headline', 'Headline'), ...RESULT_COLUMNS],
    rows: async (r) => (await adList(r)).map((a) => ({ ...a, number: a.destination?.phone || a.destination?.name || 'UNKNOWN', number_source: a.destination?.source || 'unknown' })) },
  days: { name: 'Days', columns: [col('day', 'Day'), col('spend', 'Spend (PKR)'), col('impressions', 'Impressions'), col('clicks', 'Clicks'), col('conversations', 'Conversations (Meta)'), col('chats', 'People who wrote (app)'), col('qualified_leads', 'Qualified leads'), col('confirmed_orders', 'Confirmed orders from ads'), col('delivered_orders', 'Delivered orders from ads'), col('revenue', 'Delivered revenue from ads (PKR)'), col('revenue_all', 'Delivered revenue, whole business (PKR)'), col('gross_all', 'Gross profit, whole business, known purchase prices (PKR)')], rows: daily },
};
const tidy = (rows) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? Number(v.toFixed(2)) : v])));

adsRouter.get('/export', asyncHandler(async (req, res) => {
  const r = range(req.query);
  const { type, format } = z.object({ type: z.enum(['all', ...Object.keys(EXPORTS)]).default('all'), format: z.enum(['csv', 'xlsx']).default('xlsx') }).parse({ type: req.query.type, format: req.query.format });
  if (type === 'all' && format === 'csv') throw new HttpError(400, 'A CSV file holds one table. Choose campaigns, ad sets, ads or days.');
  const sheets = [];
  for (const k of type === 'all' ? ['days', 'campaigns', 'ad-sets', 'ads'] : [type]) sheets.push({ name: EXPORTS[k].name, columns: EXPORTS[k].columns, rows: tidy(await EXPORTS[k].rows(r)) });
  res.attachment(`revive-ads-${type}-${r.from}-to-${r.to}.${format}`);
  if (format === 'csv') return res.type('text/csv; charset=utf-8').send(toCsv(sheets[0].columns, sheets[0].rows));
  return res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(toXlsx(sheets));
}));
