/** The switches of the customer shop (dashboard: Online shop → Features) and the rules of the REVIVE Club. */
import { z } from 'zod';
import { one } from '../db/pool.js';

const on = z.boolean().default(true);
const whole = (min, max, d) => z.number().int().min(min).max(max).default(d);
export const LEVELS = ['Explorer', 'Trendsetter', 'Insider', 'REVIVE Elite'];

const schema = z.object({
  statistics: on, // counting what customers look at
  stylist: on,
  stylist_daily: whole(0, 400, 60), // AI answers a day. The free AI quota is shared with the WhatsApp agent
  photo_search: on,
  quiz: on,
  battle: on,
  reviews: on,
  login: on, // log in with WhatsApp and see one's own orders
  alerts: on,
  earlier_price: on,
  // The club gives away money, so it starts only when the owner has set its values.
  club: z.boolean().default(false),
  points_per_1000: whole(1, 1000, 10), // points for PKR 1,000 of shoes that were delivered
  points_months: whole(1, 60, 12),
  referral_points: whole(0, 10_000, 0),
  level_points: z.array(z.number().int().min(1).max(10_000_000)).length(3).default([100, 300, 700])
    .refine((l) => l[0] < l[1] && l[1] < l[2], 'every level needs more points than the one before'),
}).strict();
/** Changing these gives customers money, so it needs the permission for prices. */
export const CLUB_KEYS = ['club', 'points_per_1000', 'points_months', 'referral_points', 'level_points'];

const CACHE_MS = 30_000;
let cache = null;
let cacheAt = 0;
export function forgetFeatures() { cache = null; }

export async function getFeatures({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cacheAt < CACHE_MS) return cache;
  const row = await one('select settings from shop_features where id');
  const read = schema.safeParse(row?.settings || {});
  cache = read.success ? read.data : schema.parse({});
  cacheAt = Date.now();
  return cache;
}

export async function saveFeatures(input, by) {
  const settings = schema.parse(input);
  await one(
    `insert into shop_features (id, settings, updated_by) values (true, $1, $2)
     on conflict (id) do update set settings = excluded.settings, updated_by = excluded.updated_by, updated_at = now() returning id`,
    [JSON.stringify(settings), by],
  );
  forgetFeatures();
  return settings;
}

export const levels = (f) => LEVELS.map((name, i) => ({ name, from: i ? f.level_points[i - 1] : 0 }));

/** What the shop may know. */
export function publicFeatures(f) {
  const { statistics, stylist, photo_search, quiz, battle, reviews, login, alerts } = f;
  return {
    statistics, stylist, photo_search, quiz, battle, reviews, login, alerts,
    club: f.club && login ? { per_1000: f.points_per_1000, months: f.points_months, referral: f.referral_points, levels: levels(f) } : null,
  };
}
