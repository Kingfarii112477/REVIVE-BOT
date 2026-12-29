import { many, one, query, tx } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { ORDER_STATUS_LABELS } from '../lib/format.js';
import {
  provinceForCity, validateAddress, validateCity, validateMobile, validateName, validatePostalCode, validateProvince,
  validateWhatsApp,
} from '../lib/pakistan.js';
import { normalizePhone } from '../lib/phone.js';
import { matchListedSize, sizeText } from '../lib/sizes.js';
import { accountSql } from './accounts.js';
import { bundleOffer } from './bundles.js';
import { returnStock, takeStock } from './stock.js';

/**
 * Order workflow (payment_method 'cod_advance'):
 *   new_inquiry → product_selected → details_pending → payment_pending → payment_verification
 *   → payment_verified → summary_sent → awaiting_approval → confirmed → preparing_dispatch
 *   → dispatched → in_transit → delivered   (+ cancelled, returned)
 * The first four steps are computed from the order's data. Payment verification is done by an admin,
 * the summary is only sent after it, and only the customer's own approval confirms the order.
 */
export const DRAFT_STATUSES = ['new_inquiry', 'product_selected', 'details_pending', 'payment_pending'];
export const PRE_CONFIRM_STATUSES = [...DRAFT_STATUSES, 'payment_verification', 'payment_verified', 'summary_sent', 'awaiting_approval'];
export const SUMMARY_STATUSES = ['summary_sent', 'awaiting_approval'];
export const CLOSED_STATUSES = ['delivered', 'cancelled', 'returned'];
export const REQUIRED_DETAILS = ['customer_name', 'phone', 'whatsapp_number', 'address', 'city', 'province'];

/** Status changes an admin can make by hand (payment and approval steps have their own actions). */
export const ADMIN_TRANSITIONS = {
  new_inquiry: ['cancelled'],
  product_selected: ['cancelled'],
  details_pending: ['cancelled'],
  payment_pending: ['cancelled'],
  payment_verification: ['cancelled'],
  payment_verified: ['cancelled'],
  summary_sent: ['cancelled'],
  awaiting_approval: ['cancelled'],
  confirmed: ['preparing_dispatch', 'dispatched', 'cancelled'],
  preparing_dispatch: ['dispatched', 'cancelled'],
  dispatched: ['in_transit', 'delivered', 'returned'],
  in_transit: ['delivered', 'returned'],
  delivered: ['returned'],
  cancelled: [],
  returned: [],
};
// Orders created before the advance-payment workflow: the team confirmed them by hand.
const LEGACY_TRANSITIONS = { payment_pending: ['confirmed', 'cancelled'] };

export const DISPATCH_STATUSES = ['preparing_dispatch', 'dispatched', 'in_transit', 'delivered', 'returned'];
const STATUS_TIMESTAMP = {
  confirmed: 'confirmed_at', preparing_dispatch: 'preparing_at', dispatched: 'dispatched_at', in_transit: 'in_transit_at',
  delivered: 'delivered_at', cancelled: 'cancelled_at', returned: 'returned_at',
};

export class OrderError extends HttpError {
  constructor(message, code, status = 422) {
    super(status, message);
    this.code = code;
  }
}

async function history(c, orderId, from, to, by, note) {
  await c.query('insert into order_status_history (order_id, from_status, to_status, changed_by, note) values ($1,$2,$3,$4,$5)', [
    orderId, from, to, by, note || null,
  ]);
}

async function setStatus(c, order, to, by, note, extraSql = '', extraParams = []) {
  const ts = STATUS_TIMESTAMP[to];
  await c.query(
    `update orders set status = $2, status_changed_at = now() ${ts ? `, ${ts} = now()` : ''} ${extraSql} where id = $1`,
    [order.id, to, ...extraParams],
  );
  if (order.status !== to) await history(c, order.id, order.status, to, by, note);
}

/** Required details still missing on an order. */
export function missingDetails(order) {
  const missing = REQUIRED_DETAILS.filter((k) => !String(order[k] ?? '').trim());
  if (!order.items?.length) missing.unshift('items');
  return missing;
}

/** The advance delivery charge: per pair for retail customers, once per order for a wholesale one. */
export function deliveryCharge(settings, pairs, orderType = 'retail') {
  return Number(settings.advance_delivery_charge) * (orderType === 'wholesale' ? 1 : Math.max(1, pairs));
}
const countPairs = (items) => items.reduce((n, i) => n + Number(i.quantity), 0);

function draftStatus(order, items) {
  if (!items.length) return 'new_inquiry';
  const given = REQUIRED_DETAILS.filter((k) => k !== 'whatsapp_number' && String(order[k] ?? '').trim());
  if (!given.length) return 'product_selected';
  return missingDetails({ ...order, items }).length ? 'details_pending' : 'payment_pending';
}

/**
 * Check requested items against live inventory. Returns { lines, problems }.
 * teamPrices: an item's unit_price is the price the team agreed. Never for the AI, whose prices come from the inventory.
 */
export async function checkItems(c, items, orderType, { teamPrices = false } = {}) {
  const lines = [];
  const problems = [];
  const asked = new Map(); // product → pairs in the lines before this one
  for (const item of items) {
    const qty = Number.parseInt(item.quantity ?? 1, 10);
    const sku = String(item.product_id || item.sku || '').trim();
    if (!Number.isFinite(qty) || qty < 1 || qty > 500) {
      problems.push({ code: 'invalid_quantity', message: `Invalid quantity for ${sku}` });
      continue;
    }
    const { rows } = await c.query('select * from products where upper(sku) = upper($1)', [sku]);
    const prod = rows[0];
    if (!prod || !prod.active) {
      problems.push({ code: 'product_not_found', message: `Product ${sku} not found` });
      continue;
    }
    if (orderType === 'retail' && !prod.is_retail) {
      problems.push({ code: 'not_retail', message: `${prod.sku} is not sold as a single pair` });
      continue;
    }
    if (orderType === 'wholesale' && !prod.is_wholesale) {
      problems.push({ code: 'not_wholesale', message: `${prod.sku} is not available for wholesale` });
      continue;
    }
    const pairs = qty + (asked.get(prod.id) || 0);
    asked.set(prod.id, pairs);
    if (prod.quantity < pairs) {
      problems.push({
        code: prod.quantity === 0 ? 'out_of_stock' : 'insufficient_stock',
        message: prod.quantity === 0 ? `${prod.sku} is out of stock` : `Only ${prod.quantity} of ${prod.sku} in stock`,
      });
      continue;
    }
    let size = item.size ? String(item.size).trim() : null;
    if (prod.sizes.length) {
      if (!size && prod.sizes.length === 1) size = prod.sizes[0];
      const match = size && matchListedSize(size, prod.sizes, prod.gender, sizeText(prod));
      if (!match) {
        problems.push({
          code: size ? 'size_unavailable' : 'size_missing',
          message: size ? `Size ${size} is not available for ${prod.sku}. Available: ${prod.sizes.join(', ')}` : `Which size of ${prod.sku}? Available: ${prod.sizes.join(', ')}`,
        });
        continue;
      }
      size = match;
    }
    const unit = (teamPrices ? item.unit_price : null) ?? (orderType === 'wholesale' ? prod.wholesale_price : prod.price);
    if (unit == null) {
      problems.push({ code: 'price_missing', message: `Price for ${prod.sku} is not set; the team must confirm it` });
      continue;
    }
    if (orderType === 'wholesale' && prod.wholesale_min_qty && qty < prod.wholesale_min_qty) {
      problems.push({ code: 'below_min_qty', message: `Minimum wholesale quantity for ${prod.sku} is ${prod.wholesale_min_qty}` });
      continue;
    }
    lines.push({ prod, qty, size, unit, total: Math.round(unit * qty * 100) / 100 });
  }
  return { lines, problems };
}

/** The bundle offer at stock prices. A price the team agreed is final: nothing more comes off. */
export function bundleFor(lines, settings) {
  if (lines.some((l) => l.stockPrice === null || Number(l.unit_price) !== Number(l.stockPrice))) return { discount: 0, percent: null };
  const offer = bundleOffer(lines, settings);
  return { discount: offer.discount, percent: offer.discount ? offer.percent : null };
}

const DETAIL_VALIDATORS = {
  customer_name: (v) => validateName(v),
  phone: (v) => validateMobile(v),
  whatsapp_number: (v) => validateWhatsApp(v),
  city: (v) => validateCity(v),
  postal_code: (v) => validatePostalCode(v),
};

/**
 * Create or update the order this chat is putting together (the backend decides its status).
 * input: { items?, customer_name?, phone?, whatsapp_number?, address?, city?, province?, postal_code?, order_type?, notes?,
 *          order_number?, new_order? }
 * Returns { order, created, missing, problems, itemsChanged, becameReady }.
 */
export async function saveOrderDraft({ customer, conversation, input, settings, createdBy = 'ai' }) {
  return tx(async (c) => {
    let order = null;
    if (input.order_number) {
      const r = await c.query('select * from orders where upper(order_number) = upper($1) for update', [String(input.order_number).trim()]);
      order = r.rows[0] || null;
      if (!order || order.customer_id !== customer.id) throw new OrderError(`Order ${input.order_number} not found for this customer`, 'order_not_found');
    } else {
      const r = await c.query(
        `select * from orders where conversation_id = $1 and status = any($2) order by created_at desc limit 1 for update`,
        [conversation.id, input.new_order ? DRAFT_STATUSES : PRE_CONFIRM_STATUSES],
      );
      order = r.rows[0] || null;
    }
    if (order && !PRE_CONFIRM_STATUSES.includes(order.status)) {
      throw new OrderError(`Order ${order.order_number} is already ${ORDER_STATUS_LABELS[order.status]} and cannot be changed in chat`, 'order_locked');
    }
    const orderType = input.order_type === 'wholesale' || order?.order_type === 'wholesale' ? (input.order_type || order.order_type) : 'retail';
    const problems = [];

    let lines = null;
    if (Array.isArray(input.items)) {
      const checked = await checkItems(c, input.items, orderType);
      problems.push(...checked.problems);
      if (!checked.problems.length && checked.lines.length) lines = checked.lines;
    }

    const details = {};
    for (const key of ['customer_name', 'phone', 'whatsapp_number', 'city', 'postal_code']) {
      if (input[key] === undefined || input[key] === null || String(input[key]).trim() === '') continue;
      const r = DETAIL_VALIDATORS[key](input[key]);
      if (r.ok) details[key] = r.value;
      else problems.push({ code: `invalid_${key}`, field: key, message: r.error });
    }
    const city = details.city || order?.city || null;
    if (input.address !== undefined && String(input.address ?? '').trim()) {
      const r = validateAddress(input.address, city);
      if (r.ok) details.address = r.value;
      else problems.push({ code: 'invalid_address', field: 'address', message: r.error });
    }
    if (input.province && String(input.province).trim()) {
      const r = validateProvince(input.province, city);
      if (r.ok) details.province = r.value;
      else problems.push({ code: 'invalid_province', field: 'province', message: r.error });
    } else if (details.city && details.city.toLowerCase() !== String(order?.city || '').toLowerCase()) {
      // New city: take its province when it is a known city, otherwise ask for it.
      const inferred = provinceForCity(details.city);
      if (inferred || order?.province) details.province = inferred;
    }
    if (!order?.whatsapp_number && !details.whatsapp_number) details.whatsapp_number = customer.wa_id;

    let created = false;
    if (!order) {
      if (!lines && !Object.keys(details).some((k) => k !== 'whatsapp_number')) {
        return { order: null, created: false, missing: ['items', ...REQUIRED_DETAILS], problems, itemsChanged: false, becameReady: false };
      }
      const advance = deliveryCharge(settings, 1, orderType);
      const r = await c.query(
        `insert into orders (customer_id, conversation_id, status, order_type, payment_method, advance_amount, delivery_charge, created_by,
                             subtotal, cod_amount, total, account_id)
         values ($1, $2, 'new_inquiry', $3, 'cod_advance', $4, $4, $5, 0, 0, $4, $6) returning *`,
        [customer.id, conversation.id, orderType, advance, createdBy, conversation.account_id],
      );
      order = r.rows[0];
      created = true;
      await history(c, order.id, null, 'new_inquiry', createdBy);
    }

    const before = { ...order };
    const oldItems = (await c.query('select sku, size, quantity, unit_price from order_items where order_id = $1 order by id', [order.id])).rows;
    // The customer has paid already: this order can't grow beyond what was paid for. Another pair is another order.
    const paid = !DRAFT_STATUSES.includes(order.status);
    const wanted = lines ? lines.reduce((n, l) => n + l.qty, 0) : 0;
    if (paid && wanted > countPairs(oldItems) && deliveryCharge(settings, wanted, orderType) > Number(order.advance_amount)) {
      problems.push({
        code: 'extra_pair_after_payment',
        message: `The advance for order ${order.order_number} was sent for ${countPairs(oldItems)} pair(s), so its items were not changed. An extra pair goes in a separate order with its own `
          + `advance of PKR ${deliveryCharge(settings, 1, orderType)} per pair: tell the customer, and when they agree call update_order with new_order true, only the extra pair and the same delivery details.`,
      });
      lines = null;
    }
    const signature = (list) => list.map((i) => `${String(i.sku).toUpperCase()}|${i.size || ''}|${i.quantity}`).sort().join(',');
    const itemsChanged = Boolean(lines) && signature(oldItems) !== signature(lines.map((l) => ({ sku: l.prod.sku, size: l.size, quantity: l.qty })));
    // An order the team wrote: the price it agreed with the customer stays when the chat changes size or quantity.
    const byTeam = order.created_by === 'admin';
    if (itemsChanged && byTeam) {
      for (const l of lines) {
        const agreed = oldItems.find((i) => i.sku === l.prod.sku);
        if (agreed) Object.assign(l, { unit: Number(agreed.unit_price), total: Math.round(agreed.unit_price * l.qty * 100) / 100 });
      }
    }
    if (itemsChanged) {
      await c.query('delete from order_items where order_id = $1', [order.id]);
      for (const l of lines) {
        await c.query(
          `insert into order_items (order_id, product_id, sku, product_name, size, quantity, unit_price, line_total)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [order.id, l.prod.id, l.prod.sku, l.prod.name, l.size, l.qty, l.unit, l.total],
        );
      }
    }
    const cols = Object.keys(details);
    if (cols.length) {
      await c.query(`update orders set ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`, [order.id, ...cols.map((k) => details[k])]);
    }
    if (input.notes) await c.query('update orders set notes = $2 where id = $1', [order.id, String(input.notes).slice(0, 1000)]);
    if (input.order_type && input.order_type !== order.order_type) {
      await c.query('update orders set order_type = $2 where id = $1', [order.id, orderType]);
    }

    // Amounts: product price paid in cash on delivery, delivery charge paid in advance.
    const items = (await c.query('select * from order_items where order_id = $1 order by id', [order.id])).rows;
    const subtotal = items.reduce((s, i) => s + Number(i.line_total), 0);
    const keepTerms = order.terms_sent_at && !itemsChanged;
    const advance = keepTerms || paid ? Number(order.advance_amount) : deliveryCharge(settings, countPairs(items), orderType);
    // Bundle offer: fixed once the payment terms went out, recalculated whenever the items change.
    let bundle = { discount: Number(order.bundle_discount) || 0, percent: order.bundle_percent === null ? null : Number(order.bundle_percent) };
    if (!keepTerms && !(byTeam && !itemsChanged)) {
      const priced = (await c.query(
        `select oi.unit_price, oi.quantity, p.purchase_price, p.price as "stockPrice", o.order_type from order_items oi
           join orders o on o.id = oi.order_id left join products p on p.id = oi.product_id where oi.order_id = $1`,
        [order.id],
      )).rows;
      const retail = priced.some((r) => r.order_type === 'wholesale') ? [] : priced;
      if (byTeam) bundle = bundleFor(retail, settings);
      else {
        const offer = bundleOffer(retail, settings);
        bundle = { discount: offer.discount, percent: offer.discount ? offer.percent : null };
      }
    }
    await c.query(
      `update orders set subtotal = $2::numeric, bundle_discount = $4::numeric, bundle_percent = $5,
              cod_amount = $2::numeric - $4::numeric, advance_amount = $3::numeric, delivery_charge = $3::numeric,
              total = $2::numeric - $4::numeric + $3::numeric where id = $1`,
      [order.id, subtotal, advance, bundle.discount, bundle.percent],
    );
    // The payment the team will check follows the order, also when the screenshot comes before the new terms are accepted.
    if (!paid) {
      await c.query(
        `update payments set expected_amount = $2::numeric, account_snapshot = jsonb_set(account_snapshot, '{amount}', to_jsonb($2::numeric))
          where order_id = $1 and status in ('awaiting_proof', 'rejected') and expected_amount <> $2::numeric`,
        [order.id, advance],
      );
    }
    order = (await c.query('select * from orders where id = $1', [order.id])).rows[0];

    // Status: computed while the order is still being put together; after payment it never goes back,
    // but any change makes the summary out of date (a fresh one must be approved).
    const changed = itemsChanged || cols.some((k) => String(before[k] ?? '') !== String(details[k] ?? ''));
    if (DRAFT_STATUSES.includes(order.status)) {
      const next = draftStatus(order, items);
      if (itemsChanged && order.terms_sent_at) {
        // New product or price: the customer must see and accept the new payment terms.
        await c.query('update orders set terms_sent_at = null, terms_accepted_at = null where id = $1', [order.id]);
      }
      if (next !== order.status) await setStatus(c, order, next, createdBy, itemsChanged ? 'Items updated' : 'Details updated');
    } else if (SUMMARY_STATUSES.includes(order.status) && changed) {
      await setStatus(c, order, 'payment_verified', createdBy, 'Customer changed order details; a new summary is needed',
        ', changes_requested_at = now()');
    }

    // Keep the CRM profile in sync with what the customer gave us.
    await c.query(
      `update customers set name = coalesce($2, name), city = coalesce($3, city), address = coalesce($4, address),
              province = coalesce($5, province), postal_code = coalesce($6, postal_code),
              customer_type = case when customer_type = 'unknown' then $7 else customer_type end where id = $1`,
      [customer.id, details.customer_name || null, details.city || null, details.address || null, details.province || null,
        details.postal_code || null, orderType],
    );
    if (items.length) {
      await c.query(`update conversations set context = context || $2::jsonb where id = $1`, [conversation.id, JSON.stringify({
        selected_product: { sku: items[0].sku, name: items[0].product_name, size: items[0].size, order_number: order.order_number },
      })]);
    }
    const saved = await getOrderWithClient(c, order.id);
    return {
      order: saved,
      created,
      missing: missingDetails(saved),
      problems,
      itemsChanged,
      becameReady: saved.status === 'payment_pending' && !saved.terms_sent_at,
    };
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
  order.payment = await one(
    `select p.*, va.name as verified_by_name, ra.name as rejected_by_name
       from payments p left join admin_users va on va.id = p.verified_by left join admin_users ra on ra.id = p.rejected_by
      where p.order_id = $1`,
    [id],
  );
  order.proofs = await many(
    `select id, message_id, mime_type, bytes, sha256, extracted, status, duplicate_of_order_id, purged_at, created_at,
            (image is not null) as has_image,
            (select order_number from orders d where d.id = pp.duplicate_of_order_id) as duplicate_of_order_number
       from payment_proofs pp where order_id = $1 order by created_at, id`,
    [id],
  );
  order.payment_events = await many('select * from payment_events where order_id = $1 order by created_at, id', [id]);
  return order;
}

export async function getOrderByNumber(orderNumber) {
  const o = await one('select id from orders where upper(order_number) = upper($1)', [String(orderNumber || '').trim()]);
  return o ? getOrder(o.id) : null;
}

/** The order this chat is working on (anything not yet confirmed or cancelled), newest first. */
export async function getActiveOrder(conversationId) {
  const o = await one(
    `select id from orders where conversation_id = $1 and status = any($2) order by created_at desc limit 1`,
    [conversationId, PRE_CONFIRM_STATUSES],
  );
  return o ? getOrder(o.id) : null;
}

/** Kept for older callers: the order still being put together in this chat. */
export async function getPendingDraft(conversationId) {
  return getActiveOrder(conversationId);
}

export async function markTermsSent(orderId) {
  await query('update orders set terms_sent_at = now(), terms_accepted_at = null where id = $1', [orderId]);
}

export async function markTermsAccepted(orderId, by) {
  const r = await one(
    `update orders set terms_accepted_at = now() where id = $1 and status = 'payment_pending' and terms_sent_at is not null
      returning id`,
    [orderId],
  );
  if (r) await query('insert into order_status_history (order_id, from_status, to_status, changed_by, note) values ($1, $2, $2, $3, $4)', [
    orderId, 'payment_pending', by, 'Customer accepted the payment terms',
  ]);
  return Boolean(r);
}

export async function markPaymentDetailsSent(orderId) {
  await query('update orders set payment_details_sent_at = now() where id = $1', [orderId]);
}

/** Can this order be summarised to the customer right now? Returns a reason when not. */
export async function summaryBlocker(orderId) {
  const order = await getOrder(orderId);
  if (!order) return { reason: 'Order not found' };
  if (!['payment_verified', ...SUMMARY_STATUSES].includes(order.status)) {
    return { order, reason: `Order is ${ORDER_STATUS_LABELS[order.status]}: the summary is only sent after the advance payment is verified` };
  }
  if (order.payment_method === 'cod_advance' && (order.payment?.status !== 'verified' || order.payment_status !== 'paid')) {
    return { order, reason: 'The advance payment has not been verified by the team' };
  }
  const missing = missingDetails(order);
  if (missing.length) return { order, reason: `Missing details: ${missing.join(', ')}` };
  for (const it of order.items) {
    const p = await one('select quantity, active from products where id = $1', [it.product_id]);
    if (!p || !p.active || p.quantity < it.quantity) return { order, reason: `${it.sku} is no longer in stock`, code: 'out_of_stock' };
  }
  return { order, reason: null };
}

export async function markSummarySent(orderId, { waMessageId, version, by = 'system' }) {
  await tx(async (c) => {
    const { rows } = await c.query('select * from orders where id = $1 for update', [orderId]);
    const order = rows[0];
    await setStatus(c, order, 'summary_sent', by, `Order summary v${version} sent`,
      ', summary_sent_at = now(), summary_version = $3, summary_wa_message_id = $4, summary_due = false', [version, waMessageId || null]);
  });
}

/** WhatsApp reported the summary as delivered/read: the order is now waiting for the customer's approval. */
export async function onSummaryDelivered(waMessageId) {
  if (!waMessageId) return null;
  return tx(async (c) => {
    const { rows } = await c.query(`select * from orders where summary_wa_message_id = $1 and status = 'summary_sent' for update`, [waMessageId]);
    if (!rows[0]) return null;
    await setStatus(c, rows[0], 'awaiting_approval', 'system', 'Summary delivered to the customer');
    return rows[0].id;
  });
}

/**
 * The customer approved the order summary (button tap or typed confirmation).
 * Reserves stock atomically and confirms. version: the summary version the approval refers to.
 * channel 'admin': the team writes down what the customer said on the phone. Only for an order the team wrote itself.
 */
export async function approveOrder(orderId, { version, channel, by = 'customer', note }) {
  await tx(async (c) => {
    const { rows } = await c.query('select * from orders where id = $1 for update', [orderId]);
    const order = rows[0];
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.status === 'confirmed' || DISPATCH_STATUSES.includes(order.status)) {
      throw new OrderError(`Order ${order.order_number} is already confirmed`, 'already_confirmed');
    }
    const byTeam = channel === 'admin';
    if (byTeam && order.created_by !== 'admin') {
      throw new OrderError('This order came from the chat: only the customer can confirm it, with the button on the summary', 'customer_only');
    }
    if (byTeam && order.status !== 'payment_verified' && !SUMMARY_STATUSES.includes(order.status)) {
      throw new OrderError('Verify the advance payment first', 'payment_not_verified');
    }
    if (!byTeam && !SUMMARY_STATUSES.includes(order.status)) {
      throw new OrderError(`Order ${order.order_number} has no order summary waiting for approval`, 'no_summary');
    }
    if (version != null && Number(version) !== Number(order.summary_version)) {
      throw new OrderError('This order summary is out of date', 'stale_summary');
    }
    const pay = await c.query(`select status from payments where order_id = $1`, [orderId]);
    if (order.payment_method === 'cod_advance' && (pay.rows[0]?.status !== 'verified' || order.payment_status !== 'paid')) {
      throw new OrderError('The advance payment has not been verified', 'payment_not_verified');
    }
    const gone = await takeStock(c, order, by);
    if (gone) throw new OrderError(`${gone.sku} (${gone.product_name}) is no longer in stock`, 'out_of_stock');
    await setStatus(c, order, 'confirmed', by, byTeam ? `Customer agreed, written down by the team: ${note}` : `Approved by the customer (${channel})`,
      ', stock_deducted = true, approved_at = now(), approval_channel = $3', [channel]);
  });
  return getOrder(orderId);
}

/** The customer tapped CHANGE DETAILS on the summary: back to "payment verified" until a new summary is sent. */
export async function requestChanges(orderId, { version, by = 'customer' }) {
  return tx(async (c) => {
    const { rows } = await c.query('select * from orders where id = $1 for update', [orderId]);
    const order = rows[0];
    if (!order) throw new HttpError(404, 'Order not found');
    if (!SUMMARY_STATUSES.includes(order.status)) throw new OrderError('This order can no longer be changed in chat', 'order_locked');
    if (version != null && Number(version) !== Number(order.summary_version)) throw new OrderError('This order summary is out of date', 'stale_summary');
    await setStatus(c, order, 'payment_verified', by, 'Customer asked to change details', ', changes_requested_at = now()');
    return true;
  });
}

/**
 * Admin status change (dispatch steps and cancellations). Cancelling or returning a confirmed order puts
 * the stock back.
 */
export async function changeOrderStatus(orderId, toStatus, { by, note, courier, trackingNumber } = {}) {
  if (!(toStatus in ADMIN_TRANSITIONS)) throw new OrderError(`Unknown status ${toStatus}`, 'bad_status');
  await tx(async (c) => {
    const { rows } = await c.query('select * from orders where id = $1 for update', [orderId]);
    const order = rows[0];
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.status === toStatus) return;
    const allowed = [...(ADMIN_TRANSITIONS[order.status] || []),
      ...(order.payment_method !== 'cod_advance' ? LEGACY_TRANSITIONS[order.status] || [] : [])];
    if (!allowed.includes(toStatus)) {
      throw new OrderError(`Cannot change order from ${ORDER_STATUS_LABELS[order.status]} to ${ORDER_STATUS_LABELS[toStatus]}`, 'bad_transition');
    }
    let deducted = order.stock_deducted;
    if (toStatus === 'confirmed' && !deducted) {
      const gone = await takeStock(c, order, by || 'admin');
      if (gone) throw new OrderError(`${gone.sku} (${gone.product_name}) is no longer in stock`, 'out_of_stock');
      deducted = true;
    }
    if ((toStatus === 'cancelled' || toStatus === 'returned') && deducted) {
      await returnStock(c, order, toStatus === 'returned' ? 'order_returned' : 'order_cancelled', by || 'admin');
      deducted = false;
    }
    await setStatus(c, order, toStatus, by || 'admin', note,
      ', stock_deducted = $3, courier = coalesce($4, courier), tracking_number = coalesce($5, tracking_number)',
      [deducted, courier || null, trackingNumber || null]);
  });
  return getOrder(orderId);
}

/** Customer cancelled before paying (only orders still being put together). */
export async function cancelDraft(orderId, { by = 'customer', note } = {}) {
  return tx(async (c) => {
    const { rows } = await c.query('select * from orders where id = $1 for update', [orderId]);
    const order = rows[0];
    if (!order) throw new HttpError(404, 'Order not found');
    if (!DRAFT_STATUSES.includes(order.status)) {
      throw new OrderError('Only orders that are not yet paid can be cancelled in chat', 'order_locked');
    }
    const pay = await c.query(`select status from payments where order_id = $1`, [orderId]);
    if (pay.rows[0] && ['submitted', 'verified'].includes(pay.rows[0].status)) {
      throw new OrderError('A payment was already sent for this order; the team must handle the cancellation', 'payment_submitted');
    }
    await setStatus(c, order, 'cancelled', by, note || 'Cancelled before payment');
    return true;
  });
}

/** Legacy manual payment status (orders from before the advance-payment workflow, and refunds). */
export async function setPaymentStatus(orderId, paymentStatus, { adminId, by }) {
  if (!['unpaid', 'awaiting_verification', 'paid', 'refunded'].includes(paymentStatus)) {
    throw new OrderError('Invalid payment status', 'bad_payment_status');
  }
  if (paymentStatus === 'paid' && !adminId) throw new OrderError('Only an admin can verify a payment as paid', 'not_allowed');
  const current = await one('select payment_method, payment_status from orders where id = $1', [orderId]);
  if (!current) throw new HttpError(404, 'Order not found');
  if (current.payment_method === 'cod_advance' && paymentStatus !== 'refunded') {
    throw new OrderError('Advance payments are verified or rejected from the payment panel (with the transaction ID)', 'use_payment_panel');
  }
  if (paymentStatus === 'refunded' && !['paid', 'refunded'].includes(current.payment_status)) {
    throw new OrderError('Only a paid order can be marked refunded', 'not_paid');
  }
  await one(
    `update orders set payment_status = $2, paid_verified_by = case when $2 = 'paid' then $3::bigint else paid_verified_by end
      where id = $1 returning id`,
    [orderId, paymentStatus, adminId || null],
  );
  await query('insert into order_status_history (order_id, from_status, to_status, changed_by, note) values ($1, null, $2, $3, $4)', [
    orderId, `payment:${paymentStatus}`, by || 'admin', null,
  ]);
  if (paymentStatus === 'refunded') {
    await query(`insert into payment_events (payment_id, order_id, event, actor, detail)
                 select p.id, $1, 'refunded', $2, '{}' from payments p where p.order_id = $1`, [orderId, by || 'admin']);
  }
  return getOrder(orderId);
}

/** Admin edits (courier, tracking, notes, delivery details). Delivery details are validated like in chat. */
export async function updateOrderDetails(orderId, data) {
  const order = await one('select * from orders where id = $1', [orderId]);
  if (!order) throw new HttpError(404, 'Order not found');
  const set = {};
  for (const k of ['notes', 'courier', 'tracking_number']) if (data[k] !== undefined) set[k] = data[k] === '' ? null : data[k];
  const city = data.city !== undefined ? data.city : order.city;
  const checks = {
    customer_name: () => validateName(data.customer_name),
    phone: () => validateMobile(data.phone),
    whatsapp_number: () => validateWhatsApp(data.whatsapp_number),
    city: () => validateCity(data.city),
    address: () => validateAddress(data.address, city),
    province: () => validateProvince(data.province, city),
    postal_code: () => validatePostalCode(data.postal_code),
  };
  for (const [k, check] of Object.entries(checks)) {
    if (data[k] === undefined) continue;
    const r = check();
    if (!r.ok) throw new OrderError(`${k.replace(/_/g, ' ')}: ${r.error === 'missing' ? 'required' : r.error}`, `invalid_${k}`);
    set[k] = r.value;
  }
  if (data.delivery_charge !== undefined && order.payment_method !== 'cod_advance') {
    set.delivery_charge = data.delivery_charge === null || data.delivery_charge === '' ? null : Number(data.delivery_charge);
  }
  const cols = Object.keys(set);
  if (!cols.length) return getOrder(orderId);
  await tx(async (c) => {
    await c.query(
      `update orders set ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}
              ${cols.includes('delivery_charge') ? ', total = subtotal - bundle_discount + coalesce(delivery_charge, 0)' : ''} where id = $1`,
      [orderId, ...cols.map((k) => (k === 'phone' ? normalizePhone(set[k]) : set[k]))],
    );
    // Changing delivery details after the summary went out: the customer must approve a fresh summary.
    const deliveryChanged = cols.some((k) => ['customer_name', 'phone', 'address', 'city', 'province', 'postal_code'].includes(k));
    if (deliveryChanged && SUMMARY_STATUSES.includes(order.status)) {
      await setStatus(c, order, 'payment_verified', 'admin', 'Details changed by the team; a new summary is needed', ', changes_requested_at = now()');
    }
  });
  return getOrder(orderId);
}

export async function listOrders({ status, statuses, q, customerId, accounts = null, limit = 50, offset = 0 }) {
  const where = [accountSql(accounts, 'o.account_id')];
  const params = [];
  const p = (v) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (status) where.push(`o.status = ${p(status)}`);
  if (statuses?.length) where.push(`o.status = any(${p(statuses)})`);
  if (customerId) where.push(`o.customer_id = ${p(customerId)}`);
  if (q) {
    where.push(`(lower(coalesce(o.order_number, '') || ' ' || coalesce(o.customer_name, '') || ' ' || coalesce(o.phone, '') || ' ' ||
      coalesce(o.city, '') || ' ' || coalesce(pay.transaction_ref, '')) like ${p(`%${q.toLowerCase()}%`)})`);
  }
  const rows = await many(
    `select o.*, (select json_agg(json_build_object('sku', i.sku, 'product_name', i.product_name, 'size', i.size, 'quantity', i.quantity))
                    from order_items i where i.order_id = o.id) as items,
            pay.status as advance_status, pay.transaction_ref,
            (select count(*)::int from payment_proofs pp where pp.order_id = o.id) as proof_count,
            c.wa_id, c.profile_name,
            count(*) over() as total_count
       from orders o left join payments pay on pay.order_id = o.id left join customers c on c.id = o.customer_id
       where ${where.join(' and ')}
      order by o.created_at desc limit ${Math.min(Number(limit) || 50, 200)} offset ${Math.max(Number(offset) || 0, 0)}`,
    params,
  );
  return { items: rows.map(({ total_count, ...r }) => r), total: rows[0]?.total_count ?? 0 };
}

export async function orderCounts({ accounts = null } = {}) {
  const rows = await many(`select status, count(*)::int as count from orders where ${accountSql(accounts, 'account_id')} group by status`);
  return Object.fromEntries(rows.map((r) => [r.status, r.count]));
}

/** Cancel chat orders that never got paid and went quiet (no customer message for `days`). The team ends its own orders. */
export async function cancelAbandonedOrders(days) {
  const rows = await many(
    `select o.id from orders o join conversations cv on cv.id = o.conversation_id
      where o.status = any($1) and o.payment_status = 'unpaid' and o.created_by <> 'admin' and o.status_changed_at < now() - make_interval(days => $2)
        and coalesce(cv.last_inbound_at, o.created_at) < now() - make_interval(days => $2)
        and not exists (select 1 from payments p where p.order_id = o.id and p.status in ('submitted', 'verified'))`,
    [DRAFT_STATUSES, Math.max(1, Number(days) || 3)],
  );
  for (const r of rows) await cancelDraft(r.id, { by: 'system', note: `No reply for ${days} days` }).catch(() => {});
  return rows.length;
}
