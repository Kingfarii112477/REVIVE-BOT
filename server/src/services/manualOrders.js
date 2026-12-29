import { many, one, tx } from '../db/pool.js';
import {
  validateAddress, validateCity, validateMobile, validateName, validatePostalCode, validateProvince, validateWhatsApp,
} from '../lib/pakistan.js';
import { normalizePhone } from '../lib/phone.js';
import { accountSql } from './accounts.js';
import { upsertCustomerAndConversation, within24hWindow } from './customers.js';
import { bundleFor, checkItems, deliveryCharge, DRAFT_STATUSES, getOrder, OrderError } from './orders.js';

/** What an order of these pairs costs. items: [{ sku, size, quantity, unit_price? }]; without a price the stock price counts. */
export async function quoteOrder(items, settings, db = { query: async (sql, params) => ({ rows: await many(sql, params) }) }) {
  const checked = await checkItems(db, items.map((i) => ({ ...i, unit_price: i.unit_price ?? null })), 'retail', { teamPrices: true });
  const lines = checked.lines.map((l) => ({
    product_id: l.prod.id, sku: l.prod.sku, product_name: l.prod.name, size: l.size, quantity: l.qty, unit_price: Number(l.unit), line_total: l.total,
    stockPrice: l.prod.price, purchase_price: l.prod.purchase_price,
  }));
  const pairs = lines.reduce((n, l) => n + l.quantity, 0);
  const subtotal = lines.reduce((n, l) => n + l.line_total, 0);
  const bundle = lines.length ? bundleFor(lines, settings) : { discount: 0, percent: null };
  const advance = lines.length ? deliveryCharge(settings, pairs) : 0;
  return {
    lines: lines.map(({ stockPrice, purchase_price, ...l }) => l),
    problems: checked.problems, pairs, subtotal, bundle_discount: bundle.discount, bundle_percent: bundle.percent,
    advance_amount: advance, cod_amount: subtotal - bundle.discount, total: subtotal - bundle.discount + advance,
  };
}

/** The delivery details as the courier needs them, checked with the same rules as in the chat. */
function deliveryDetails(input) {
  const details = {};
  const take = (key, label, r) => {
    if (!r.ok) throw new OrderError(`${label}: ${r.error === 'missing' ? 'this is required' : r.error}`, `invalid_${key}`);
    details[key] = r.value;
  };
  take('whatsapp_number', 'WhatsApp number', validateWhatsApp(input.whatsapp_number));
  take('phone', 'Contact number', validateMobile(input.phone || input.whatsapp_number));
  take('customer_name', 'Name', validateName(input.customer_name));
  take('city', 'City', validateCity(input.city));
  take('province', 'Province', validateProvince(input.province, details.city));
  take('address', 'Address', validateAddress(input.address, details.city));
  take('postal_code', 'Postal code', validatePostalCode(input.postal_code));
  return details;
}

const openOrderError = (n) => new OrderError(
  `This customer already has an open order${n ? ` (${n})` : ''}. Finish or cancel it first: one open order per customer keeps the payments apart.`, 'open_order', 409,
);

/**
 * An order the team writes itself. It follows the same workflow as an order from the chat (advance, verification,
 * confirmation, stock) and starts at "payment pending". Nothing is sent to the customer from here.
 */
export async function createManualOrder({ accountId, input, settings, by }) {
  const details = deliveryDetails(input);
  const first = await quoteOrder(input.items, settings);
  if (first.problems.length) throw new OrderError(first.problems.map((p) => p.message).join('. '), first.problems[0].code);
  const { customer, conversation } = await upsertCustomerAndConversation(accountId, details.whatsapp_number, null);
  const open = await one('select order_number from orders where conversation_id = $1 and status = any($2) limit 1', [conversation.id, DRAFT_STATUSES]);
  if (open) throw openOrderError(open.order_number);
  try {
    const id = await tx(async (c) => {
      const q = await quoteOrder(input.items, settings, c);
      if (q.problems.length) throw new OrderError(q.problems.map((p) => p.message).join('. '), q.problems[0].code);
      const cols = Object.keys(details);
      const { rows: [order] } = await c.query(
        `insert into orders (customer_id, conversation_id, account_id, status, order_type, payment_method, created_by, notes, subtotal, bundle_discount,
                             bundle_percent, advance_amount, delivery_charge, cod_amount, total, ${cols.join(', ')})
         values ($1, $2, $3, 'payment_pending', 'retail', 'cod_advance', 'admin', $4, $5, $6, $7, $8, $8, $9, $10, ${cols.map((_, i) => `$${i + 11}`).join(', ')})
         returning id`,
        [customer.id, conversation.id, accountId, input.notes?.trim() || null, q.subtotal, q.bundle_discount, q.bundle_percent, q.advance_amount,
          q.cod_amount, q.total, ...cols.map((k) => details[k])],
      );
      for (const l of q.lines) {
        await c.query(
          `insert into order_items (order_id, product_id, sku, product_name, size, quantity, unit_price, line_total) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [order.id, l.product_id, l.sku, l.product_name, l.size, l.quantity, l.unit_price, l.line_total],
        );
      }
      await c.query(`insert into order_status_history (order_id, to_status, changed_by, note) values ($1, 'payment_pending', $2, 'Order written by the team')`, [order.id, by]);
      await c.query(
        `update customers set name = $2, city = $3, address = $4, province = $5, postal_code = coalesce($6, postal_code), language = coalesce(language, $7),
                customer_type = case when customer_type = 'unknown' then 'retail' else customer_type end where id = $1`,
        [customer.id, details.customer_name, details.city, details.address, details.province, details.postal_code, input.language || null],
      );
      return order.id;
    });
    return getOrder(id);
  } catch (err) {
    if (err.code === '23505' && /one_open_draft/.test(err.constraint || '')) throw openOrderError();
    throw err;
  }
}

/** Customers with this number, one per WhatsApp account, to fill in the form. The number that can be written to now comes first. */
export async function findOrderCustomers({ phone, customerId, accounts }) {
  const rows = await many(
    `select c.id, c.account_id, c.wa_id, c.name, c.profile_name, c.phone, c.city, c.province, c.address, c.postal_code, c.last_inbound_at,
            (select o.order_number from orders o where o.customer_id = c.id and o.status = any($3) limit 1) as open_order
       from customers c where ${accountSql(accounts, 'c.account_id')} and (c.wa_id = $1 or c.id = $2)
      order by c.last_inbound_at desc nulls last, c.id desc`,
    [normalizePhone(phone) || '-', customerId || null, DRAFT_STATUSES],
  );
  return rows.map((c) => ({ ...c, window_open: within24hWindow(c) }));
}
