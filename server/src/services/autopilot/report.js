/** Numbers of the posts and the daily report. What Meta does not give is null, never a guess. */
import { many, one, query } from '../../db/pool.js';
import { logger } from '../../lib/logger.js';
import { open } from '../../lib/secretBox.js';
import { addDays } from '../ads/settings.js';
import { notifyAdmin } from '../notifications.js';
import { advice } from './learn.js';
import { followers, numbers } from './platforms.js';
import { moment, today } from './settings.js';

async function measure(accounts, now) {
  const day = today(now);
  for (const a of accounts) {
    const token = open((await one('select token_encrypted from social_accounts where id = $1', [a.id])).token_encrypted);
    const count = await followers(a, token).catch((err) => { logger.warn('autopilot: no follower count', { platform: a.platform, error: err.message }); return null; });
    if (count !== null) {
      await query('insert into social_followers (account_id, day, followers) values ($1, $2, $3) on conflict (account_id, day) do update set followers = excluded.followers', [a.id, day, count]);
    }
    const posts = await many(
      `select id, external_id from autopilot_targets where account_id = $1 and status = 'published' and external_id is not null and published_at > $2::timestamptz - interval '30 days'
        order by published_at desc limit 60`, [a.id, now]);
    for (const t of posts) {
      try {
        const n = await numbers(a.platform, t.external_id, token);
        await query('update autopilot_targets set reach = $2, likes = $3, comments = $4, shares = $5, saves = $6, measured_at = $7 where id = $1',
          [t.id, n.reach, n.likes, n.comments, n.shares, n.saves, now]);
      } catch (err) {
        logger.warn('autopilot: no numbers for a post', { platform: a.platform, error: err.message });
      }
    }
  }
}

async function build(accounts, now) {
  const day = today(now);
  const [from, to] = [moment(day, '00:00'), moment(addDays(day, 1), '00:00')];
  const posts = await one(
    `select count(*) filter (where status in ('published', 'partly'))::int as published, count(*) filter (where status in ('failed', 'partly'))::int as failed,
            count(*) filter (where status = 'cancelled')::int as cancelled from autopilot_posts where publish_at >= $1 and publish_at < $2`, [from, to]);
  const comments = await one(
    `select count(*)::int as received, count(*) filter (where status = 'replied')::int as answered,
            (select count(*)::int from social_comments where status = 'review') as waiting from social_comments where commented_at >= $1 and commented_at < $2`, [from, to]);
  const week = await one(
    `select count(distinct post_id)::int as posts, sum(reach)::int as reach, sum(likes)::int as likes, sum(comments)::int as comments, sum(shares)::int as shares, sum(saves)::int as saves
       from autopilot_targets where status = 'published' and published_at > $1::timestamptz - interval '7 days' and published_at <= $1`, [now]);
  const best = await one(
    `select a.id::int as id, a.kind, left(a.hook, 120) as hook, max(t.permalink) as permalink, sum(coalesce(t.likes, 0))::int as likes, sum(coalesce(t.comments, 0))::int as comments
       from autopilot_posts a join autopilot_targets t on t.post_id = a.id
      where t.status = 'published' and t.likes is not null and t.published_at > $1::timestamptz - interval '7 days' and t.published_at <= $1
      group by a.id order by sum(coalesce(t.likes, 0) + 2 * coalesce(t.comments, 0) + 2 * coalesce(t.saves, 0) + 3 * coalesce(t.shares, 0)) desc, a.id desc limit 1`, [now]);
  const people = {};
  for (const a of accounts) {
    const count = async (d) => (await one('select followers from social_followers where account_id = $1 and day <= $2 order by day desc limit 1', [a.id, d]))?.followers ?? null;
    const [last, before] = [await count(day), await count(addDays(day, -7))];
    people[a.platform] = { now: last, change: last === null || before === null ? null : last - before };
  }
  return { ...posts, comments, week, best, followers: people, advice: await advice(now) };
}

const text = (b) => [
  `Posts today: ${b.published} published${b.failed ? `, ${b.failed} with a problem` : ''}.`,
  `Comments: ${b.comments.received} new, ${b.comments.answered} answered, ${b.comments.waiting} waiting for you.`,
  ...Object.entries(b.followers).map(([p, f]) => `${p === 'facebook' ? 'Facebook' : 'Instagram'} followers: ${f.now ?? 'unknown'}${f.change === null ? '' : ` (${f.change >= 0 ? '+' : ''}${f.change} in 7 days)`}.`),
  b.advice,
].join('\n');

/** Once a day, from the chosen time on. */
export async function dailyReport(settings, accounts, now) {
  const day = today(now);
  if (now < moment(day, settings.report_time) || await one('select 1 from autopilot_reports where day = $1', [day])) return false;
  await measure(accounts, now);
  const body = await build(accounts, now);
  const row = await one('insert into autopilot_reports (day, body) values ($1, $2) on conflict (day) do nothing returning day', [day, JSON.stringify(body)]);
  if (row) await notifyAdmin({ type: 'social_report', title: `Social media report of ${day}`, body: text(body) });
  return Boolean(row);
}
