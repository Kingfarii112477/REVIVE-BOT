/** Sneaker Battle: every day a new set of two real pairs each, and one vote per phone. Only real votes are ever shown. */
import crypto from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { many, one, query, tx } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { pkDay } from './shopEvents.js';

const A_DAY = 5;
const PER_NET = 20; // votes for one battle from one connection. Mobile internet shares an address between many people
const MIN_VOTES = 10; // before a pair is in the ranking
const code = (v) => crypto.createHmac('sha256', config.jwtSecret).update(`shop-vote:${v}`).digest('hex').slice(0, 32);
const face = (p) => ({ sku: p.sku, name: p.name, image: p.images[0], price: p.price });

/** Two pairs that can be compared: for the same people, and not one at double the price of the other. */
const fits = (a, b) => (a.gender === b.gender || [a.gender, b.gender].some((g) => !g || g === 'unisex'))
  && (a.price == null || b.price == null || Math.max(a.price, b.price) <= Math.min(a.price, b.price) * 1.6);

export function makePairs(products, { used = new Set(), count = A_DAY, random = Math.random } = {}) {
  const mixed = products.map((p) => [used.has(p.sku) ? 1 + random() : random(), p]).sort((x, y) => x[0] - y[0]).map(([, p]) => p);
  const out = [];
  while (out.length < count && mixed.length > 1) {
    const a = mixed.shift();
    const at = [(b) => fits(a, b) && b.brand !== a.brand, (b) => fits(a, b)].map((ok) => mixed.findIndex(ok)).find((i) => i >= 0);
    if (at === undefined) continue;
    out.push([a, mixed.splice(at, 1)[0]]);
  }
  return out;
}

async function today(products) {
  const day = pkDay();
  const list = () => many('select id, place, a, b from shop_battles where day = $1 and not hidden order by place', [day]);
  const have = await one('select count(*)::int as n from shop_battles where day = $1', [day]);
  if (!have.n) {
    const used = new Set((await many(`select a->>'sku' as a, b->>'sku' as b from shop_battles where day > $1::date - 4`, [day])).flatMap((r) => [r.a, r.b]));
    for (const [i, [a, b]] of makePairs(products, { used }).entries()) {
      // Another copy of the app may be doing the same: the first one wins each place.
      await query('insert into shop_battles (day, place, a, b) values ($1, $2, $3, $4) on conflict do nothing', [day, i + 1, JSON.stringify(face(a)), JSON.stringify(face(b))]);
    }
  }
  return list();
}

export async function battlePage(products) {
  const battles = await today(products);
  const day = pkDay();
  const past = await many(
    `select id, to_char(day, 'YYYY-MM-DD') as day, a, b, votes_a, votes_b from shop_battles
      where day < $1 and day >= $1::date - 7 and not hidden and votes_a + votes_b > 0 order by day desc, place limit 30`, [day]);
  const ranking = await many(
    `select p->>'sku' as sku, (array_agg(p order by day desc))[1] as pair, sum(mine)::int as votes, sum(total)::int as total, round(100.0 * sum(mine) / sum(total))::int as share
       from (select day, a as p, votes_a as mine, votes_a + votes_b as total from shop_battles where not hidden and day < $1 and day > $1::date - 90
             union all select day, b, votes_b, votes_a + votes_b from shop_battles where not hidden and day < $1 and day > $1::date - 90) x
      group by p->>'sku' having sum(total) >= $2 order by share desc, votes desc limit 10`, [day, MIN_VOTES]);
  return { day, battles: battles.map(({ id, a, b }) => ({ id, a, b })), past, ranking: ranking.map(({ pair, votes, total, share }) => ({ ...pair, votes, total, share })) };
}

const voteSchema = z.object({ battle: z.coerce.number().int().positive(), choice: z.enum(['a', 'b']), voter: z.string().min(8).max(80) });
export async function vote(input, ip) {
  const v = voteSchema.parse(input);
  const voter = code(v.voter);
  const net = code(`${pkDay()}:${ip}`);
  return tx(async (c) => {
    // The day before still counts: a page may be open over midnight.
    const { rows: [b] } = await c.query('select id from shop_battles where id = $1 and not hidden and day >= $2::date - 1 for update', [v.battle, pkDay()]);
    if (!b) throw new HttpError(404, 'This battle is over');
    const { rows: [mine] } = await c.query('select choice from shop_votes where battle_id = $1 and voter = $2', [b.id, voter]);
    if (!mine) {
      const { rows: [n] } = await c.query('select count(*)::int as n from shop_votes where battle_id = $1 and net = $2', [b.id, net]);
      if (n.n >= PER_NET) throw new HttpError(429, 'Too many votes from this internet connection');
      await c.query('insert into shop_votes (battle_id, voter, net, choice) values ($1, $2, $3, $4)', [b.id, voter, net, v.choice]);
      await c.query(`update shop_battles set votes_${v.choice} = votes_${v.choice} + 1 where id = $1`, [b.id]);
    }
    const { rows: [r] } = await c.query('select votes_a as a, votes_b as b from shop_battles where id = $1', [b.id]);
    return { ...r, choice: mine?.choice || v.choice };
  });
}

// ---------------------------------------------------------------- dashboard
export const listBattles = () => many(
  `select id, to_char(day, 'YYYY-MM-DD') as day, place, a, b, votes_a, votes_b, hidden from shop_battles where day > $1::date - 14 order by day desc, place`, [pkDay()]);

export async function changeBattle(id, input) {
  const { hidden, reset } = z.object({ hidden: z.boolean().optional(), reset: z.literal(true).optional() }).strict().parse(input);
  const row = await tx(async (c) => {
    if (reset) {
      await c.query('delete from shop_votes where battle_id = $1', [id]);
      await c.query('update shop_battles set votes_a = 0, votes_b = 0 where id = $1', [id]);
    }
    return (await c.query('update shop_battles set hidden = coalesce($2, hidden) where id = $1 returning id, hidden, votes_a, votes_b', [id, hidden ?? null])).rows[0];
  });
  if (!row) throw new HttpError(404, 'Battle not found');
  return row;
}
