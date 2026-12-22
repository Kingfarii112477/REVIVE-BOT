import { many } from '../db/pool.js';
import { REVENUE_STATUSES } from './analytics.js';
import { notifyAdmin } from './notifications.js';
import { getSettings } from './settings.js';

/**
 * Tag customers as "vip" once they reach the shared rule (confirmed orders or money spent).
 * Counted per account: orders of the same person on another number are another customer record.
 */
export async function tagVipCustomers() {
  const s = await getSettings();
  const minOrders = Number(s.vip_min_orders) || 0;
  const minSpend = Number(s.vip_min_spend) || 0;
  if (!s.vip_enabled || (!minOrders && !minSpend)) return [];
  const rows = await many(
    `with spent as (
       select customer_id, count(*) as orders, sum(subtotal - bundle_discount) as total from orders where status in ${REVENUE_STATUSES} group by 1)
     update customers c set tags = array_append(c.tags, 'vip') from spent, conversations conv
      where spent.customer_id = c.id and conv.customer_id = c.id and not ('vip' = any(c.tags))
        and (($1 > 0 and spent.orders >= $1) or ($2 > 0 and spent.total >= $2))
      returning c.name, c.profile_name, c.wa_id, conv.id as conversation_id, spent.orders, spent.total`,
    [minOrders, minSpend],
  );
  for (const r of rows) {
    await notifyAdmin({
      type: 'vip_customer', title: `VIP customer: ${r.name || r.profile_name || r.wa_id}`,
      body: `${r.orders} confirmed order${Number(r.orders) === 1 ? '' : 's'}, Rs ${Number(r.total).toLocaleString('en-PK')}`, conversationId: r.conversation_id,
    });
  }
  return rows;
}
