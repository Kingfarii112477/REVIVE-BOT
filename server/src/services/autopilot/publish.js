/** Plans the posts of a day and publishes what is due: every post once per platform, whatever goes wrong on the way. */
import { many, one, query, tx } from '../../db/pool.js';
import { HttpError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { open } from '../../lib/secretBox.js';
import { notifyAdmin } from '../notifications.js';
import { choose, finished, loadProducts, writeHook } from './content.js';
import { findPost, isTemporary, toFacebook, toInstagram } from './platforms.js';
import { getAutopilot, moment, PLAN_TIME, today } from './settings.js';

const MAX_TRIES = 4;
const MINUTE = 60000;
const TOO_LATE_MS = 3 * 60 * MINUTE; // a planned post that is this late is dropped, so nothing piles up after a pause
const NAME = { facebook: 'Facebook', instagram: 'Instagram' };

export async function addPost({ slotKey = null, source, kind, products, video = null, hook, written_by, publishAt, accounts, by = null }) {
  return tx(async (client) => {
    const { rows: [post] } = await client.query(
      `insert into autopilot_posts (slot_key, source, kind, publish_at, product_ids, video_url, hook, written_by, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict (slot_key) do nothing returning *`,
      [slotKey, source, kind, publishAt, products.map((p) => p.id), video, hook, written_by, by]);
    if (post) for (const a of accounts) await client.query('insert into autopilot_targets (post_id, account_id, platform) values ($1, $2, $3)', [post.id, a.id, a.platform]);
    return post || null;
  });
}

/** From 9 in the morning: one post for every slot of today that is still ahead and has none yet. */
export async function planDay(settings, accounts, now) {
  const day = today(now);
  if (now < moment(day, PLAN_TIME)) return 0;
  let planned = 0;
  for (const slot of settings.slots) {
    const publishAt = moment(day, slot.time);
    const slotKey = `${day} ${slot.time}`;
    if (publishAt < now || await one('select 1 from autopilot_posts where slot_key = $1', [slotKey])) continue;
    const what = await choose(slot.kind, now);
    if (!what) break;
    const text = await writeHook({ ...what, language: settings.language });
    if (await addPost({ slotKey, source: 'autopilot', ...what, ...text, publishAt, accounts })) planned++;
  }
  return planned;
}

const cancel = (id, note) => query(`update autopilot_posts set status = 'cancelled', note = $2 where id = $1`, [id, note]);

/** Everything the post says and shows, fixed at its first attempt. Null when there is nothing to post any more. */
async function prepare(post, settings, now) {
  if (post.final) return post.final;
  let { hook } = post;
  let what;
  try {
    what = { kind: post.kind, products: await loadProducts(post.product_ids), video: post.video_url };
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    if (post.source === 'manual') {
      await query(`update autopilot_targets set status = 'failed', error = $2 where post_id = $1 and status = 'waiting'`, [post.id, err.message]);
      return null;
    }
    what = await choose(post.kind, now); // sold since the morning: another pair takes its place
    if (!what) {
      await cancel(post.id, 'No pair with a price, a size and a photo is in stock');
      return null;
    }
    const text = await writeHook({ ...what, language: settings.language });
    hook = text.hook;
    await query('update autopilot_posts set kind = $2, product_ids = $3, video_url = $4, hook = $5, written_by = $6 where id = $1',
      [post.id, what.kind, what.products.map((p) => p.id), what.video, text.hook, text.written_by]);
  }
  const final = await finished({ ...what, hook }, settings);
  if (final.video) {
    const res = await fetch(final.video, { method: 'HEAD', signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`The video cannot be loaded (${res.status})`);
  } else {
    // Loading them here first makes the resized copies ready for Meta and finds broken ones.
    const usable = await Promise.all(final.pictures.map((url) => fetch(url, { signal: AbortSignal.timeout(30000) })
      .then(async (r) => { await r.arrayBuffer(); return r.ok && /^image\//.test(r.headers.get('content-type') || ''); }).catch(() => false)));
    final.pictures = final.pictures.filter((_, i) => usable[i]);
    if (!final.pictures.length) throw new Error('None of the photos can be loaded');
  }
  await query('update autopilot_posts set final = $2 where id = $1', [post.id, JSON.stringify(final)]);
  return final;
}

async function done(target, account, post) {
  await query(`update autopilot_targets set status = 'published', external_id = $2, permalink = $3, error = null, published_at = $4 where id = $1`,
    [target.id, post.id, post.permalink, target.now]);
  // The import must not turn our own post into a draft product. No time: that would make it skip older posts of the owner.
  if (post.id) {
    await query(
      `insert into social_posts (account_id, platform, external_id, permalink, status, error, processed_at)
       values ($1, $2, $3, $4, 'skipped', 'Posted by the autopilot', now())
       on conflict (platform, external_id) do update set status = 'skipped', error = excluded.error where social_posts.status = 'pending'`,
      [account.id, target.platform, post.id, post.permalink]);
  }
}

async function send(target, post, settings, now) {
  // Only one process gets the post, and from here on it counts as "maybe sent".
  const mine = await one(
    `update autopilot_targets set status = 'sending', attempts = attempts + 1, started_at = $2 where id = $1 and status = 'waiting' returning *`, [target.id, now]);
  if (!mine) return;
  const triedBefore = Boolean(target.started_at);
  try {
    const account = await one('select * from social_accounts where id = $1', [mine.account_id]);
    if (!account) throw Object.assign(new HttpError(400, 'This account is no longer connected'));
    const token = open(account.token_encrypted);
    const final = post.final;
    const content = { caption: final[mine.platform].caption, pictures: final.pictures, video: final.video };
    let result = triedBefore ? await findPost(account, token, content.caption) : null;
    if (!result) {
      result = mine.platform === 'facebook' ? await toFacebook(account, token, content)
        : await toInstagram(account, token, content, {
          containerId: mine.container_id, keep: (id) => query('update autopilot_targets set container_id = $2 where id = $1', [mine.id, id]),
        });
      if (!result.id) result = await findPost(account, token, content.caption) || result;
    }
    await done({ ...mine, now }, account, result);
  } catch (err) {
    const again = isTemporary(err) && mine.attempts < MAX_TRIES;
    await query(
      `update autopilot_targets set status = $2, error = $3, next_try_at = $4, container_id = case when $5 then null else container_id end where id = $1`,
      [mine.id, again ? 'waiting' : 'failed', err.message.slice(0, 500), new Date(now.getTime() + 25 * MINUTE), Boolean(err.details?.drop) || !again]);
    if (err.details?.code === 190) await query('update social_accounts set last_error = $2 where id = $1', [mine.account_id, 'Facebook ended the login. Connect again.']);
    logger.warn('autopilot: a post was not published', { platform: mine.platform, post: post.id, again, error: err.message });
  }
}

/** The state of a post follows from its platforms. The owner hears about a failure once, when nothing is being tried any more. */
async function settle(postId) {
  const list = await many('select platform, status, error from autopilot_targets where post_id = $1 order by platform', [postId]);
  const has = (s) => list.filter((t) => t.status === s);
  const open = has('waiting').length + has('sending').length;
  const status = open ? 'publishing' : !has('failed').length ? 'published' : has('published').length ? 'partly' : 'failed';
  const was = await one(`update autopilot_posts set status = $2 where id = $1 and status <> $2 and status <> 'cancelled' returning id`, [postId, status]);
  if (was && has('failed').length && !open) {
    await notifyAdmin({ type: 'social_failed', title: 'A social media post was not published', body: has('failed').map((t) => `${NAME[t.platform]}: ${t.error}`).join('\n') });
  }
  return status;
}

export async function publishDue(now, { deadline }) {
  // A process that stopped in the middle: the platform is asked whether the post is there, then it goes on.
  await query(`update autopilot_targets set status = 'waiting', next_try_at = null where status = 'sending' and started_at < $1`, [new Date(now.getTime() - 20 * MINUTE)]);
  const { enabled } = await getAutopilot();
  if (enabled) {
    await query(
      `update autopilot_posts a set status = 'cancelled', note = 'Its time had passed' where status = 'planned' and source = 'autopilot' and publish_at < $1
        and not exists (select 1 from autopilot_targets t where t.post_id = a.id and t.started_at is not null)`, [new Date(now.getTime() - TOO_LATE_MS)]);
  }
  const due = await many(
    `select * from autopilot_posts a where status in ('planned', 'publishing') and publish_at <= $1 and (source = 'manual' or $2)
        and exists (select 1 from autopilot_targets t where t.post_id = a.id and t.status = 'waiting' and (t.next_try_at is null or t.next_try_at <= $1))
      order by publish_at, id`, [now, enabled]);
  let published = 0;
  for (const post of due) {
    if (Date.now() > deadline) break;
    const settings = await getAutopilot();
    const targets = await many(`select * from autopilot_targets where post_id = $1 and status = 'waiting' and (next_try_at is null or next_try_at <= $2) order by platform`, [post.id, now]);
    try {
      post.final = await prepare(post, settings, now);
    } catch (err) {
      // Photos or the database: nothing was sent, so this try counts for every platform.
      await query(
        `update autopilot_targets set attempts = attempts + 1, error = $2, next_try_at = $3, status = case when attempts + 1 >= $4 then 'failed' else 'waiting' end where post_id = $1 and status = 'waiting'`,
        [post.id, err.message.slice(0, 500), new Date(now.getTime() + 25 * MINUTE), MAX_TRIES]);
    }
    if (post.final) await Promise.all(targets.map((target) => send(target, post, settings, now)));
    if (await settle(post.id) === 'published') published++;
  }
  return published;
}
