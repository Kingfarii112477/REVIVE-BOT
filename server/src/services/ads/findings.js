/**
 * What stands out in the ads, found with fixed rules on real numbers. The AI may explain a finding,
 * but it cannot invent one. Nothing is concluded from too little data.
 */
import { many } from '../../db/pool.js';
import { addDays, daysBetween, getAdsSettings } from './settings.js';
import { adRows, groupRows, total } from './metrics.js';

const round = (n, d = 0) => Number(Number(n).toFixed(d));
const rs = (n) => `PKR ${round(n).toLocaleString('en-US')}`;
const pct = (n) => `${round(n, 2)}%`;
const median = (list) => {
  const a = list.filter((n) => n !== null && Number.isFinite(n)).sort((x, y) => x - y);
  if (!a.length) return null;
  return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
};

/** Plain advice for each finding. Used as it is when the AI is not available. */
export const ADVICE = {
  HIGH_CPM: ['Showing this ad costs clearly more than your other ads', 'The audience may be small or many advertisers want the same people right now', 'Test a wider audience or other placements in a copy of the ad set', 'Cost per 1,000 views falls towards your usual level'],
  LOW_CTR: ['People see the ad but rarely tap it', 'The first picture, the first seconds of the video or the headline may not catch the eye', 'Test a new first picture and headline with the same audience', 'Click rate rises to at least your usual level'],
  HIGH_CPC: ['Each click costs clearly more than in your other ads', 'Few people tap, or showing the ad is expensive', 'Improve the picture and first line first, then the audience', 'Cost per click falls towards your usual level'],
  HIGH_COST_PER_CONVERSATION: ['Each WhatsApp chat costs clearly more than in your other ads', 'The offer may not be clear, or the ad reaches people who are only looking', 'Say price, sizes or minimum quantity in the ad, and test it against the present one', 'Cost per chat falls towards your usual level'],
  POOR_LEAD_QUALITY: ['Many people write, few become serious buyers', 'The ad may promise something different from what the chat offers, or attract the wrong buyers', 'Name price range and retail or wholesale in the ad; read a few of these chats', 'A larger share of chats reaches order details or a wholesale enquiry'],
  LOW_ORDER_CONVERSION: ['Serious buyers write, but few orders are confirmed', 'Advance payment, sizes in stock, price or slow answers may stop them', 'Read the chats that stopped and see at which step', 'More qualified leads become confirmed orders'],
  HIGH_FREQUENCY: ['The same people see this ad again and again', 'The audience is small for the budget', 'Widen the audience or add a new picture or video', 'Frequency falls below 3 per week'],
  CREATIVE_FATIGUE: ['The ad worked before and is getting weaker', 'People have seen it often enough', 'Prepare a new picture or video with the same offer', 'Click rate returns to its earlier level'],
  BUDGET_INEFFICIENCY: ['This campaign takes a larger share of money than of results', 'Another campaign brings the same result for less', 'Compare both and decide whether to move budget by hand in Ads Manager', 'Cost per chat of all ads together falls'],
  DELIVERY_ISSUES: ['Meta is not showing this ad normally', 'Review, billing or a setting of the ad may stop it', 'Open the ad in Ads Manager and read Meta\'s message', 'The ad gets views again'],
};

export async function findFindings({ from, to, accountId = null, settings = null }) {
  const s = settings || (await getAdsSettings());
  const span = daysBetween(from, to);
  const [rows, before] = await Promise.all([
    adRows({ from, to, accountId, settings: s }),
    adRows({ from: addDays(from, -span), to: addDays(from, -1), accountId, settings: s }),
  ]);
  const out = [];
  const add = (code, row, level, evidence, { confidence = 'medium', severity = 'warning', values = {} } = {}) => out.push({
    code, level, id: row.id, name: row.name, campaign_id: row.campaign_id || row.id, campaign_name: row.campaign_name || row.name, evidence, confidence, severity, values,
  });
  const enough = (r) => (r.impressions >= 10000 ? 'high' : 'medium');
  const worse = 1 + s.cost_increase_percent / 100;
  const running = rows.filter((r) => r.impressions >= 1000);
  // "Usual" is the middle of the business's own ads with the same goal: Meta gives no fixed good or bad value.
  for (const group of groupRows(running, 'objective').values()) {
    if (group.length < 3) continue;
    const usual = Object.fromEntries(['cpm', 'link_ctr', 'cpc', 'cost_per_conversation'].map((k) => [k, median(group.map((r) => r[k]))]));
    for (const r of group) {
      const o = { confidence: enough(r) };
      if (usual.cpm && r.cpm > usual.cpm * worse) add('HIGH_CPM', r, 'ad', `Cost per 1,000 views ${rs(r.cpm)}; the middle of your ads is ${rs(usual.cpm)} (${r.impressions.toLocaleString('en-US')} views).`, o);
      if (usual.link_ctr && r.link_ctr < usual.link_ctr / worse) add('LOW_CTR', r, 'ad', `Click rate ${pct(r.link_ctr)}; the middle of your ads is ${pct(usual.link_ctr)} (${r.impressions.toLocaleString('en-US')} views).`, o);
      if (usual.cpc && r.clicks >= 20 && r.cpc > usual.cpc * worse) add('HIGH_CPC', r, 'ad', `Cost per click ${rs(r.cpc)}; the middle of your ads is ${rs(usual.cpc)} (${r.clicks} clicks).`, o);
      if (usual.cost_per_conversation && r.conversations >= 5 && r.cost_per_conversation > usual.cost_per_conversation * worse) {
        add('HIGH_COST_PER_CONVERSATION', r, 'ad', `Cost per chat ${rs(r.cost_per_conversation)}; the middle of your ads is ${rs(usual.cost_per_conversation)} (${r.conversations} chats).`, o);
      }
    }
  }
  const earlier = new Map(before.map((r) => [r.id, r]));
  for (const r of rows) {
    if (r.effective_status === 'ACTIVE' && r.frequency_7d >= 3) {
      add('HIGH_FREQUENCY', r, 'ad', `Each person saw it ${round(r.frequency_7d, 1)} times in the last 7 days (${Number(r.reach_7d).toLocaleString('en-US')} people).`, { confidence: 'high' });
    }
    const b = earlier.get(r.id);
    if (b && b.impressions >= 1000 && r.impressions >= 1000 && b.link_ctr && r.link_ctr < b.link_ctr * 0.7 && r.cpm !== null && Number(r.frequency_7d || 0) >= 2) {
      add('CREATIVE_FATIGUE', r, 'ad', `Click rate fell from ${pct(b.link_ctr)} to ${pct(r.link_ctr)} against the ${span} days before; people saw it ${round(r.frequency_7d, 1)} times in 7 days.`, { confidence: enough(r) });
    }
    if (['DISAPPROVED', 'WITH_ISSUES', 'PENDING_BILLING_INFO'].includes(r.effective_status)) {
      const why = r.issues?.map((i) => i.summary || i.message).filter(Boolean).join('; ');
      add('DELIVERY_ISSUES', r, 'ad', `Meta status: ${r.effective_status.replace(/_/g, ' ').toLowerCase()}${why ? ` (${why})` : ''}.`, { confidence: 'high', severity: 'critical' });
    }
  }
  const campaigns = [...groupRows(rows, 'campaign_id')].map(([id, list]) => ({ id, name: list[0].campaign_name, active: list.some((r) => r.effective_status === 'ACTIVE'), ...total(list) }));
  for (const c of campaigns) {
    if (c.chats >= 20 && c.qualified_leads / c.chats < 0.1) add('POOR_LEAD_QUALITY', c, 'campaign', `${c.chats} people wrote after tapping its ads; ${c.qualified_leads} went on to order details or a wholesale enquiry.`, { confidence: c.chats >= 60 ? 'high' : 'medium' });
    if (c.qualified_leads >= 10 && c.confirmed_orders / c.qualified_leads < 0.2) add('LOW_ORDER_CONVERSION', c, 'campaign', `${c.qualified_leads} qualified leads, ${c.confirmed_orders} confirmed orders.`, { confidence: c.qualified_leads >= 30 ? 'high' : 'medium' });
  }
  const chatting = campaigns.filter((c) => c.spend > 0 && c.conversations >= 5);
  const both = total(chatting);
  for (const c of chatting.length > 1 ? chatting : []) {
    const [money, results] = [c.spend / both.spend, c.conversations / both.conversations];
    if (money - results > 0.15) add('BUDGET_INEFFICIENCY', c, 'campaign', `It took ${round(money * 100)}% of the money and brought ${round(results * 100)}% of the chats (${rs(c.cost_per_conversation)} per chat; all together ${rs(both.cost_per_conversation)}).`, { confidence: c.conversations >= 30 ? 'high' : 'medium' });
  }
  // An ad that is switched on and had views the days before, but none yesterday.
  for (const q of await many(
    `select a.id, a.name, a.campaign_id, c.name as campaign_name, m.name as account_name from meta_ads a join meta_campaigns c on c.id = a.campaign_id join meta_ad_accounts m on m.id = a.account_id
      where a.effective_status = 'ACTIVE' and ($1::text is null or a.account_id = $1) and m.last_synced_at > now() - interval '6 hours'
        and exists (select 1 from meta_daily_insights d where d.ad_id = a.id and d.day between (now() at time zone m.timezone)::date - 4 and (now() at time zone m.timezone)::date - 2 and d.impressions > 100)
        and not exists (select 1 from meta_daily_insights d where d.ad_id = a.id and d.day >= (now() at time zone m.timezone)::date - 1 and d.impressions > 0)`, [accountId])) {
    add('DELIVERY_ISSUES', q, 'ad', 'It is switched on but had no views since yesterday, after having views in the days before.', { confidence: 'high' });
  }
  const weight = { critical: 0, warning: 1 };
  return out.sort((a, b) => weight[a.severity] - weight[b.severity]).map((f) => {
    const [issue, possible_cause, improvement, success_measurement] = ADVICE[f.code];
    return { ...f, issue, possible_cause, improvement, success_measurement };
  });
}

/** Ads with proven results: ranked by orders, then by chats per rupee. Too little data gives no rank. */
export function rankAds(rows) {
  const fit = rows.filter((r) => r.impressions >= 1000 && r.spend > 0);
  const score = (r) => [r.confirmed_orders, r.conversations >= 5 ? r.conversations / r.spend : 0, r.link_ctr || 0];
  return fit.sort((a, b) => {
    const [x, y] = [score(a), score(b)];
    return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
  }).map((r, i) => ({ ...r, rank: i + 1, proven: r.confirmed_orders > 0 || r.conversations >= 5 }));
}
