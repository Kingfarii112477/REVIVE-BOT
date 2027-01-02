/**
 * Numbers of the online shop for the dashboard. Visits and taps are counts from the phones (shop_daily); orders and money come
 * from the order records only. An order belongs to the shop when the customer sent the shop's ready-written order message in
 * that chat in the week before it was made.
 */
import { many, one } from '../db/pool.js';
import { pkDay } from './shopEvents.js';

/** The two messages the shop writes: see productMessage and orderMessage in netlify/public/shop/lib.js. */
export const SHOP_ORDER_MESSAGE = 'Mujhe (yeh pair|yeh [0-9]+ pairs) order karn(a hai|e hain)';
const FROM_SHOP = `exists (select 1 from messages m where m.conversation_id = o.conversation_id and m.direction = 'inbound'
  and m.created_at <= o.created_at and m.created_at > o.created_at - interval '7 days' and m.body ~ '${SHOP_ORDER_MESSAGE}')`;
const totals = (from, to) => many('select event, sum(n)::int as n from shop_daily where day > $1::date - $2::int and day <= $1::date - $3::int group by event', [pkDay(), from, to])
  .then((rows) => Object.fromEntries(rows.map((r) => [r.event, r.n])));

export async function shopInsights(days = 30, { money = false } = {}) {
  const today = pkDay();
  const since = [today, days];
  const [now, before, daily, pairs, groups, searches, orders, first] = await Promise.all([
    totals(days, 0), totals(days * 2, days),
    many(`select to_char(d, 'YYYY-MM-DD') as day, coalesce(sum(n) filter (where event = 'visit'), 0)::int as visits, coalesce(sum(n) filter (where event = 'product'), 0)::int as products,
                 coalesce(sum(n) filter (where event = 'bag'), 0)::int as bag, coalesce(sum(n) filter (where event = 'order'), 0)::int as orders
            from generate_series($1::date - $2::int + 1, $1::date, '1 day') d left join shop_daily s on s.day = d group by d order by d`, since),
    many(`select s.sku, p.name, p.price::float as price, (p.id is not null and p.active and p.quantity > 0) as in_stock,
                 (select url from product_images i where i.product_id = p.id order by position, id limit 1) as image,
                 sum(n) filter (where event = 'product')::int as views, sum(n) filter (where event = 'video')::int as videos, sum(n) filter (where event = 'wish')::int as wishes,
                 sum(n) filter (where event = 'bag')::int as bag, sum(n) filter (where event = 'order_sent')::int as sent
            from shop_daily s left join products p on p.sku = s.sku where s.sku <> '' and day > $1::date - $2::int
           group by s.sku, p.id order by sum(n * case event when 'product' then 1 when 'video' then 1 when 'wish' then 3 when 'bag' then 5 when 'order_sent' then 8 else 0 end) desc, s.sku limit 20`, since),
    many(`select coalesce(nullif(trim(p.shoe_type), ''), 'Not set') as type, sum(n) filter (where event = 'product')::int as views, sum(n) filter (where event = 'bag')::int as bag
            from shop_daily s join products p on p.sku = s.sku where day > $1::date - $2::int group by 1 having sum(n) filter (where event = 'product') > 0 order by views desc limit 8`, since),
    many(`select term, sum(n)::int as n, sum(empty)::int as empty from shop_searches where day > $1::date - $2::int group by term order by n desc, term limit 30`, since),
    one(`select count(*)::int as made, count(*) filter (where o.confirmed_at is not null and o.status <> 'cancelled')::int as confirmed, count(*) filter (where o.status = 'delivered')::int as delivered,
                count(*) filter (where o.status in ('cancelled', 'returned'))::int as lost, coalesce(sum(o.total) filter (where o.status = 'delivered'), 0)::float as revenue
           from orders o where o.created_at >= (($1::date - $2::int + 1)::timestamp at time zone 'Asia/Karachi') and ${FROM_SHOP}`, since),
    one(`select to_char(min(day), 'YYYY-MM-DD') as day from shop_daily`),
  ]);
  if (!money) orders.revenue = null;
  return { days, since: first.day, now, before, daily, pairs, groups, searches, orders };
}
