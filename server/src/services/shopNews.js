/**
 * What the Android app may tell a customer once a day: a saved pair got cheaper, or a new pair fits a saved search.
 * The phone sends what it saved, without a name, number or device ID, and nothing of it is kept here.
 */
import crypto from 'node:crypto';
import { z } from 'zod';
import { news, pkr } from '../../../netlify/public/shop/lib.js';

const sku = z.string().min(1).max(60);
const schema = z.object({
  wish: z.record(sku, z.number().positive().max(100_000_000)).default({}),
  searches: z.array(z.object({
    name: z.string().max(200),
    params: z.record(z.string().max(20), z.union([z.string().max(200), z.number(), z.boolean()])),
    seen: z.array(sku).max(1000).default([]),
  })).max(20).default([]),
});

export function newsFor(input, products) {
  const { wish, searches } = schema.parse(input);
  const found = news(products, {
    wish: Object.fromEntries(Object.entries(wish).map(([k, price]) => [k, { price }])),
    searches: searches.map((s, id) => ({ ...s, id })),
  });
  const cheaper = found.cheaper;
  const fresh = [...new Set(found.searches.flatMap((s) => s.skus))].map((k) => products.find((p) => p.sku === k));
  if (!cheaper.length && !fresh.length) return { title: null };
  const key = crypto.createHash('sha256').update([...cheaper.map((c) => `${c.sku}:${c.price}`), ...fresh.map((p) => p.sku)].sort().join('\n')).digest('hex').slice(0, 24);
  const names = (list) => list.slice(0, 3).map((p) => p.name).join(', ') + (list.length > 3 ? ` and ${list.length - 3} more` : '');
  const pairs = `${fresh.length} new pairs fit your saved searches`;
  if (cheaper.length) {
    const also = fresh.length ? `. ${fresh.length === 1 ? 'Also 1 new pair fits a saved search' : `Also ${pairs}`}` : '';
    return cheaper.length === 1
      ? { key, title: `${cheaper[0].name} is cheaper now`, text: `${pkr(cheaper[0].price)} instead of ${pkr(cheaper[0].was)}${also}` }
      : { key, title: `${cheaper.length} saved pairs are cheaper now`, text: names(cheaper) + also };
  }
  const search = searches[found.searches[0].id];
  return fresh.length === 1
    ? { key, title: 'New pair for you', text: `${fresh[0].name} fits your search "${search.name}"` }
    : { key, title: pairs, text: names(fresh) };
}
