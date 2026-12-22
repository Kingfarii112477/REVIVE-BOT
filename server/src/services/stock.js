/**
 * One stock for every WhatsApp account. The database trigger writes a history line for each change of
 * products.quantity; the helpers here tell it why the stock changed, who did it and for which order.
 */
import { many, one, tx } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { accountSql } from './accounts.js';
import { notifyAdmin } from './notifications.js';
import { getSettings } from './settings.js';

/** Label the stock changes that follow in this transaction (null = back to the default). */
export function labelStock(client, context) {
  return client.query(`select set_config('revive.stock', $1, true)`, [context ? JSON.stringify(context) : '']);
}

/** Run a change in a transaction whose stock movements carry this label. */
export function withStockLabel(context, fn) {
  return tx(async (c) => {
    await labelStock(c, context);
    return fn(c);
  });
}

/** Take an order's pairs out of the shared stock. Fails as a whole when one pair is gone. Returns the missing item or null. */
export async function takeStock(client, order, actor) {
  await labelStock(client, { reason: 'sale', order_id: order.id, account_id: order.account_id, actor });
  // Always in product order, so two orders with the same pairs cannot block each other.
  const { rows } = await client.query('select * from order_items where order_id = $1 order by product_id, id', [order.id]);
  for (const it of rows) {
    const r = await client.query(
      'update products set quantity = quantity - $2 where id = $1 and quantity >= $2 and active returning quantity',
      [it.product_id, it.quantity],
    );
    if (!r.rowCount) return it;
  }
  await labelStock(client, null);
  return null;
}

export async function returnStock(client, order, reason, actor) {
  await labelStock(client, { reason, order_id: order.id, account_id: order.account_id, actor });
  const { rows } = await client.query('select * from order_items where order_id = $1 order by product_id, id', [order.id]);
  for (const it of rows) {
    if (it.product_id) await client.query('update products set quantity = quantity + $2 where id = $1', [it.product_id, it.quantity]);
  }
  await labelStock(client, null);
}

/** Add or remove pairs by hand, with a reason (found, damaged, sold in the shop…). */
export async function adjustStock(productId, { change, note, actor }) {
  return withStockLabel({ reason: 'adjustment', actor, note }, async (c) => {
    const { rows } = await c.query('update products set quantity = quantity + $2 where id = $1 and quantity + $2 >= 0 returning id, sku, quantity', [productId, change]);
    if (rows[0]) return rows[0];
    const cur = await c.query('select quantity from products where id = $1', [productId]);
    if (!cur.rowCount) throw new HttpError(404, 'Product not found');
    throw new HttpError(409, `Only ${cur.rows[0].quantity} in stock: you cannot remove ${Math.abs(change)}`);
  });
}

export async function listMovements({ productId, sku, reason, accounts = null, limit = 50, offset = 0 } = {}) {
  const rows = await many(
    `select m.*, p.name as product_name, o.order_number, count(*) over() as total_count
       from inventory_movements m left join products p on p.id = m.product_id left join orders o on o.id = m.order_id
      where ($1::bigint is null or m.product_id = $1) and ($2::text is null or upper(m.sku) = upper($2)) and ($3::text is null or m.reason = $3)
        and (m.account_id is null or ${accountSql(accounts, 'm.account_id')})
      order by m.id desc limit $4 offset $5`,
    [productId || null, sku || null, reason || null, Math.min(Number(limit) || 50, 200), Math.max(Number(offset) || 0, 0)],
  );
  return { items: rows.map(({ total_count, ...r }) => r), total: rows[0]?.total_count ?? 0 };
}

/**
 * Stock at a glance. "reserved" pairs are sold (already taken out of the stock) but not yet with the courier;
 * "in_checkout" pairs are in orders that are not approved yet and hold no stock.
 */
export async function stockReport({ accounts = null } = {}) {
  const totals = await one(
    `select coalesce(sum(quantity), 0)::int as available, count(*) filter (where stock_status = 'low_stock')::int as low, count(*) filter (where stock_status = 'out_of_stock')::int as out,
            coalesce(sum(quantity * price), 0) as retail_value from products where active`,
  );
  const reserved = await many(
    `select i.sku, i.product_name, sum(i.quantity)::int as reserved from order_items i join orders o on o.id = i.order_id
      where o.stock_deducted and o.status in ('confirmed', 'preparing_dispatch') group by 1, 2 order by reserved desc`,
  );
  const checkout = await one(
    `select coalesce(sum(i.quantity), 0)::int as pairs from order_items i join orders o on o.id = i.order_id
      where o.status in ('payment_pending', 'payment_verification', 'payment_verified', 'summary_sent', 'awaiting_approval')`,
  );
  const soldByAccount = await many(
    `select account_id, coalesce(-sum(change) filter (where reason = 'sale'), 0)::int as sold, coalesce(sum(change) filter (where reason <> 'sale'), 0)::int as came_back
       from inventory_movements where reason in ('sale', 'order_cancelled', 'order_returned') and ${accountSql(accounts, 'account_id')}
      group by account_id order by account_id`,
  );
  return { ...totals, reserved: reserved.reduce((n, r) => n + r.reserved, 0), reserved_items: reserved, in_checkout: checkout.pairs, sold_by_account: soldByAccount };
}

/** Alert the team once when a product becomes low or sold out. Returns the products it told about. */
export async function alertLowStock() {
  const rows = await many(
    `with seen as (update inventory_movements set stock_alerted = true where not stock_alerted and change < 0 returning product_id, change, quantity_after)
     select p.sku, p.name, p.quantity from products p
      where p.active and p.quantity <= p.low_stock_threshold
        and exists (select 1 from seen s where s.product_id = p.id
                     and (s.quantity_after = 0 or (s.quantity_after <= p.low_stock_threshold and s.quantity_after - s.change > p.low_stock_threshold)))
      order by p.quantity, p.sku`,
  );
  if (!rows.length || !(await getSettings()).low_stock_alerts) return [];
  const out = rows.filter((r) => r.quantity <= 0);
  const title = rows.length === 1
    ? `${rows[0].sku} ${rows[0].quantity <= 0 ? 'is sold out' : `is running low (${rows[0].quantity} left)`}`
    : `Stock: ${out.length} sold out, ${rows.length - out.length} running low`;
  await notifyAdmin({ type: 'low_stock', title, body: rows.slice(0, 15).map((r) => `${r.sku} ${r.name}: ${r.quantity} left`).join('\n') });
  return rows;
}
