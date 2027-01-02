/**
 * What customers look at in the shop, as counts per day. There is no row per person, no address and no device number,
 * and only counters can be changed from outside: a made-up number can never touch stock, prices or orders.
 */
import { z } from 'zod';
import { many, one, query } from '../db/pool.js';
import { getFeatures } from './shopFeatures.js';

/** A day in Pakistan (UTC+5, no summer time). */
export const pkDay = (at = Date.now()) => new Date(Number(at) + 5 * 3600_000).toISOString().slice(0, 10);

// Those with a pair: counted for that pair. The others: for the shop.
export const PAIR_EVENTS = ['product', 'video', 'wish', 'bag', 'order_sent', 'share', 'compare', 'story'];
export const SHOP_EVENTS = ['visit', 'app', 'checkout', 'order', 'stylist', 'photo', 'quiz', 'battle', 'size_help', 'outfit', 'alert', 'ai'];
const MAX_EACH = 5; // of one event for one pair in one visit
const body = z.object({
  events: z.array(z.object({ e: z.string().max(24), sku: z.string().max(60).nullish(), n: z.number().int().min(1).max(10_000).default(1) })).max(120).default([]),
  searches: z.array(z.object({ term: z.string().max(200), found: z.number().int().min(0).max(10_000) })).max(20).default([]),
});

/** A search word worth keeping: short, and not a phone number. */
const word = (t) => {
  const s = t.toLowerCase().replace(/\s+/g, ' ').trim();
  return s.length >= 2 && s.length <= 40 && !/\d{5}/.test(s.replace(/[\s-]/g, '')) && !/@/.test(s) ? s : null;
};

/** known: the product IDs the shop shows now; others are ignored. */
export async function recordEvents(input, known) {
  const { events, searches } = body.parse(input);
  if (!(await getFeatures()).statistics) return;
  const counts = new Map();
  for (const { e, sku, n } of events) {
    const pair = PAIR_EVENTS.includes(e);
    if (pair ? !known.has(sku) : !SHOP_EVENTS.includes(e) || e === 'ai') continue;
    const key = `${e}\n${pair ? sku : ''}`;
    counts.set(key, Math.min((counts.get(key) || 0) + n, MAX_EACH));
  }
  const day = pkDay();
  const rows = [...counts].map(([k, n]) => [...k.split('\n'), n]).sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1)); // one order for all visitors: no deadlock
  if (rows.length) {
    await query(
      `insert into shop_daily as d (day, event, sku, n) select $1, * from unnest($2::text[], $3::text[], $4::int[])
       on conflict (day, event, sku) do update set n = d.n + excluded.n`,
      [day, rows.map((r) => r[0]), rows.map((r) => r[1]), rows.map((r) => r[2])],
    );
  }
  const terms = new Map(searches.map((s) => [word(s.term), s.found]).filter(([t]) => t));
  if (terms.size) {
    const list = [...terms].sort((a, b) => (a[0] < b[0] ? -1 : 1));
    await query(
      `insert into shop_searches as s (day, term, n, empty) select $1, term, 1, (found = 0)::int from unnest($2::text[], $3::int[]) u(term, found)
       on conflict (day, term) do update set n = s.n + 1, empty = s.empty + excluded.empty`,
      [day, list.map((r) => r[0]), list.map((r) => r[1])],
    );
  }
}

/** Counts one and returns how many there are today. */
export async function countToday(event) {
  return (await one(
    `insert into shop_daily as d (day, event, sku, n) values ($1, $2, '', 1) on conflict (day, event, sku) do update set n = d.n + 1 returning n`, [pkDay(), event],
  )).n;
}

const WEIGHT = `case event when 'product' then 1 when 'video' then 1 when 'wish' then 3 when 'bag' then 5 when 'order_sent' then 8 else 0 end`;
const ENOUGH = { total: 60, pairs: 4, each: 8 };
/** Pairs customers looked at most in the last two weeks, or nothing while the numbers are too small to mean anything. */
export async function popularSkus(limit = 24) {
  const rows = await many(
    `select sku, sum(n * ${WEIGHT})::int as score from shop_daily where day > $1::date - 14 and sku <> '' group by sku having sum(n * ${WEIGHT}) >= $2 order by score desc, sku limit $3`,
    [pkDay(), ENOUGH.each, limit],
  );
  return rows.length >= ENOUGH.pairs && rows.reduce((n, r) => n + r.score, 0) >= ENOUGH.total ? rows.map((r) => r.sku) : [];
}
