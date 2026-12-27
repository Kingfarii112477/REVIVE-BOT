/**
 * Every number of the ads module is computed here.
 *
 * Ad results:  as Meta reports them, per ad and day, converted to rupees with the owner's exchange rate.
 *              An account whose currency has no rate is left out of the totals and named in "missing_rates".
 * Orders:      realized revenue = products of delivered, not refunded orders on the day of delivery, minus discounts.
 *              Delivery charges are not revenue; they are shown separately.
 * Profit:      only from orders whose purchase prices are all known; the rest is counted in "cost_missing".
 * Attribution: the last ad (or the first, on request) the customer tapped within the window before the order was started.
 * null always means "not known", never zero.
 */
import { many, one } from '../../db/pool.js';
import { REVENUE_STATUSES } from '../analytics.js';
import { addDays, dayIn, daysBetween, getAdsSettings, rateTable, TZ } from './settings.js';

const sum = (rows, key) => rows.reduce((s, r) => s + Number(r[key] || 0), 0);
const ratio = (a, b) => (a === null || a === undefined || !b ? null : a / b);
const day = (col) => `(${col} at time zone '${TZ}')::date`;

/** Orders with the ad they belong to. $1: first or last touch, $2: window in days. */
const ORDERS = `orders_x as (
  select o.id, o.order_number, o.customer_id, o.account_id, o.status, o.created_at, c.created_at as customer_since,
         o.subtotal - o.bundle_discount as revenue, i.cost, i.known as cost_known,
         case when o.payment_status = 'paid' then o.advance_amount else 0 end as delivery_paid,
         o.status = 'delivered' and o.payment_status <> 'refunded' as realized,
         o.status in ${REVENUE_STATUSES} and o.payment_status <> 'refunded' as confirmed,
         ${day('o.confirmed_at')} as confirmed_day, ${day('coalesce(o.delivered_at, o.updated_at)')} as delivered_day,
         t.ad_id, a.campaign_id, a.ad_set_id, a.account_id as ad_account_id,
         case when a.id is not null then 'AD' when t.ad_id is not null then 'UNATTRIBUTED'
              when c.created_at < (select tracking_started_at from meta_settings) then 'UNKNOWN' else 'ORGANIC' end as origin
    from orders o
    join customers c on c.id = o.customer_id
    left join lateral (
      select ad_id from ad_touches t where t.customer_id = o.customer_id and t.ad_id is not null
         and t.touched_at <= o.created_at and t.touched_at > o.created_at - make_interval(days => $2::int)
       order by case when $1::text = 'first' then t.touched_at end asc, t.touched_at desc limit 1) t on true
    left join meta_ads a on a.id = t.ad_id
    left join lateral (
      select sum(unit_cost * quantity) as cost, count(*) > 0 and count(*) = count(unit_cost) as known from order_items where order_id = o.id) i on true)`;

/** Delivered orders of the period. $3, $4: first and last day. */
const REALIZED = `count(*) filter (where realized and delivered_day between $3 and $4) as delivered_orders,
              coalesce(sum(revenue) filter (where realized and delivered_day between $3 and $4), 0) as revenue,
              count(*) filter (where realized and cost_known and delivered_day between $3 and $4) as known_orders,
              coalesce(sum(revenue) filter (where realized and cost_known and delivered_day between $3 and $4), 0) as known_revenue,
              coalesce(sum(cost) filter (where realized and cost_known and delivered_day between $3 and $4), 0) as known_cost`;

/** People who wrote after tapping an ad, by the day of their first tap in the period; a person counts once per ad. */
const LEADS = `touch_x as (
  select t.customer_id, t.ad_id, t.account_id, min(t.touched_at) as at,
         exists (select 1 from orders o where o.customer_id = t.customer_id and o.created_at >= min(t.touched_at)
                    and (o.status not in ('new_inquiry', 'cancelled') or o.terms_sent_at is not null))
           or exists (select 1 from wholesale_leads w where w.customer_id = t.customer_id and w.created_at >= min(t.touched_at)) as qualified
    from ad_touches t where t.ad_id is not null and ${day('t.touched_at')} between $1 and $2 group by 1, 2, 3)`;

/** The figures every level shares, from added-up parts. */
export function derive(m) {
  const profit = m.known_orders || !m.delivered_orders ? m.known_revenue - m.known_cost : null;
  return {
    ...m,
    ctr: ratio(m.clicks * 100, m.impressions),
    link_ctr: ratio(m.link_clicks * 100, m.impressions),
    cpc: ratio(m.spend, m.clicks),
    cpm: ratio(m.spend === null ? null : m.spend * 1000, m.impressions),
    cost_per_conversation: ratio(m.spend, m.conversations),
    cost_per_lead: ratio(m.spend, m.qualified_leads),
    cost_per_order: ratio(m.spend, m.confirmed_orders),
    roas: ratio(m.revenue, m.spend),
    gross_profit: profit,
    net_profit: profit === null || m.spend === null ? null : profit - m.spend,
    cost_missing: m.delivered_orders - m.known_orders,
  };
}

const AD_SUMS = ['impressions', 'clicks', 'link_clicks', 'landing_page_views', 'conversations', 'meta_leads', 'purchases', 'purchase_value'];
const ORDER_SUMS = ['chats', 'qualified_leads', 'confirmed_orders', 'confirmed_value', 'delivered_orders', 'revenue', 'known_orders', 'known_revenue', 'known_cost'];

/** Add up ad rows into one record. Spend is null when none of its parts could be converted to rupees. */
export function total(rows) {
  const priced = rows.filter((r) => r.spend !== null);
  const out = { spend: rows.length && !priced.length ? null : sum(priced, 'spend') };
  for (const k of [...AD_SUMS, ...ORDER_SUMS]) out[k] = sum(rows, k);
  // With money missing (no exchange rate), everything calculated from spend would look better than it is.
  out.spend_incomplete = priced.length > 0 && rows.some((r) => r.spend === null && r.spend_own > 0);
  const t = derive(out);
  return out.spend_incomplete ? { ...t, cpc: null, cpm: null, cost_per_conversation: null, cost_per_lead: null, cost_per_order: null, roas: null, net_profit: null } : t;
}

/** One row per ad with everything measured in the period (days in from/to are inclusive). */
export async function adRows({ from, to, model = 'last', accountId = null, settings = null }) {
  const s = settings || (await getAdsSettings());
  const [ads, orders, leads] = await Promise.all([
    many(
      `select a.id, a.account_id, a.campaign_id, a.ad_set_id, a.name, a.status, a.effective_status, a.created_time, a.object_type, a.page_id, a.instagram_user_id,
              a.headline, a.body, a.call_to_action, a.link_url, a.video_id, coalesce(a.image_url, a.thumbnail_url) as image_url, a.preview_url, a.issues,
              a.reach_7d, a.frequency_7d, s.name as ad_set_name, c.name as campaign_name, c.objective, m.name as account_name, m.currency,
              d.spend_own, d.spend_own * ($3::jsonb ->> m.currency)::numeric as spend, d.first_day, d.last_day,
              ${AD_SUMS.map((k) => `coalesce(d.${k}, 0) as ${k}`).join(', ')}
         from meta_ads a join meta_ad_sets s on s.id = a.ad_set_id join meta_campaigns c on c.id = a.campaign_id join meta_ad_accounts m on m.id = a.account_id
         left join (select ad_id, sum(spend) as spend_own, to_char(min(day), 'YYYY-MM-DD') as first_day, to_char(max(day), 'YYYY-MM-DD') as last_day,
                           sum(impressions)::bigint as impressions, sum(clicks)::bigint as clicks, sum(link_clicks)::bigint as link_clicks,
                           sum(landing_page_views)::bigint as landing_page_views, sum(conversations)::bigint as conversations, sum(leads)::bigint as meta_leads,
                           sum(purchases)::bigint as purchases, sum(purchase_value) as purchase_value
                      from meta_daily_insights where day between $1 and $2 group by ad_id) d on d.ad_id = a.id
        where $4::text is null or a.account_id = $4`,
      [from, to, JSON.stringify(rateTable(s)), accountId],
    ),
    many(
      `with ${ORDERS} select ad_id, count(*) filter (where confirmed and confirmed_day between $3 and $4) as confirmed_orders,
              coalesce(sum(revenue) filter (where confirmed and confirmed_day between $3 and $4), 0) as confirmed_value, ${REALIZED}
         from orders_x where origin = 'AD' group by ad_id`,
      [model, s.touch_window_days, from, to],
    ),
    many(`with ${LEADS} select ad_id, count(distinct customer_id) as chats, count(distinct customer_id) filter (where qualified) as qualified_leads from touch_x group by ad_id`, [from, to]),
  ]);
  const byAd = (rows) => new Map(rows.map((r) => [r.ad_id, r]));
  const [o, l] = [byAd(orders), byAd(leads)];
  return ads.map((a) => {
    const row = { ...a, spend: a.spend_own === null ? 0 : a.spend };
    for (const k of ORDER_SUMS) row[k] = Number(o.get(a.id)?.[k] ?? l.get(a.id)?.[k] ?? 0);
    return derive(row);
  });
}


/** Group ad rows by campaign or ad set. */
export function groupRows(rows, key) {
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r[key])) groups.set(r[key], []);
    groups.get(r[key]).push(r);
  }
  return groups;
}

/** All orders of the business in the period, by where they came from. */
async function businessOrders({ from, to, model, settings }) {
  return many(
    `with ${ORDERS} select origin, count(*) filter (where confirmed and confirmed_day between $3 and $4) as confirmed_orders,
            coalesce(sum(revenue) filter (where confirmed and confirmed_day between $3 and $4), 0) as confirmed_value, ${REALIZED},
            coalesce(sum(delivery_paid) filter (where confirmed and confirmed_day between $3 and $4), 0) as delivery_collected
       from orders_x group by origin`,
    [model, settings.touch_window_days, from, to],
  );
}

/** Totals of a period: ads, attributed sales, and the profit of the whole business. */
export async function summary({ from, to, model = 'last', accountId = null, settings = null }) {
  const s = settings || (await getAdsSettings());
  const [ads, origins, expenses, wholesale, accounts] = await Promise.all([
    adRows({ from, to, model, accountId, settings: s }),
    businessOrders({ from, to, model, settings: s }),
    one('select coalesce(sum(amount), 0) as total from business_expenses where day between $1 and $2', [from, to]),
    one(
      `select coalesce(sum(token_amount) filter (where token_status = 'received' and ${day('token_updated_at')} between $1 and $2), 0)
            + coalesce(sum(balance_amount) filter (where balance_status = 'received' and ${day('balance_updated_at')} between $1 and $2), 0) as received from wholesale_leads`, [from, to]),
    many(`select id, currency, to_char(history_from, 'YYYY-MM-DD') as history_from from meta_ad_accounts where $1::text is null or id = $1`, [accountId]),
  ]);
  const t = total(ads);
  const all = {};
  for (const k of ['confirmed_orders', 'confirmed_value', 'delivered_orders', 'revenue', 'known_orders', 'known_revenue', 'known_cost', 'delivery_collected']) all[k] = sum(origins, k);
  const gross = all.known_orders || !all.delivered_orders ? all.known_revenue - all.known_cost : null;
  const rates = rateTable(s);
  // Meta data exists only from the day each account's history starts; attribution only from the day it was switched on.
  const covered = accounts.length > 0 && accounts.every((a) => a.history_from && a.history_from <= from);
  const partly = accounts.some((a) => a.history_from && a.history_from <= to);
  const trackingDay = dayIn(TZ, new Date(s.tracking_started_at));
  // Spend that was not fetched is unknown, so there is no profit after ads for such a period.
  const net = gross === null || !covered || t.spend === null || t.spend_incomplete ? null : gross - t.spend;
  return {
    from, to, model,
    ads: partly ? t : null,
    business: {
      ...all,
      gross_profit: gross,
      net_after_ads: net,
      other_expenses: Number(expenses.total),
      true_net: net === null ? null : net - Number(expenses.total),
      margin: net === null ? null : ratio((net - Number(expenses.total)) * 100, all.known_revenue),
      cost_missing: all.delivered_orders - all.known_orders,
      wholesale_received: Number(wholesale.received),
    },
    origins: Object.fromEntries(origins.map((o) => [o.origin, { confirmed_orders: Number(o.confirmed_orders), delivered_orders: Number(o.delivered_orders), revenue: Number(o.revenue) }])),
    coverage: {
      meta: covered ? 'full' : partly ? 'partial' : 'none',
      tracking: trackingDay <= from ? 'full' : trackingDay <= to ? 'partial' : 'none',
      tracking_since: trackingDay,
      missing_rates: [...new Set(accounts.map((a) => a.currency).filter((c) => !rates[c]))],
    },
  };
}

const APP_FIELDS = ['chats', 'qualified_leads', 'cost_per_lead', 'confirmed_orders', 'cost_per_order', 'delivered_orders', 'revenue', 'roas', 'gross_profit', 'net_profit'];
/** A total of an earlier period, used only for comparing: whatever was not measured for all of it becomes unknown. */
export function comparable(t, coverage) {
  if (!t || coverage.meta !== 'full') return null;
  return coverage.tracking === 'full' ? t : { ...t, ...Object.fromEntries(APP_FIELDS.map((k) => [k, null])) };
}

/** One row per day for the charts. */
export async function daily({ from, to, model = 'last', accountId = null, campaignId = null, adSetId = null, adId = null, settings = null }) {
  const s = settings || (await getAdsSettings());
  const scope = [accountId, campaignId, adSetId, adId];
  const [ads, orders, taps] = await Promise.all([
    many(
      `select to_char(d.day, 'YYYY-MM-DD') as day, sum(d.spend * ($3::jsonb ->> m.currency)::numeric) as spend, ${['impressions', 'clicks', 'link_clicks', 'conversations'].map((k) => `sum(d.${k})::bigint as ${k}`).join(', ')}
         from meta_daily_insights d join meta_ad_accounts m on m.id = d.account_id
        where d.day between $1 and $2 and ($4::text is null or d.account_id = $4) and ($5::text is null or d.campaign_id = $5) and ($6::text is null or d.ad_set_id = $6) and ($7::text is null or d.ad_id = $7)
        group by 1`,
      [from, to, JSON.stringify(rateTable(s)), ...scope],
    ),
    many(
      `with ${ORDERS} select to_char(x.day, 'YYYY-MM-DD') as day,
              count(*) filter (where confirmed and confirmed_day = x.day and mine) as confirmed_orders,
              count(*) filter (where realized and delivered_day = x.day and mine) as delivered_orders,
              coalesce(sum(revenue) filter (where realized and delivered_day = x.day and mine), 0) as revenue,
              coalesce(sum(revenue) filter (where realized and delivered_day = x.day), 0) as revenue_all,
              coalesce(sum(revenue - cost) filter (where realized and cost_known and delivered_day = x.day), 0) as gross_all
         from (select *, origin = 'AD' and ($5::text is null or ad_account_id = $5) and ($6::text is null or campaign_id = $6) and ($7::text is null or ad_set_id = $7) and ($8::text is null or ad_id = $8) as mine from orders_x) o
         join generate_series($3::date, $4::date, '1 day') as g(d) on (o.confirmed_day = g.d or o.delivered_day = g.d)
         cross join lateral (select g.d::date as day) x group by x.day`,
      [model, s.touch_window_days, from, to, ...scope],
    ),
    many(
      `with ${LEADS} select to_char(${day('t.at')}, 'YYYY-MM-DD') as day, count(distinct t.customer_id) as chats, count(distinct t.customer_id) filter (where t.qualified) as qualified_leads
         from touch_x t left join meta_ads a on a.id = t.ad_id
        where ($3::text is null or a.account_id = $3) and ($4::text is null or a.campaign_id = $4) and ($5::text is null or a.ad_set_id = $5) and ($6::text is null or a.id = $6) group by 1`,
      [from, to, ...scope],
    ),
  ]);
  const history = await one('select to_char(min(history_from), \'YYYY-MM-DD\') as d from meta_ad_accounts where $1::text is null or id = $1', [accountId]);
  const index = (rows) => new Map(rows.map((r) => [r.day, r]));
  const [a, o, l] = [index(ads), index(orders), index(taps)];
  return Array.from({ length: daysBetween(from, to) }, (_, i) => {
    const d = addDays(from, i);
    const known = Boolean(history?.d && d >= history.d); // before that day nothing was fetched: unknown, not zero
    const x = a.get(d);
    const y = o.get(d);
    return {
      day: d,
      spend: known ? (x ? x.spend : 0) : null,
      impressions: known ? x?.impressions || 0 : null,
      clicks: known ? x?.clicks || 0 : null,
      conversations: known ? x?.conversations || 0 : null,
      chats: l.get(d)?.chats || 0,
      qualified_leads: l.get(d)?.qualified_leads || 0,
      confirmed_orders: y?.confirmed_orders || 0,
      delivered_orders: y?.delivered_orders || 0,
      revenue: Number(y?.revenue || 0),
      revenue_all: Number(y?.revenue_all || 0),
      gross_all: Number(y?.gross_all || 0),
    };
  });
}

/** The last twelve calendar months. A month is unknown (null) only when none of its days were fetched. */
export async function monthly({ to, ...rest }) {
  const first = new Date(`${to.slice(0, 7)}-01T00:00:00Z`);
  first.setUTCMonth(first.getUTCMonth() - 11);
  const months = new Map();
  for (const d of await daily({ ...rest, from: first.toISOString().slice(0, 10), to })) {
    const m = months.get(d.day.slice(0, 7)) || { month: d.day.slice(0, 7), spend: null, revenue: 0, revenue_all: 0, days_known: 0 };
    if (d.spend !== null) { m.spend = (m.spend || 0) + d.spend; m.days_known += 1; }
    m.revenue += d.revenue;
    m.revenue_all += d.revenue_all;
    months.set(m.month, m);
  }
  return [...months.values()];
}

/* ---------------------------------------------------------------- WhatsApp numbers */

/**
 * The WhatsApp number of each ad and how we know it:
 *   meta      the ad set names the number at Meta
 *   messages  customers who tapped this ad arrived on this number
 *   link      the ad's own link contains the number
 *   owner     entered by hand in the dashboard
 * Otherwise unknown: a number that only stands in the ad's text proves nothing.
 */
export async function destinations(accountId = null) {
  const rows = await many(
    `select a.id, s.whatsapp_number as meta, a.whatsapp_number as link, d.whatsapp_number as owner, s.destination_type,
            (select array_agg(distinct t.account_id) from ad_touches t where t.ad_id = a.id) as seen
       from meta_ads a join meta_ad_sets s on s.id = a.ad_set_id left join meta_ad_destinations d on d.ad_id = a.id where $1::text is null or a.account_id = $1`, [accountId]);
  const numbers = await many('select id, name, display_phone from whatsapp_accounts');
  const clean = (n) => String(n || '').replace(/\D/g, '');
  const byId = new Map(numbers.map((n) => [n.id, n]));
  const byPhone = new Map(numbers.filter((n) => clean(n.display_phone)).map((n) => [clean(n.display_phone), n]));
  const known = (phone, source) => ({ phone, source, account_id: byPhone.get(phone)?.id || null, name: byPhone.get(phone)?.name || null });
  return new Map(rows.map((r) => {
    let d = { phone: null, source: 'unknown', account_id: null, name: null };
    if (r.meta) d = known(r.meta, 'meta');
    else if (r.seen?.length) {
      const list = r.seen.map((id) => byId.get(id)).filter(Boolean);
      d = { phone: list.map((n) => clean(n.display_phone)).filter(Boolean).join(', ') || null, source: 'messages', account_id: list.length === 1 ? list[0].id : null, name: list.map((n) => n.name).join(', ') };
    } else if (r.link) d = known(r.link, 'link');
    else if (r.owner) d = known(r.owner, 'owner');
    return [r.id, { ...d, type: r.destination_type }];
  }));
}

/** Chats, customers and sales of each WhatsApp number, split by where they came from. */
export async function byNumber({ from, to, model = 'last' }) {
  const s = await getAdsSettings();
  const [numbers, chats, orders] = await Promise.all([
    many('select id, name, display_phone, status from whatsapp_accounts where phone_number_id is not null or exists (select 1 from ad_touches t where t.account_id = whatsapp_accounts.id) order by id'),
    many(
      `with ${LEADS}, talk as (select distinct m.customer_id from messages m where m.direction = 'inbound' and ${day('m.created_at')} between $1 and $2)
       select c.account_id, count(*) as customers, count(*) filter (where x.customer_id is not null) as from_ads, count(*) filter (where x.qualified) as qualified_leads,
              count(*) filter (where x.customer_id is null and c.created_at >= (select tracking_started_at from meta_settings)) as organic,
              count(*) filter (where x.customer_id is null and c.created_at < (select tracking_started_at from meta_settings)) as unknown
         from talk join customers c on c.id = talk.customer_id
         left join (select customer_id, bool_or(qualified) as qualified from touch_x group by 1) x on x.customer_id = c.id group by 1`, [from, to]),
    many(
      `with ${ORDERS} select account_id, count(*) filter (where confirmed and confirmed_day between $3 and $4) as confirmed_orders,
              count(*) filter (where confirmed and confirmed_day between $3 and $4 and origin = 'AD') as ad_orders, ${REALIZED},
              coalesce(sum(revenue) filter (where realized and origin = 'AD' and delivered_day between $3 and $4), 0) as ad_revenue
         from orders_x group by 1`, [model, s.touch_window_days, from, to]),
  ]);
  const pick = (rows, id) => rows.find((r) => r.account_id === id) || {};
  return numbers.map((n) => {
    const [c, o] = [pick(chats, n.id), pick(orders, n.id)];
    const out = { id: n.id, name: n.name, phone: n.display_phone, status: n.status };
    for (const k of ['customers', 'from_ads', 'qualified_leads', 'organic', 'unknown']) out[k] = Number(c[k] || 0);
    for (const k of ['confirmed_orders', 'ad_orders', 'delivered_orders', 'revenue', 'ad_revenue']) out[k] = Number(o[k] || 0);
    return out;
  });
}

/** The customers behind the numbers: who tapped which ad and what came of it. */
export function leadList({ from, to, adId = null, limit = 200 }) {
  return many(
    `select t.customer_id, t.ad_id, t.source_type, t.headline, t.touched_at, t.account_id, w.name as number_name, coalesce(c.name, c.profile_name) as customer_name, c.phone,
            a.name as ad_name, k.name as campaign_name, a.id is null and t.ad_id is not null as unattributed,
            c.created_at < t.touched_at - interval '1 day' as returning,
            (select f.ad_id from ad_touches f where f.customer_id = t.customer_id and f.ad_id is not null order by f.touched_at limit 1) as first_ad_id,
            (select json_build_object('number', o.order_number, 'id', o.id, 'status', o.status, 'value', o.subtotal - o.bundle_discount) from orders o
              where o.customer_id = t.customer_id and o.created_at >= t.touched_at order by o.id desc limit 1) as last_order,
            exists (select 1 from wholesale_leads l where l.customer_id = t.customer_id and l.created_at >= t.touched_at) as wholesale
       from ad_touches t join customers c on c.id = t.customer_id join whatsapp_accounts w on w.id = t.account_id
       left join meta_ads a on a.id = t.ad_id left join meta_campaigns k on k.id = a.campaign_id
      where ${day('t.touched_at')} between $1 and $2 and ($3::text is null or t.ad_id = $3) order by t.touched_at desc limit $4`,
    [from, to, adId, limit]);
}
