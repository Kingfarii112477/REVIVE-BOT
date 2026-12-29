/** What people react to. Only numbers Meta gave are used; with too few of them there is no advice. */
import { many } from '../../db/pool.js';

const DAYS = 90;
const MIN_POSTS = 6;
const MIN_GROUP = 3;

/** Reactions per post: a comment, a save or a share is worth more than a like. */
async function measured(now) {
  return many(
    `select x.kind, p.brand, x.points from (
       select a.id, a.kind, a.product_ids, avg(coalesce(t.likes, 0) + 2 * coalesce(t.comments, 0) + 2 * coalesce(t.saves, 0) + 3 * coalesce(t.shares, 0))::float as points
         from autopilot_posts a join autopilot_targets t on t.post_id = a.id
        where t.status = 'published' and t.likes is not null and t.published_at between $1::timestamptz - make_interval(days => $2) and $1::timestamptz
        group by a.id) x
     left join products p on p.id = x.product_ids[1] and cardinality(x.product_ids) = 1`, [now, DAYS]);
}

function groups(posts, key) {
  const all = posts.reduce((s, p) => s + p.points, 0) / posts.length;
  if (posts.length < MIN_POSTS || !all) return new Map();
  const by = new Map();
  for (const p of posts) if (p[key]) by.set(p[key], [...(by.get(p[key]) || []), p.points]);
  return new Map([...by].filter(([, l]) => l.length >= MIN_GROUP).map(([k, l]) => [k, l.reduce((a, b) => a + b, 0) / l.length / all]));
}

/** brand → 1.8 means its posts get 1.8 times the usual reactions. */
export async function brandScores(now) {
  const posts = await measured(now);
  return posts.length ? groups(posts, 'brand') : new Map();
}

const KIND = { product: 'single pairs', engagement: 'A or B questions', campaign: 'collections', reel: 'reels' };

export async function advice(now) {
  const posts = await measured(now);
  if (posts.length < MIN_POSTS) return `Not enough posts with numbers yet (${posts.length} of ${MIN_POSTS}).`;
  const best = (key) => [...groups(posts, key)].sort((a, b) => b[1] - a[1])[0];
  const names = { brand: (b) => `Posts with ${b}`, kind: (k) => `Posts of the kind "${KIND[k]}"` };
  const found = Object.keys(names).map((key) => [key, best(key)]).filter(([, b]) => b && b[1] >= 1.2)
    .map(([key, [value, times]]) => `${names[key](value)} get ${times.toFixed(1)} times the usual reactions.`);
  return found.join(' ') || 'No brand or kind of post stands out yet.';
}
