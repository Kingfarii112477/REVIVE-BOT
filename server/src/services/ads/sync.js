/**
 * Copies campaigns, ad sets, ads and daily results from Meta into our database.
 *  - First run of an account: the last 90 days. Older months on request (Accounts page).
 *  - Later runs: the last 3 days, and once a day the last 28 (Meta still corrects results that long).
 *  - Each account is handled on its own: a broken one never stops the others.
 */
import { config } from '../../config.js';
import { many, one, query, tx } from '../../db/pool.js';
import { HttpError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { inBackground } from '../../lib/runtime.js';
import { adsGet, adsGetAll, isAuthError, isRateLimit } from './client.js';
import { connectionFailed, moneyOrNone, refreshAccounts, toClient } from './connections.js';
import { afterSync } from './daily.js';
import { addDays, dayIn, getAdsSettings } from './settings.js';

const FIRST_DAYS = 90;
const CORRECTION_DAYS = 28;
const CHUNK_DAYS = 30;
const OLDEST_MONTHS = 36;
const CAMPAIGN_STATUSES = ['ACTIVE', 'PAUSED', 'ARCHIVED', 'IN_PROCESS', 'WITH_ISSUES'];
const AD_SET_STATUSES = [...CAMPAIGN_STATUSES, 'CAMPAIGN_PAUSED'];
const AD_STATUSES = [...AD_SET_STATUSES, 'ADSET_PAUSED', 'DISAPPROVED', 'PENDING_BILLING_INFO', 'PENDING_REVIEW', 'PREAPPROVED'];

const digits = (v) => String(v || '').replace(/\D/g, '');
/** Digits of a full international number; null for anything that is not one. */
export const waNumber = (v) => (/^\d{8,15}$/.test(digits(v)) ? digits(v) : null);
const issues = (list) => (list?.length ? JSON.stringify(list.map((i) => ({ code: i.error_code, summary: i.error_summary, message: i.error_message }))) : null);

/** The number in a wa.me or api.whatsapp.com link. Meta's own ads use a link without a number: null. */
export function numberInLink(link) {
  try {
    const url = new URL(link);
    if (/(^|\.)wa\.me$/.test(url.hostname)) return waNumber(url.pathname);
    if (/(^|\.)whatsapp\.com$/.test(url.hostname)) return waNumber(url.searchParams.get('phone'));
  } catch { /* not an address */ }
  return null;
}

/** One flat record from the many shapes an ad creative can have. */
export function readCreative(c = {}) {
  const spec = c.object_story_spec || {};
  const data = spec.link_data || spec.video_data || spec.template_data || spec.photo_data || {};
  const feed = c.asset_feed_spec || {};
  const cta = data.call_to_action || {};
  const link = c.link_url || data.link || cta.value?.link || feed.link_urls?.[0]?.website_url || null;
  return {
    creative_id: c.id || null,
    object_type: c.object_type || null,
    page_id: spec.page_id || c.effective_object_story_id?.split('_')[0] || c.actor_id || null,
    instagram_user_id: c.instagram_user_id || spec.instagram_user_id || null,
    headline: c.title || data.name || data.title || feed.titles?.[0]?.text || null,
    body: c.body || data.message || feed.bodies?.[0]?.text || null,
    call_to_action: c.call_to_action_type || cta.type || feed.call_to_action_types?.[0] || null,
    link_url: link,
    video_id: c.video_id || data.video_id || feed.videos?.[0]?.video_id || null,
    image_url: c.image_url || data.picture || data.image_url || null,
    thumbnail_url: c.thumbnail_url || null,
    whatsapp_number: waNumber(cta.value?.whatsapp_number) || numberInLink(link),
  };
}

/** Meta counts the same event under several names; the first one present is used, never their sum. */
const action = (list, ...names) => {
  for (const n of names) {
    const hit = list?.find((a) => a.action_type === n);
    if (hit) return Number(hit.value) || 0;
  }
  return 0;
};
export const readInsight = (r) => ({
  spend: Number(r.spend) || 0,
  impressions: Number(r.impressions) || 0,
  reach: Number(r.reach) || 0,
  clicks: Number(r.clicks) || 0,
  link_clicks: Number(r.inline_link_clicks) || 0,
  landing_page_views: action(r.actions, 'omni_landing_page_view', 'landing_page_view'),
  conversations: action(r.actions, 'onsite_conversion.messaging_conversation_started_7d'),
  leads: action(r.actions, 'lead', 'onsite_conversion.lead_grouped'),
  purchases: action(r.actions, 'omni_purchase', 'purchase', 'onsite_conversion.purchase'),
  purchase_value: action(r.action_values, 'omni_purchase', 'purchase', 'onsite_conversion.purchase'),
});

const upsert = (c, table, row) => {
  const cols = Object.keys(row);
  return c.query(
    `insert into ${table} (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})
     on conflict (id) do update set ${cols.filter((k) => k !== 'id').map((k) => `${k} = excluded.${k}`).join(', ')}, synced_at = now()`,
    Object.values(row),
  );
};

/** Names of Pages and Instagram accounts. Only for display: a refusal here changes nothing. */
async function readAssets(conn, act) {
  const names = async (edge, field) => Object.fromEntries((await adsGetAll(conn, `${act}/${edge}`, { fields: `id,${field}` }).catch(() => [])).map((x) => [x.id, x[field]]));
  const [pages, instagram] = await Promise.all([names('promote_pages', 'name'), names('instagram_accounts', 'username')]);
  return { pages, instagram };
}

const CREATIVE = 'id,title,body,object_type,call_to_action_type,link_url,image_url,thumbnail_url,video_id,actor_id,instagram_user_id,object_story_spec,asset_feed_spec,effective_object_story_id';
const AD_FIELDS = 'id,name,status,effective_status,created_time,adset_id,campaign_id,issues_info,preview_shareable_link';

/** A larger thumbnail needs a special form of the request; the small one is used if Meta refuses it. */
const readAds = (conn, act) => {
  const get = (creative) => adsGetAll(conn, `${act}/ads`, { fields: `${AD_FIELDS},${creative}{${CREATIVE}}`, effective_status: AD_STATUSES }, { limit: 50 });
  return get('creative.thumbnail_width(600).thumbnail_height(600)').catch((err) => {
    if (Number(err.details?.code) !== 100) throw err;
    return get('creative');
  });
};

async function syncStructure(conn, account) {
  const act = `act_${account.id}`;
  const cur = account.currency;
  const campaigns = await adsGetAll(conn, `${act}/campaigns`, {
    fields: 'id,name,objective,status,effective_status,daily_budget,lifetime_budget,budget_remaining,start_time,stop_time,created_time,issues_info',
    effective_status: CAMPAIGN_STATUSES,
  });
  const adSets = await adsGetAll(conn, `${act}/adsets`, {
    fields: 'id,name,campaign_id,status,effective_status,daily_budget,lifetime_budget,optimization_goal,destination_type,promoted_object,targeting,learning_stage_info,start_time,end_time,issues_info',
    effective_status: AD_SET_STATUSES,
  });
  const ads = await readAds(conn, act);
  const assets = await readAssets(conn, act);

  await tx(async (c) => {
    for (const x of campaigns) {
      await upsert(c, 'meta_campaigns', {
        id: x.id, account_id: account.id, name: x.name, objective: x.objective || null, status: x.status, effective_status: x.effective_status,
        daily_budget: moneyOrNone(x.daily_budget, cur), lifetime_budget: moneyOrNone(x.lifetime_budget, cur), budget_remaining: moneyOrNone(x.budget_remaining, cur),
        start_time: x.start_time || null, stop_time: x.stop_time || null, created_time: x.created_time || null, issues: issues(x.issues_info),
      });
    }
    const known = new Set((await c.query('select id from meta_campaigns where account_id = $1', [account.id])).rows.map((r) => r.id));
    for (const x of adSets.filter((s) => known.has(s.campaign_id))) {
      await upsert(c, 'meta_ad_sets', {
        id: x.id, account_id: account.id, campaign_id: x.campaign_id, name: x.name, status: x.status, effective_status: x.effective_status,
        daily_budget: moneyOrNone(x.daily_budget, cur), lifetime_budget: moneyOrNone(x.lifetime_budget, cur),
        optimization_goal: x.optimization_goal || null, destination_type: x.destination_type || null,
        whatsapp_number: waNumber(x.promoted_object?.whatsapp_phone_number), page_id: x.promoted_object?.page_id || null,
        targeting: x.targeting ? JSON.stringify(x.targeting) : null, learning_stage: x.learning_stage_info?.status || null,
        start_time: x.start_time || null, end_time: x.end_time || null, issues: issues(x.issues_info),
      });
    }
    const knownSets = new Set((await c.query('select id from meta_ad_sets where account_id = $1', [account.id])).rows.map((r) => r.id));
    for (const x of ads.filter((a) => known.has(a.campaign_id) && knownSets.has(a.adset_id))) {
      await upsert(c, 'meta_ads', {
        id: x.id, account_id: account.id, campaign_id: x.campaign_id, ad_set_id: x.adset_id, name: x.name, status: x.status, effective_status: x.effective_status,
        created_time: x.created_time || null, preview_url: x.preview_shareable_link || null, issues: issues(x.issues_info), ...readCreative(x.creative),
      });
    }
    // The lists were complete, so what is missing from them was deleted at Meta. Its history stays here.
    for (const [table, list] of [['meta_campaigns', campaigns], ['meta_ad_sets', adSets], ['meta_ads', ads]]) {
      await c.query(`update ${table} set status = 'DELETED', effective_status = 'DELETED' where account_id = $1 and not (id = any($2)) and effective_status is distinct from 'DELETED'`, [account.id, list.map((x) => x.id)]);
    }
    await c.query('update meta_ad_accounts set assets = $2 where id = $1', [account.id, JSON.stringify(assets)]);
  });
  return { campaigns: campaigns.length, ad_sets: adSets.length, ads: ads.length };
}

const INSIGHT_FIELDS = 'ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,spend,impressions,reach,clicks,inline_link_clicks,actions,action_values';

/** Daily results of a period. The stored days are replaced, so a correction at Meta also arrives here. */
async function syncInsights(conn, account, since, until) {
  const rows = await adsGetAll(conn, `act_${account.id}/insights`, {
    level: 'ad', time_increment: 1, time_range: { since, until }, fields: INSIGHT_FIELDS,
  }, { limit: 200 });
  await tx(async (c) => {
    const known = new Set((await c.query('select id from meta_ads where account_id = $1', [account.id])).rows.map((r) => r.id));
    for (const r of rows) {
      if (known.has(r.ad_id)) continue;
      // An ad deleted before the first sync: only its name and results still exist.
      await c.query(`insert into meta_campaigns (id, account_id, name, status, effective_status) values ($1, $2, $3, 'DELETED', 'DELETED') on conflict (id) do nothing`, [r.campaign_id, account.id, r.campaign_name || r.campaign_id]);
      await c.query(`insert into meta_ad_sets (id, account_id, campaign_id, name, status, effective_status) values ($1, $2, $3, $4, 'DELETED', 'DELETED') on conflict (id) do nothing`, [r.adset_id, account.id, r.campaign_id, r.adset_name || r.adset_id]);
      await c.query(`insert into meta_ads (id, account_id, campaign_id, ad_set_id, name, status, effective_status) values ($1, $2, $3, $4, $5, 'DELETED', 'DELETED') on conflict (id) do nothing`, [r.ad_id, account.id, r.campaign_id, r.adset_id, r.ad_name || r.ad_id]);
      known.add(r.ad_id);
    }
    await c.query('delete from meta_daily_insights where account_id = $1 and day between $2 and $3', [account.id, since, until]);
    const values = rows.map((r) => ({ ad_id: r.ad_id, day: r.date_start, account_id: account.id, campaign_id: r.campaign_id, ad_set_id: r.adset_id, updated_at: new Date(), ...readInsight(r) }));
    for (let i = 0; i < values.length; i += 1000) {
      await c.query('insert into meta_daily_insights select * from jsonb_populate_recordset(null::meta_daily_insights, $1::jsonb) on conflict (ad_id, day) do nothing', [JSON.stringify(values.slice(i, i + 1000))]);
    }
  });
  return rows.length;
}

/** People reached in the last 7 days: days cannot be added up, so Meta is asked for the whole week. */
async function syncFrequency(conn, account) {
  const rows = await adsGetAll(conn, `act_${account.id}/insights`, { level: 'ad', date_preset: 'last_7d', fields: 'ad_id,reach,impressions,frequency' }, { limit: 200 });
  await query('update meta_ads set reach_7d = null, impressions_7d = null, frequency_7d = null where account_id = $1', [account.id]);
  await query(
    `update meta_ads a set reach_7d = x.reach, impressions_7d = x.impressions, frequency_7d = x.frequency
       from jsonb_to_recordset($2::jsonb) as x(ad_id text, reach bigint, impressions bigint, frequency numeric) where a.id = x.ad_id and a.account_id = $1`,
    [account.id, JSON.stringify(rows)],
  );
}

async function syncAccount(account, { older = false, full = false, deadline = Infinity } = {}) {
  const conn = toClient(account);
  const today = dayIn(account.timezone);
  const structure = await syncStructure(conn, account);
  const fresh = !account.history_from;
  const wantFull = full || fresh || !account.full_synced_at || Date.now() - new Date(account.full_synced_at) > 24 * 3600_000;
  let rows = 0;
  // Newest days first, so an interrupted first run already shows something useful.
  let recent = addDays(today, -(wantFull ? CORRECTION_DAYS : 3) + 1);
  // After a long pause (expired login) the days in between are fetched too.
  const lastDay = account.last_synced_at && addDays(dayIn(account.timezone, new Date(account.last_synced_at)), -2);
  if (lastDay && lastDay < recent) recent = lastDay;
  rows += await syncInsights(conn, account, recent, today);
  let from = account.history_from && account.history_from < recent ? account.history_from : recent;
  await query('update meta_ad_accounts set history_from = $2 where id = $1', [account.id, from]);
  const oldest = addDays(today, -Math.floor(OLDEST_MONTHS * 30.4));
  let goal = addDays(today, -FIRST_DAYS + 1);
  if (older) goal = addDays(from, -FIRST_DAYS);
  if (goal < oldest) goal = oldest;
  while (from > goal && Date.now() < deadline) {
    const until = addDays(from, -1);
    const since = addDays(until, -CHUNK_DAYS + 1) > goal ? addDays(until, -CHUNK_DAYS + 1) : goal;
    rows += await syncInsights(conn, account, since, until);
    from = since;
    await query('update meta_ad_accounts set history_from = $2 where id = $1', [account.id, from]);
  }
  await syncFrequency(conn, account);
  await query(
    `update meta_ad_accounts set last_synced_at = now(), last_error = null, last_error_at = null, rate_limited_until = null,
            full_synced_at = case when $2 then now() else full_synced_at end where id = $1`,
    [account.id, wantFull],
  );
  return { ...structure, rows };
}

/**
 * Sync the accounts that are due. force: all of them now. older: also 90 days further back.
 * Safe to start twice: a second run ends at once while one is working.
 */
export async function runAdsSync({ accountId = null, force = false, older = false, budgetMs = 12 * 60 * 1000 } = {}) {
  if (!(await one('select 1 from meta_connections limit 1'))) return { skipped: 'not connected' };
  const locked = await one(
    `insert into job_locks (name, locked_until) values ('ads', now() + interval '14 minutes')
     on conflict (name) do update set locked_until = excluded.locked_until where job_locks.locked_until <= now() returning name`,
  );
  if (!locked) return { skipped: 'already running' };
  const deadline = Date.now() + budgetMs;
  const result = {};
  try {
    const settings = await getAdsSettings();
    const due = (await many(
      `select id from meta_ad_accounts where enabled and ($1::text is null or id = $1) and ($2 or last_synced_at is null or last_synced_at < now() - make_interval(mins => $3))
         and (rate_limited_until is null or rate_limited_until < now())`,
      [accountId, force, settings.sync_minutes - 5],
    )).map((a) => a.id);
    if (!due.length) return { skipped: 'nothing due' };
    await refreshAccounts();
    // A login that failed a moment ago is not used again for each of its accounts.
    const accounts = await many(
      `select a.*, to_char(a.history_from, 'YYYY-MM-DD') as history_from, c.id as conn_id, c.name as conn_name, c.token_encrypted, c.use_proof
         from meta_ad_accounts a join meta_connections c on c.id = a.connection_id where a.id = any($1) and c.status = 'connected' order by a.last_synced_at nulls first`,
      [due],
    );
    for (const account of accounts) {
      if (Date.now() > deadline) break;
      try {
        result[account.id] = await syncAccount(account, { older, full: force, deadline });
      } catch (err) {
        result[account.id] = { error: err.message };
        await query(
          `update meta_ad_accounts set last_error = $2, last_error_at = now(), rate_limited_until = case when $3::int is null then rate_limited_until else now() + make_interval(mins => $3) end where id = $1`,
          [account.id, err.message.slice(0, 500), isRateLimit(err) ? err.details.waitMinutes : null],
        );
        if (isAuthError(err)) await connectionFailed({ id: account.conn_id, name: account.conn_name }, err);
        else if (!isRateLimit(err)) await logger.error('ads.sync', err, { account: account.id });
      }
    }
    result.after = await afterSync().catch((err) => logger.error('ads.after_sync', err).then(() => ({ error: err.message })));
    return result;
  } finally {
    await query(`update job_locks set locked_until = now() where name = 'ads'`).catch(() => {});
  }
}

export const isSyncing = async () => Boolean(await one(`select 1 from job_locks where name = 'ads' and locked_until > now()`));

/** Start a sync without waiting for it (the dashboard then watches the account's sync time). */
export async function startSync(options) {
  if (options.accountId && !(await one('select 1 from meta_ad_accounts where id = $1 and connection_id is not null', [options.accountId]))) {
    throw new HttpError(400, 'No connected login can open this ad account');
  }
  const job = inBackground('ads', options, () => runAdsSync(options)).catch((err) => logger.error('ads.sync', err));
  if (config.isTest) await job;
}

const reachCache = new Map(); // key -> { at, value }

/**
 * People reached in a period. Only Meta can tell: the same person seen on two days or by two ads counts once.
 * Asked live and remembered for 15 minutes.
 */
export async function rangeReach({ accountId, from, to, campaignId = null }) {
  const account = await one(
    `select a.id, a.name, a.currency, c.token_encrypted, c.use_proof from meta_ad_accounts a join meta_connections c on c.id = a.connection_id
      where a.id = $1 and c.status = 'connected' and (a.rate_limited_until is null or a.rate_limited_until < now())`, [accountId]);
  if (!account) return { id: accountId, reach: null, error: 'not connected' };
  const key = [accountId, from, to, campaignId].join('|');
  const hit = reachCache.get(key);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.value;
  try {
    const r = (await adsGet(toClient(account), campaignId ? `${campaignId}/insights` : `act_${accountId}/insights`, {
      fields: 'reach,frequency,impressions,spend', time_range: { since: from, until: to },
    })).data?.[0];
    const value = { id: account.id, name: account.name, reach: Number(r?.reach) || 0, frequency: Number(r?.frequency) || null, spend: Number(r?.spend) || 0, currency: account.currency, at: new Date() };
    if (reachCache.size > 200) reachCache.clear();
    reachCache.set(key, { at: Date.now(), value });
    return value;
  } catch (err) {
    return { id: account.id, name: account.name, reach: null, error: err.message };
  }
}
