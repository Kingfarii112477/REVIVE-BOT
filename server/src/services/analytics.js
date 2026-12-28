import { many, one } from '../db/pool.js';
import { accountSql } from './accounts.js';

// Orders that count as sales: confirmed by the customer and not cancelled/returned.
export const REVENUE_STATUSES = `('confirmed','preparing_dispatch','dispatched','in_transit','delivered')`;
const OPEN_STATUSES = `('new_inquiry','product_selected','details_pending','payment_pending','payment_verification','payment_verified','summary_sent','awaiting_approval')`;

/** accounts: a list of WhatsApp account ids, or null for the whole business. */
/** `days` is the period chosen on the dashboard; it only changes the *_period figures. */
export async function getOverview({ accounts = null, days = 30 } = {}) {
  const d = Math.min(Math.max(Math.trunc(Number(days)) || 30, 1), 365);
  const own = accountSql(accounts, 'account_id');
  const viaCustomer = `customer_id in (select id from customers where ${own})`;
  const [conv, cust, orders, leads, handovers, recent] = await Promise.all([
    one(`select count(*) as total,
                count(*) filter (where mode = 'ai') as ai_mode,
                count(*) filter (where mode = 'human') as human_mode,
                count(*) filter (where ai_message_count > 0) as ai_handled,
                count(*) filter (where admin_message_count > 0) as human_handled,
                count(*) filter (where needs_attention) as needs_attention,
                count(*) filter (where last_inbound_at > now() - interval '24 hours') as active_24h
           from conversations where ${own}`),
    one(`select count(*) as total,
                count(*) filter (where created_at > now() - interval '7 days') as new_7d,
                count(*) filter (where created_at > now() - interval '24 hours') as new_24h,
                count(*) filter (where created_at > now() - make_interval(days => ${d})) as new_period,
                count(*) filter (where customer_type = 'wholesale') as wholesale
           from customers where ${own}`),
    one(`select count(*) filter (where status in ${OPEN_STATUSES}) as pending,
                count(*) filter (where status = 'payment_pending') as payment_pending,
                count(*) filter (where status = 'payment_verification') as payment_verification,
                count(*) filter (where status in ('payment_verified','summary_sent','awaiting_approval')) as awaiting_approval,
                count(*) filter (where status = 'confirmed') as confirmed,
                count(*) filter (where status = 'preparing_dispatch') as processing,
                count(*) filter (where status in ('dispatched','in_transit')) as dispatched,
                count(*) filter (where status = 'delivered') as delivered,
                count(*) filter (where status = 'cancelled') as cancelled,
                coalesce(sum(subtotal - bundle_discount) filter (where status in ${REVENUE_STATUSES}), 0) as revenue,
                coalesce(sum(subtotal - bundle_discount) filter (where status in ${REVENUE_STATUSES} and confirmed_at > now() - interval '30 days'), 0) as revenue_30d,
                coalesce(sum(subtotal - bundle_discount) filter (where status in ${REVENUE_STATUSES} and confirmed_at > now() - make_interval(days => ${d})), 0) as revenue_period,
                coalesce(sum(advance_amount) filter (where payment_status = 'paid'), 0) as revenue_paid
           from orders where ${own}`),
    one(`select count(*) as total, count(*) filter (where status = 'new') as new from wholesale_leads where ${accounts ? viaCustomer : 'true'}`),
    one(`select count(*) as active from human_handover where status = 'active' and ${accounts ? viaCustomer : 'true'}`),
    many(`select o.id, o.account_id, o.order_number, o.customer_name, o.city, o.total, o.status, o.created_at from orders o where ${own}
           order by o.created_at desc limit 6`),
  ]);
  const lowStock = await many(
    `select id, sku, name, quantity from products where active and stock_status <> 'in_stock' order by quantity asc, updated_at desc limit 8`,
  );
  return { days: d, conversations: conv, customers: cust, orders, wholesale: leads, handovers, recentOrders: recent, lowStock };
}

/** Filters for tables that reach the account through a customer or conversation. */
function scopes(accounts) {
  return {
    own: accountSql(accounts, 'account_id'),
    msg: accounts ? `conversation_id in (select id from conversations where ${accountSql(accounts, 'account_id')})` : 'true',
    cust: accounts ? `customer_id in (select id from customers where ${accountSql(accounts, 'account_id')})` : 'true',
    ord: accounts ? `order_id in (select id from orders where ${accountSql(accounts, 'account_id')})` : 'true',
  };
}

export async function getAnalytics(days = 30, { accounts = null } = {}) {
  const { own, msg } = scopes(accounts);
  const d = Math.min(Math.max(Number(days) || 30, 7), 365);
  const [daily, statusBreakdown, topProducts, cities, messageStats, conversion] = await Promise.all([
    many(
      `with days as (select generate_series((now() at time zone 'Asia/Karachi')::date - ($1::int - 1), (now() at time zone 'Asia/Karachi')::date, '1 day')::date as day)
       select to_char(days.day, 'YYYY-MM-DD') as day,
              coalesce(o.orders, 0) as orders, coalesce(o.revenue, 0) as revenue,
              coalesce(c.new_customers, 0) as new_customers, coalesce(m.inbound, 0) as inbound_messages
         from days
         left join (select (coalesce(confirmed_at, created_at) at time zone 'Asia/Karachi')::date as day, count(*) as orders,
                           sum(subtotal - bundle_discount) as revenue
                      from orders where status in ${REVENUE_STATUSES} and ${own} group by 1) o on o.day = days.day
         left join (select (created_at at time zone 'Asia/Karachi')::date as day, count(*) as new_customers from customers where ${own} group by 1) c on c.day = days.day
         left join (select (created_at at time zone 'Asia/Karachi')::date as day, count(*) as inbound
                      from messages where direction = 'inbound' and created_at > now() - make_interval(days => $1::int) and ${msg} group by 1) m on m.day = days.day
        order by days.day`,
      [d],
    ),
    many(`select status, count(*) as count, coalesce(sum(subtotal - bundle_discount),0) as value from orders
           where created_at > now() - make_interval(days => $1::int) and ${own} group by status order by count desc`, [d]),
    many(
      `select i.sku, i.product_name, sum(i.quantity) as units, sum(i.line_total) as revenue
         from order_items i join orders o on o.id = i.order_id
        where o.status in ${REVENUE_STATUSES} and o.created_at > now() - make_interval(days => $1::int) and ${accountSql(accounts, 'o.account_id')}
        group by i.sku, i.product_name order by units desc limit 10`,
      [d],
    ),
    many(
      `select initcap(trim(city)) as city, count(*) as orders, coalesce(sum(subtotal - bundle_discount),0) as revenue from orders
        where status in ${REVENUE_STATUSES} and created_at > now() - make_interval(days => $1::int) and ${own}
        group by 1 order by orders desc limit 10`,
      [d],
    ),
    one(
      `select count(*) filter (where direction = 'inbound') as inbound,
              count(*) filter (where sender = 'ai') as ai,
              count(*) filter (where sender = 'admin') as admin,
              count(*) filter (where sender = 'system') as system,
              count(*) filter (where status = 'failed') as failed
         from messages where created_at > now() - make_interval(days => $1::int) and ${msg}`,
      [d],
    ),
    one(
      `select count(distinct conv.id) as conversations,
              count(distinct o.conversation_id) filter (where o.status in ${REVENUE_STATUSES}) as converted
         from conversations conv left join orders o on o.conversation_id = conv.id
        where conv.last_inbound_at > now() - make_interval(days => $1::int) and ${accountSql(accounts, 'conv.account_id')}`,
      [d],
    ),
  ]);
  const extra = await salesIntelligence(d, accounts);
  return { days: d, daily, statusBreakdown, topProducts, cities, messageStats, conversion, ...extra };
}

/** Funnel, payments, photo delivery, voice, languages and errors for the last `d` days. */
async function salesIntelligence(d, accounts) {
  const { own, msg, cust, ord } = scopes(accounts);
  const since = `now() - make_interval(days => $1::int)`;
  const [funnel, payments, media, interest, channels, dispatch, voice, voiceLanguages, languages, errors] = await Promise.all([
    one(
      `select (select count(distinct conversation_id) from messages where direction = 'inbound' and created_at > ${since} and ${msg}) as inquiries,
              count(*) as orders_started,
              count(*) filter (where terms_sent_at is not null) as details_complete,
              count(*) filter (where payment_details_sent_at is not null) as payment_requested,
              count(*) filter (where exists (select 1 from payments p where p.order_id = o.id and p.submitted_at is not null)) as payment_submitted,
              count(*) filter (where payment_verified_at is not null) as payment_verified,
              count(*) filter (where approved_at is not null) as confirmed,
              count(*) filter (where status = 'delivered') as delivered
         from orders o where o.created_at > ${since} and o.payment_method = 'cod_advance' and ${own}`,
      [d],
    ),
    one(
      `select count(*) filter (where o.status = 'payment_pending' and o.payment_details_sent_at is not null) as pending,
              count(*) filter (where o.status = 'payment_verification') as awaiting_verification,
              (select count(*) from payments where verified_at > ${since} and ${ord}) as verified,
              (select coalesce(sum(verified_amount), 0) from payments where verified_at > ${since} and ${ord}) as verified_amount,
              (select count(*) from payments where rejected_at > ${since} and ${ord}) as rejected,
              (select count(*) from payment_events where event in ('duplicate_reference_blocked','duplicate_proof_blocked') and created_at > ${since} and ${ord}) as duplicates_blocked
         from orders o where ${own}`,
      [d],
    ),
    one(
      `select coalesce(sum(value) filter (where type = 'photos_sent'), 0) as photos_sent,
              coalesce(sum((detail->>'failed')::int) filter (where type = 'photos_sent'), 0) as photos_failed,
              count(*) filter (where type = 'video_sent' and ok) as videos_sent,
              count(*) filter (where type = 'video_sent' and not ok) as videos_failed,
              count(*) filter (where type = 'photo_match') as photo_matches,
              count(*) filter (where type = 'photo_match' and ok) as photo_matches_found
         from activity_events where created_at > ${since} and ${cust}`,
      [d],
    ),
    many(
      `select p.sku, p.name, count(*) filter (where a.type = 'product_viewed') as views,
              coalesce(sum(a.value) filter (where a.type = 'photos_sent'), 0) as photos_sent,
              count(distinct a.customer_id) as customers
         from activity_events a join products p on p.id = a.product_id
        where a.created_at > ${since} and a.type in ('product_viewed','photos_sent') and ${accounts ? `a.${cust}` : 'true'}
        group by p.sku, p.name order by customers desc, views desc limit 10`,
      [d],
    ),
    one(
      `select count(*) filter (where order_type = 'retail' and status in ${REVENUE_STATUSES}) as retail_orders,
              coalesce(sum(subtotal - bundle_discount) filter (where order_type = 'retail' and status in ${REVENUE_STATUSES}), 0) as retail_sales,
              count(*) filter (where order_type = 'wholesale' and status in ${REVENUE_STATUSES}) as wholesale_orders,
              coalesce(sum(subtotal - bundle_discount) filter (where order_type = 'wholesale' and status in ${REVENUE_STATUSES}), 0) as wholesale_sales,
              (select count(*) from wholesale_leads where created_at > ${since} and ${cust}) as wholesale_inquiries
         from orders where coalesce(confirmed_at, created_at) > ${since} and ${own}`,
      [d],
    ),
    many(`select status, count(*)::int as count from orders where status in ('confirmed','preparing_dispatch','dispatched','in_transit','delivered','returned')
            and status_changed_at > ${since} and ${own} group by status`, [d]),
    one(
      `select count(*) filter (where type = 'voice_in') as received,
              count(*) filter (where type = 'voice_in' and ok) as transcribed,
              count(*) filter (where type = 'voice_out' and ok) as replies_sent,
              count(*) filter (where type = 'voice_out' and not ok) as replies_failed,
              count(*) filter (where type = 'voice_skipped') as replies_skipped,
              coalesce(round(sum(value) filter (where type = 'voice_in' and ok)), 0) as seconds_received
         from activity_events where created_at > ${since} and type in ('voice_in','voice_out','voice_skipped') and ${cust}`,
      [d],
    ),
    many(`select coalesce(language, 'unknown') as language, count(*)::int as count from activity_events
           where type = 'voice_in' and created_at > ${since} and ${cust} group by 1 order by count desc`, [d]),
    many(`select coalesce(c.language, 'unknown') as language, count(*)::int as count
            from customers c join conversations cv on cv.customer_id = c.id
           where cv.last_inbound_at > ${since} and ${accountSql(accounts, 'c.account_id')} group by 1 order by count desc`, [d]),
    many(`select split_part(source, '.', 1) as area, source, count(*)::int as count, max(created_at) as last_at
            from error_logs where created_at > ${since} group by source order by count desc limit 15`, [d]),
  ]);
  return {
    funnel,
    payments,
    media: { ...media, photo_success_rate: Number(media.photos_sent) + Number(media.photos_failed)
      ? Math.round((Number(media.photos_sent) / (Number(media.photos_sent) + Number(media.photos_failed))) * 1000) / 10 : null },
    productInterest: interest,
    channels,
    dispatch: Object.fromEntries(dispatch.map((r) => [r.status, r.count])),
    voice: { ...voice, languages: voiceLanguages },
    languages,
    errors,
  };
}

/** The accounts side by side for the same period. Every account is listed, also one without any activity. */
export async function compareAccounts(days = 30, { accounts = null } = {}) {
  const d = Math.min(Math.max(Number(days) || 30, 1), 365);
  const since = 'now() - make_interval(days => $1::int)';
  const rows = await many(
    `select a.id, a.name,
            coalesce(cu.customers, 0) as customers, coalesce(cu.new_customers, 0) as new_customers,
            coalesce(cv.active, 0) as active_conversations, coalesce(cv.human, 0) as human_mode, coalesce(cv.unread, 0) as unread,
            coalesce(m.inbound, 0) as inbound, coalesce(m.ai, 0) as ai_replies, coalesce(m.team, 0) as team_replies, coalesce(m.failed, 0) as failed,
            coalesce(o.orders, 0) as orders, coalesce(o.revenue, 0) as revenue, coalesce(o.open_orders, 0) as open_orders
       from whatsapp_accounts a
       left join (select account_id, count(*) as customers, count(*) filter (where created_at > ${since}) as new_customers
                    from customers group by 1) cu on cu.account_id = a.id
       left join (select account_id, count(*) filter (where last_inbound_at > ${since}) as active, count(*) filter (where mode = 'human') as human,
                         sum(unread_count) as unread from conversations group by 1) cv on cv.account_id = a.id
       left join (select c.account_id, count(*) filter (where m.direction = 'inbound') as inbound, count(*) filter (where m.sender = 'ai') as ai,
                         count(*) filter (where m.sender = 'admin') as team, count(*) filter (where m.status = 'failed') as failed
                    from messages m join conversations c on c.id = m.conversation_id where m.created_at > ${since} group by 1) m on m.account_id = a.id
       left join (select account_id,
                         count(*) filter (where status in ${REVENUE_STATUSES} and coalesce(confirmed_at, created_at) > ${since}) as orders,
                         sum(subtotal - bundle_discount) filter (where status in ${REVENUE_STATUSES} and coalesce(confirmed_at, created_at) > ${since}) as revenue,
                         count(*) filter (where status in ${OPEN_STATUSES}) as open_orders
                    from orders group by 1) o on o.account_id = a.id
      where ${accountSql(accounts, 'a.id')} order by a.id`,
    [d],
  );
  return { days: d, accounts: rows };
}
