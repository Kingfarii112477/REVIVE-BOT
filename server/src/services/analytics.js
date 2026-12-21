import { many, one } from '../db/pool.js';

const REVENUE_STATUSES = `('confirmed','processing','dispatched','delivered')`;

export async function getOverview() {
  const [conv, cust, orders, leads, handovers, recent] = await Promise.all([
    one(`select count(*) as total,
                count(*) filter (where mode = 'ai') as ai_mode,
                count(*) filter (where mode = 'human') as human_mode,
                count(*) filter (where ai_message_count > 0) as ai_handled,
                count(*) filter (where admin_message_count > 0) as human_handled,
                count(*) filter (where needs_attention) as needs_attention,
                count(*) filter (where last_inbound_at > now() - interval '24 hours') as active_24h
           from conversations`),
    one(`select count(*) as total,
                count(*) filter (where created_at > now() - interval '7 days') as new_7d,
                count(*) filter (where created_at > now() - interval '24 hours') as new_24h,
                count(*) filter (where customer_type = 'wholesale') as wholesale
           from customers`),
    one(`select count(*) filter (where status = 'pending_confirmation') as pending,
                count(*) filter (where status = 'confirmed') as confirmed,
                count(*) filter (where status = 'processing') as processing,
                count(*) filter (where status = 'dispatched') as dispatched,
                count(*) filter (where status = 'delivered') as delivered,
                count(*) filter (where status = 'cancelled') as cancelled,
                coalesce(sum(total) filter (where status in ${REVENUE_STATUSES}), 0) as revenue,
                coalesce(sum(total) filter (where status in ${REVENUE_STATUSES} and created_at > now() - interval '30 days'), 0) as revenue_30d,
                coalesce(sum(total) filter (where payment_status = 'paid'), 0) as revenue_paid
           from orders`),
    one(`select count(*) as total, count(*) filter (where status = 'new') as new from wholesale_leads`),
    one(`select count(*) as active from human_handover where status = 'active'`),
    many(`select o.id, o.order_number, o.customer_name, o.city, o.total, o.status, o.created_at from orders o
           order by o.created_at desc limit 6`),
  ]);
  const lowStock = await many(
    `select id, sku, name, quantity from products where active and stock_status <> 'in_stock' order by quantity asc, updated_at desc limit 8`,
  );
  return { conversations: conv, customers: cust, orders, wholesale: leads, handovers, recentOrders: recent, lowStock };
}

export async function getAnalytics(days = 30) {
  const d = Math.min(Math.max(Number(days) || 30, 7), 365);
  const [daily, statusBreakdown, topProducts, cities, messageStats, conversion] = await Promise.all([
    many(
      `with days as (select generate_series((now() at time zone 'Asia/Karachi')::date - ($1::int - 1), (now() at time zone 'Asia/Karachi')::date, '1 day')::date as day)
       select to_char(days.day, 'YYYY-MM-DD') as day,
              coalesce(o.orders, 0) as orders, coalesce(o.revenue, 0) as revenue,
              coalesce(c.new_customers, 0) as new_customers, coalesce(m.inbound, 0) as inbound_messages
         from days
         left join (select (created_at at time zone 'Asia/Karachi')::date as day, count(*) as orders,
                           sum(total) filter (where status in ${REVENUE_STATUSES}) as revenue
                      from orders where status <> 'pending_confirmation' group by 1) o on o.day = days.day
         left join (select (created_at at time zone 'Asia/Karachi')::date as day, count(*) as new_customers from customers group by 1) c on c.day = days.day
         left join (select (created_at at time zone 'Asia/Karachi')::date as day, count(*) as inbound
                      from messages where direction = 'inbound' and created_at > now() - make_interval(days => $1::int) group by 1) m on m.day = days.day
        order by days.day`,
      [d],
    ),
    many(`select status, count(*) as count, coalesce(sum(total),0) as value from orders
           where created_at > now() - make_interval(days => $1::int) group by status order by count desc`, [d]),
    many(
      `select i.sku, i.product_name, sum(i.quantity) as units, sum(i.line_total) as revenue
         from order_items i join orders o on o.id = i.order_id
        where o.status in ${REVENUE_STATUSES} and o.created_at > now() - make_interval(days => $1::int)
        group by i.sku, i.product_name order by units desc limit 10`,
      [d],
    ),
    many(
      `select initcap(trim(city)) as city, count(*) as orders, coalesce(sum(total),0) as revenue from orders
        where status in ${REVENUE_STATUSES} and created_at > now() - make_interval(days => $1::int)
        group by 1 order by orders desc limit 10`,
      [d],
    ),
    one(
      `select count(*) filter (where direction = 'inbound') as inbound,
              count(*) filter (where sender = 'ai') as ai,
              count(*) filter (where sender = 'admin') as admin,
              count(*) filter (where sender = 'system') as system,
              count(*) filter (where status = 'failed') as failed
         from messages where created_at > now() - make_interval(days => $1::int)`,
      [d],
    ),
    one(
      `select count(distinct conv.id) as conversations,
              count(distinct o.conversation_id) filter (where o.status in ${REVENUE_STATUSES}) as converted
         from conversations conv left join orders o on o.conversation_id = conv.id
        where conv.last_inbound_at > now() - make_interval(days => $1::int)`,
      [d],
    ),
  ]);
  return { days: d, daily, statusBreakdown, topProducts, cities, messageStats, conversion };
}
