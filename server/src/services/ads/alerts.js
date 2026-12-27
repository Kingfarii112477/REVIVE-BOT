/** Alerts about money and delivery. Each one is raised once (per period); nothing is ever paused or changed. */
import { many, one } from '../../db/pool.js';
import { notifyAdmin } from '../notifications.js';
import { findFindings } from './findings.js';
import { adRows, groupRows, total } from './metrics.js';
import { addDays, dayIn, getAdsSettings, rateTable } from './settings.js';

const rs = (n) => `PKR ${Math.round(n).toLocaleString('en-US')}`;
const STEPS = [50, 75, 90, 100];

/** Stored once per dedup key. Important ones also go to the notification bell (and the owner's WhatsApp, if switched on). */
async function raise({ kind, dedup, severity = 'warning', title, body = null, detail = {}, accountId = null, campaignId = null, notify = severity === 'critical' }) {
  const row = await one(
    `insert into meta_alerts (kind, dedup, severity, title, body, detail, account_id, campaign_id) values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (dedup) do nothing returning id`,
    [kind, dedup, severity, title, body, JSON.stringify(detail), accountId, campaignId],
  );
  if (row && notify) await notifyAdmin({ type: 'ads_alert', title: `Meta ads: ${title}`, body });
  return Boolean(row);
}

export function budgetPeriods(today = dayIn()) {
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  return { daily: today, weekly: addDays(today, -weekday), monthly: `${today.slice(0, 8)}01` };
}

/** Money spent against each budget the owner has set. */
export async function budgetStatus(settings) {
  const s = settings || (await getAdsSettings());
  const today = dayIn();
  const start = budgetPeriods(today);
  const oldest = Object.values(start).sort()[0];
  const spent = await one(
    `select ${Object.keys(start).map((k, i) => `coalesce(sum(d.spend * ($1::jsonb ->> m.currency)::numeric) filter (where d.day >= $${i + 3}::date), 0) as ${k}`).join(', ')}
       from meta_daily_insights d join meta_ad_accounts m on m.id = d.account_id where d.day >= $2`,
    [JSON.stringify(rateTable(s)), oldest, start.daily, start.weekly, start.monthly],
  );
  const limits = { daily: s.daily_limit, weekly: s.weekly_budget, monthly: s.monthly_budget };
  return Object.keys(start).map((period) => ({
    period, from: start[period], limit: limits[period], spent: Number(spent[period]),
    percent: limits[period] ? Math.round((Number(spent[period]) / limits[period]) * 100) : null,
  }));
}

const ACCOUNT_PROBLEMS = { 2: 'disabled', 3: 'has an unpaid balance', 7: 'is under risk review', 8: 'waits for a payment', 9: 'is in the grace period of an unpaid bill', 100: 'is being closed', 101: 'is closed' };
export const accountState = (status) => (status === 1 ? 'active' : status === null || status === undefined ? 'unknown' : ACCOUNT_PROBLEMS[status] || `status ${status}`);

export async function checkAlerts() {
  const s = await getAdsSettings();
  const today = dayIn();
  let raised = 0;
  const alert = async (a) => { if (await raise(a)) raised += 1; };

  for (const b of await budgetStatus(s)) {
    if (!b.limit) continue;
    const step = STEPS.filter((x) => b.percent >= x).pop();
    if (!step) continue;
    await alert({
      kind: 'budget', dedup: `budget:${b.period}:${b.from}:${step}`, severity: step >= 100 ? 'critical' : step >= 90 ? 'warning' : 'info', notify: step >= 90,
      title: step >= 100 ? `${b.period} budget is used up` : `${step}% of the ${b.period} budget is used`,
      body: `${rs(b.spent)} of ${rs(b.limit)} (${b.percent}%). Ads keep running: change them in Ads Manager if you want to stop.`, detail: b,
    });
  }

  for (const a of await many('select id, name, currency, account_status, disable_reason, amount_spent, spend_cap, last_error, last_error_at, last_synced_at from meta_ad_accounts where enabled')) {
    const name = a.name || a.id;
    if (a.account_status !== null && a.account_status !== 1) {
      await alert({ kind: 'billing', dedup: `account:${a.id}:${a.account_status}:${today.slice(0, 7)}`, severity: 'critical', accountId: a.id, title: `ad account ${name} ${accountState(a.account_status)}`, body: 'Open Ads Manager → Billing to see what Meta needs.' });
    }
    if (a.spend_cap && a.amount_spent >= a.spend_cap * 0.9) {
      await alert({ kind: 'billing', dedup: `cap:${a.id}:${a.spend_cap}`, severity: 'critical', accountId: a.id, title: `ad account ${name} is close to its spending limit`, body: `${a.currency} ${a.amount_spent} of ${a.spend_cap} used. All ads stop at the limit.` });
    }
    if (a.last_error && a.last_synced_at && Date.now() - new Date(a.last_synced_at) > 12 * 3600_000) {
      await alert({ kind: 'sync', dedup: `sync:${a.id}:${today}`, accountId: a.id, title: `no new numbers from ${name} for 12 hours`, body: a.last_error });
    }
  }

  // The last three finished days against the three before, per running campaign.
  const window = async (from) => new Map([...groupRows(await adRows({ from, to: addDays(from, 2), settings: s }), 'campaign_id')]
    .map(([id, rows]) => [id, { id, name: rows[0].campaign_name, account: rows[0].account_id, active: rows.some((r) => r.effective_status === 'ACTIVE'), chat: rows.some((r) => r.conversations > 0) || /ENGAGEMENT|MESSAGES|LEADS|SALES/.test(rows[0].objective || ''), ...total(rows) }]));
  const [now, before] = await Promise.all([window(addDays(today, -3)), window(addDays(today, -6))]);
  const week = `${budgetPeriods(today).weekly}`;
  for (const c of now.values()) {
    if (!c.active || !c.spend) continue;
    const old = before.get(c.id);
    const base = { accountId: c.account, campaignId: c.id };
    if (c.chat && c.spend >= s.no_result_spend && !c.conversations && !c.meta_leads && !c.purchases) {
      await alert({ ...base, kind: 'no_results', dedup: `none:${c.id}:${week}`, severity: 'critical', title: `"${c.name}" spends money without results`, body: `${rs(c.spend)} in the last 3 days and no chat, lead or purchase reported by Meta.` });
    }
    const more = 1 + s.cost_increase_percent / 100;
    if (old && old.conversations >= 5 && c.conversations >= 3 && c.cost_per_conversation > old.cost_per_conversation * more) {
      await alert({ ...base, kind: 'cost_increase', dedup: `cost:${c.id}:${week}`, title: `chats of "${c.name}" cost more`, body: `${rs(old.cost_per_conversation)} per chat before, ${rs(c.cost_per_conversation)} in the last 3 days.`, notify: true });
    }
    if (old && old.conversations >= 10 && c.conversations < old.conversations * 0.5 && c.spend >= old.spend * 0.7) {
      await alert({ ...base, kind: 'performance', dedup: `perf:${c.id}:${week}`, title: `"${c.name}" brings fewer chats`, body: `${c.conversations} chats in the last 3 days, ${old.conversations} in the 3 days before, with about the same money.`, notify: true });
    }
  }
  for (const f of (await findFindings({ from: addDays(today, -7), to: addDays(today, -1), settings: s })).filter((x) => x.code === 'DELIVERY_ISSUES')) {
    await alert({ kind: 'delivery', dedup: `delivery:${f.id}:${week}`, severity: f.severity, campaignId: f.campaign_id, title: `the ad "${f.name}" is not running normally`, body: f.evidence });
  }
  return raised;
}

export const listAlerts = (limit = 100) => many(
  `select a.*, c.name as campaign_name, m.name as account_name from meta_alerts a left join meta_campaigns c on c.id = a.campaign_id left join meta_ad_accounts m on m.id = a.account_id
    order by a.created_at desc, a.id desc limit $1`, [limit]);
