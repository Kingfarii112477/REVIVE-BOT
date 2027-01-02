/**
 * The last look at the bag before WhatsApp opens: is every pair still there, in that size and at that price?
 * It reserves nothing and makes no order. The order is made in the chat, and only the team confirms it.
 */
import { z } from 'zod';
import { many } from '../db/pool.js';
import { joinThirds } from '../lib/sizes.js';
import { getSettings } from './settings.js';

const schema = z.object({
  items: z.array(z.object({
    sku: z.string().min(1).max(60), size: z.string().max(40).nullish(), price: z.number().min(0).nullish(), qty: z.number().int().min(1).max(20).default(1),
  })).min(1).max(30),
});
const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, '').replace(/^EUR?/, '');

export async function checkBag(input) {
  const { items } = schema.parse(input);
  const [rows, settings] = await Promise.all([
    many('select sku, price, sizes, quantity from products where active and not is_draft and is_retail and quantity > 0 and sku = any($1)', [items.map((i) => i.sku)]),
    getSettings(),
  ]);
  const stock = new Map(rows.map((r) => [r.sku, r]));
  const left = new Map(rows.map((r) => [r.sku, r.quantity]));
  const out = items.map(({ sku, size, price, qty }) => {
    const p = stock.get(sku);
    if (!p) return { sku, state: 'sold' };
    const now = p.price == null ? null : Number(p.price);
    left.set(sku, left.get(sku) - qty);
    let state = 'ok';
    if (size && p.sizes.length && !joinThirds(p.sizes).some((s) => norm(s) === norm(size))) state = 'size';
    else if (left.get(sku) < 0) state = 'less';
    else if ((price ?? null) !== now) state = 'price';
    return { sku, state, price: now, ...(state === 'less' ? { max: Math.max(0, left.get(sku) + qty) } : {}) };
  });
  const perPair = Number(settings.advance_delivery_charge) || 0;
  const pairs = items.reduce((n, i) => n + i.qty, 0);
  return {
    ok: out.every((i) => i.state === 'ok'), items: out, per_pair: perPair,
    totals: { pairs, shoes: out.reduce((n, i, k) => n + (i.price || 0) * items[k].qty, 0), delivery: perPair * pairs },
  };
}
