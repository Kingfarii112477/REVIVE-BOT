import { many, one, tx } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { formatPKR, ORDER_STATUS_LABELS, PAYMENT_LABELS } from '../lib/format.js';
import { normalizePhone } from '../lib/phone.js';

export const ORDER_TRANSITIONS = {
  pending_confirmation: ['confirmed', 'cancelled'],
  confirmed: ['processing', 'dispatched', 'cancelled'],
  processing: ['dispatched', 'cancelled'],
  dispatched: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

export class OrderError extends HttpError {
  constructor(message, code) {
    super(422, message);
    this.code = code;
  }
}

function normSize(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, '').replace(/^(eu|uk|us)/, '');
}

async function history(c, orderId, from, to, by, note) {
  await c.query('insert into order_status_history (order_id, from_status, to_status, changed_by, note) values ($1,$2,$3,$4,$5)', [
    orderId, from, to, by, note || null,
  ]);
}

/**
 * Create an order in "pending_confirmation" using only verified product data.
 * items: [{ product_id (SKU), size, quantity }]
 * Any earlier unconfirmed draft in the same conversation is replaced.
 */
export async function createOrderDraft({ customer, conversation, input, createdBy = 'ai' }) {
  const orderType = input.order_type === 'wholesale' ? 'wholesale' : 'retail';
  const required = ['customer_name', 'phone', 'address', 'city', 'payment_method'];
  const missing = required.filter((k) => !String(input[k] ?? '').trim());
  if (!input.items?.length) missing.push('items');
  if (missing.length) throw new OrderError(`Missing order details: ${missing.join(', ')}`, 'missing_fields');
  if (!['cod', 'bank_transfer'].includes(input.payment_method)) {
    throw new OrderError('payment_method must be cod or bank_transfer', 'invalid_payment');
  }
  const phone = normalizePhone(input.phone);
  if (!/^\d{10,15}$/.test(phone)) throw new OrderError('Phone number looks invalid', 'invalid_phone');
  if (String(input.address).trim().length < 8) throw new OrderError('Delivery address is incomplete', 'invalid_address');

  return tx(async (c) => {
    const lines = [];
    for (const item of input.items) {
      const qty = Number.parseInt(item.quantity, 10) || 1;
      if (qty < 1 || qty > 500) throw new OrderError(`Invalid quantity for ${item.product_id}`, 'invalid_quantity');
      const { rows } = await c.query('select * from products where upper(sku) = upper($1)', [String(item.product_id || '').trim()]);
      const prod = rows[0];
      if (!prod || !prod.active) throw new OrderError(`Product ${item.product_id} not found`, 'product_not_found');
      if (orderType === 'retail' && !prod.is_retail) throw new OrderError(`${prod.sku} is not sold as a single pair`, 'not_retail');
      if (orderType === 'wholesale' && !prod.is_wholesale) throw new OrderError(`${prod.sku} is not available for wholesale`, 'not_wholesale');
      if (prod.quantity < qty) {
        throw new OrderError(`Only ${prod.quantity} of ${prod.sku} in stock`, prod.quantity === 0 ? 'out_of_stock' : 'insufficient_stock');
      }
      let size = item.size ? String(item.size).trim() : null;
      if (prod.sizes.length) {
        if (!size && prod.sizes.length === 1) size = prod.sizes[0];
        const match = prod.sizes.find((s) => normSize(s) === normSize(size));
        if (!match) {
          throw new OrderError(`Size ${size || '(none)'} is not available for ${prod.sku}. Available: ${prod.sizes.join(', ')}`, 'size_unavailable');
        }
        size = match;
      }
      const unit = orderType === 'wholesale' ? prod.wholesale_price : prod.price;
      if (unit == null) throw new OrderError(`Price for ${prod.sku} is not set; the team must confirm it`, 'price_missing');
      if (orderType === 'wholesale' && prod.wholesale_min_qty && qty < prod.wholesale_min_qty) {
        throw new OrderError(`Minimum wholesale quantity for ${prod.sku} is ${prod.wholesale_min_qty}`, 'below_min_qty');
      }
      lines.push({ prod, qty, size, unit, total: Math.round(unit * qty * 100) / 100 });
    }

    if (conversation) {
      const old = await c.query(
        `update orders set status = 'cancelled', cancelled_at = now()
          where conversation_id = $1 and status = 'pending_confirmation' returning id`,
        [conversation.id],
      );
      for (const o of old.rows) await history(c, o.id, 'pending_confirmation', 'cancelled', 'system', 'Replaced by a newer draft');
    }

    const subtotal = lines.reduce((s, l) => s + l.total, 0);
    const { rows } = await c.query(
      `insert into orders (customer_id, conversation_id, status, order_type, payment_method, customer_name, phone, address, city,
                           subtotal, total, notes, created_by)
       values ($1, $2, 'pending_confirmation', $3, $4, $5, $6, $7, $8, $9, $9, $10, $11) returning *`,
      [
        customer.id, conversation?.id || null, orderType, input.payment_method, String(input.customer_name).trim(), phone,
        String(input.address).trim(), String(input.city).trim(), subtotal, input.notes || null, createdBy,
      ],
    );
    const order = rows[0];
    for (const l of lines) {
      await c.query(
        `insert into order_items (order_id, product_id, sku, product_name, size, quantity, unit_price, line_total)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [order.id, l.prod.id, l.prod.sku, l.prod.name, l.size, l.qty, l.unit, l.total],
      );
    }
    await history(c, order.id, null, 'pending_confirmation', createdBy);
    // Keep the CRM profile in sync with what the customer gave us.
    await c.query(
      `update customers set name = coalesce(name, $2), city = $3, address = $4,
              customer_type = case when customer_type = 'unknown' then $5 else customer_type end where id = $1`,
      [customer.id, order.customer_name, order.city, order.address, orderType],
    );
    return getOrderWithClient(c, order.id);
  });
}

async function getOrderWithClient(c, id) {
  const { rows } = await c.query('select * from orders where id = $1', [id]);
  if (!rows[0]) return null;
  const items = await c.query('select * from order_items where order_id = $1 order by id', [id]);
  return { ...rows[0], items: items.rows };
}

export async function getOrder(id) {
  const order = await one('select * from orders where id = $1', [id]);
  if (!order) return null;
  order.items = await many('select * from order_items where order_id = $1 order by id', [id]);
  order.history = await many('select * from order_status_history where order_id = $1 order by created_at, id', [id]);
  return order;
}

export async function getOrderByNumber(orderNumber) {
  const o = await one('select id from orders where upper(order_number) = upper($1)', [String(orderNumber || '').trim()]);
  return o ? getOrder(o.id) : null;
}

export async function getPendingDraft(conversationId) {
  const o = await one(
    `select id from orders where conversation_id = $1 and status = 'pending_confirmation' order by created_at desc limit 1`,
    [conversationId],
  );
  return o ? getOrder(o.id) : null;
}

/**
 * Change order status with transition rules. Confirming deducts stock atomically;
 * cancelling a confirmed order restores it.
 */
export async function changeOrderStatus(orderId, toStatus, { by, note, courier, trackingNumber } = {}) {
  if (!(toStatus in ORDER_TRANSITIONS)) throw new OrderError(`Unknown status ${toStatus}`, 'bad_status');
  await tx(async (c) => {
    const { rows } = await c.query('select * from orders where id = $1 for update', [orderId]);
    const order = rows[0];
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.status === toStatus) return;
    if (!ORDER_TRANSITIONS[order.status].includes(toStatus)) {
      throw new OrderError(`Cannot change order from ${ORDER_STATUS_LABELS[order.status]} to ${ORDER_STATUS_LABELS[toStatus]}`, 'bad_transition');
    }
    let deducted = order.stock_deducted;
    if (toStatus === 'confirmed' && !deducted) {
      const items = await c.query('select * from order_items where order_id = $1', [orderId]);
      for (const it of items.rows) {
        const r = await c.query(
          'update products set quantity = quantity - $2 where id = $1 and quantity >= $2 and active returning quantity',
          [it.product_id, it.quantity],
        );
        if (!r.rowCount) throw new OrderError(`${it.sku} (${it.product_name}) is no longer in stock`, 'out_of_stock');
      }
      deducted = true;
    }
    if (toStatus === 'cancelled' && deducted) {
      const items = await c.query('select * from order_items where order_id = $1', [orderId]);
      for (const it of items.rows) {
        if (it.product_id) await c.query('update products set quantity = quantity + $2 where id = $1', [it.product_id, it.quantity]);
      }
      deducted = false;
    }
    const tsCol = { confirmed: 'confirmed_at', dispatched: 'dispatched_at', delivered: 'delivered_at', cancelled: 'cancelled_at' }[toStatus];
    await c.query(
      `update orders set status = $2, stock_deducted = $3 ${tsCol ? `, ${tsCol} = now()` : ''},
              courier = coalesce($4, courier), tracking_number = coalesce($5, tracking_number) where id = $1`,
      [orderId, toStatus, deducted, courier || null, trackingNumber || null],
    );
    await history(c, orderId, order.status, toStatus, by || 'admin', note);
  });
  return getOrder(orderId);
}

export async function setPaymentStatus(orderId, paymentStatus, { adminId, by }) {
  if (!['unpaid', 'awaiting_verification', 'paid', 'refunded'].includes(paymentStatus)) {
    throw new OrderError('Invalid payment status', 'bad_payment_status');
  }
  if (paymentStatus === 'paid' && !adminId) throw new OrderError('Only an admin can verify a payment as paid', 'not_allowed');
  const o = await one(
    `update orders set payment_status = $2, paid_verified_by = case when $2 = 'paid' then $3::bigint else paid_verified_by end
      where id = $1 returning id, payment_status`,
    [orderId, paymentStatus, adminId || null],
  );
  if (!o) throw new HttpError(404, 'Order not found');
  await one('insert into order_status_history (order_id, from_status, to_status, changed_by, note) values ($1, null, $2, $3, $4) returning id', [
    orderId, `payment:${paymentStatus}`, by || 'admin', null,
  ]);
  return getOrder(orderId);
}

export async function updateOrderDetails(orderId, data) {
  const allowed = ['notes', 'courier', 'tracking_number', 'delivery_charge', 'address', 'city', 'phone', 'customer_name'];
  const cols = allowed.filter((k) => data[k] !== undefined);
  if (!cols.length) return getOrder(orderId);
  const r = await one(
    `update orders set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}
            ${cols.includes('delivery_charge') ? ', total = subtotal + coalesce(delivery_charge, 0)' : ''}
      where id = $1 returning id`,
    [orderId, ...cols.map((c) => (c === 'phone' ? normalizePhone(data[c]) : data[c]))],
  );
  if (!r) throw new HttpError(404, 'Order not found');
  return getOrder(orderId);
}

export async function listOrders({ status, q, customerId, limit = 50, offset = 0 }) {
  const where = [];
  const params = [];
  const p = (v) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (status) where.push(`o.status = ${p(status)}`);
  if (customerId) where.push(`o.customer_id = ${p(customerId)}`);
  if (q) where.push(`(lower(o.order_number || ' ' || o.customer_name || ' ' || o.phone || ' ' || o.city) like ${p(`%${q.toLowerCase()}%`)})`);
  const rows = await many(
    `select o.*, (select json_agg(json_build_object('sku', i.sku, 'product_name', i.product_name, 'size', i.size, 'quantity', i.quantity))
                    from order_items i where i.order_id = o.id) as items,
            count(*) over() as total_count
       from orders o ${where.length ? `where ${where.join(' and ')}` : ''}
      order by o.created_at desc limit ${Math.min(Number(limit) || 50, 200)} offset ${Math.max(Number(offset) || 0, 0)}`,
    params,
  );
  return { items: rows.map(({ total_count, ...r }) => r), total: rows[0]?.total_count ?? 0 };
}

export function orderSummaryText(order) {
  const lines = order.items.map(
    (i) => `• ${i.product_name} (ID ${i.sku})${i.size ? `, Size ${i.size}` : ''} × ${i.quantity} = ${formatPKR(i.line_total)}`,
  );
  return [
    `🧾 *Order summary ${order.order_number}*`,
    '',
    ...lines,
    '',
    `Subtotal: *${formatPKR(order.subtotal)}*`,
    order.delivery_charge != null ? `Delivery: ${formatPKR(order.delivery_charge)}` : 'Delivery charges: confirmed by our team',
    '',
    `👤 ${order.customer_name}`,
    `📞 +${order.phone}`,
    `📍 ${order.address}, ${order.city}`,
    `💳 ${PAYMENT_LABELS[order.payment_method]}`,
    '',
    'Please confirm your order ✅',
  ].join('\n');
}

export function orderConfirmedText(order, settings) {
  const parts = [
    `✅ Your order *${order.order_number}* is confirmed. JazakAllah for shopping with REVIVE PK ♻️`,
    '',
    `Total: ${formatPKR(order.total)}${order.delivery_charge == null ? ' + delivery charges' : ''}`,
  ];
  if (order.payment_method === 'bank_transfer') {
    parts.push('', settings.bank_details
      ? `Bank transfer details:\n${settings.bank_details}\n\nPlease send the payment screenshot here. Our team will verify it.`
      : 'Our team will share bank transfer details with you shortly.');
  } else {
    parts.push('', 'Payment: Cash on Delivery (subject to courier availability in your area).');
  }
  parts.push('', 'Our team will update you when your parcel is dispatched. 📦');
  return parts.join('\n');
}

export function orderStatusUpdateText(order) {
  switch (order.status) {
    case 'processing':
      return `📦 Your REVIVE PK order ${order.order_number} is being prepared.`;
    case 'dispatched':
      return `🚚 Your REVIVE PK order ${order.order_number} has been dispatched${order.courier ? ` via ${order.courier}` : ''}.${
        order.tracking_number ? `\nTracking number: ${order.tracking_number}` : ''
      }`;
    case 'delivered':
      return `🎉 Your REVIVE PK order ${order.order_number} has been delivered. We hope you love it! ♻️`;
    case 'cancelled':
      return `Your REVIVE PK order ${order.order_number} has been cancelled. Reply here if you have any questions.`;
    case 'confirmed':
      return `✅ Your REVIVE PK order ${order.order_number} is confirmed.`;
    default:
      return null;
  }
}
