import express from 'express';
import { z } from 'zod';
import { many, one, query } from '../db/pool.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { inBackground } from '../lib/runtime.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { audit } from '../services/audit.js';
import { answerByHand, ignoreComment, listComments } from '../services/autopilot/comments.js';
import { choose, finished, loadProducts, writeHook } from '../services/autopilot/content.js';
import { runAutopilot } from '../services/autopilot/index.js';
import { addPost } from '../services/autopilot/publish.js';
import { chosenPage, clock, connectedAccounts, getAutopilot, KINDS, moment, postingAccounts, saveAutopilot } from '../services/autopilot/settings.js';
import { isGeminiConfigured } from '../services/gemini.js';
import { isSocialConfigured } from '../services/social.js';

/** Social autopilot: plan, posts, comments and report of the Facebook Page and Instagram (marketing permission). */
export const autopilotRouter = express.Router();
autopilotRouter.use(requireAuth, requirePermission('marketing'));

const id = z.coerce.number().int().positive();
const day = z.string().regex(/^\d{4}-\d\d-\d\d$/).refine((d) => !Number.isNaN(Date.parse(d)), 'Not a date');
const hook = z.string().trim().min(1, 'Write a text').max(1000);
const what = z.object({ kind: z.enum(KINDS), product_ids: z.array(id).max(5, 'At most 5 pairs').default([]), video_url: z.url().max(600).nullable().default(null) });
const who = (req) => req.admin.name || req.admin.email;
const runSoon = () => { inBackground('autopilot', {}, () => runAutopilot()); };

const POSTS = `select a.id::int as id, a.source, a.kind, a.status, a.publish_at, a.product_ids, a.video_url, a.hook, a.written_by, a.note, a.final->'pictures' as pictures,
    coalesce((select json_agg(json_build_object('id', p.id, 'sku', p.sku, 'name', p.name, 'price', p.price, 'quantity', p.quantity,
      'image', (select url from product_images i where i.product_id = p.id and not i.excluded order by i.position, i.id limit 1)) order by array_position(a.product_ids, p.id))
      from products p where p.id = any(a.product_ids)), '[]') as products,
    coalesce((select json_agg(json_build_object('platform', t.platform, 'status', t.status, 'attempts', t.attempts, 'error', t.error, 'permalink', t.permalink,
      'reach', t.reach, 'likes', t.likes, 'comments', t.comments, 'shares', t.shares, 'saves', t.saves) order by t.platform) from autopilot_targets t where t.post_id = a.id), '[]') as targets
  from autopilot_posts a`;

autopilotRouter.get('/', asyncHandler(async (_req, res) => {
  const settings = await getAutopilot();
  const accounts = await connectedAccounts();
  let problem = null;
  try {
    postingAccounts(settings, accounts);
  } catch (err) {
    problem = err.message;
  }
  res.json({
    configured: isSocialConfigured(), ai: isGeminiConfigured(), settings, accounts, page_id: chosenPage(settings, accounts), problem,
    next: await many(`${POSTS} where a.status in ('planned', 'publishing') order by a.publish_at limit 5`),
    counts: await one(`select
      (select count(*)::int from social_comments where status in ('new', 'review')) as comments_waiting,
      (select count(*)::int from autopilot_posts where status in ('failed', 'partly') and publish_at > now() - interval '7 days') as failed,
      (select count(*)::int from autopilot_posts where status in ('published', 'partly') and publish_at > now() - interval '7 days') as published,
      (select count(*)::int from social_comments where replied_by = 'autopilot' and replied_at > now() - interval '7 days') as answered`),
    report: await one(`select to_char(day, 'YYYY-MM-DD') as day, body from autopilot_reports order by day desc limit 1`),
    followers: await many(`select a.platform, to_char(f.day, 'YYYY-MM-DD') as day, f.followers from social_followers f join social_accounts a on a.id = f.account_id
      where a.page_id = $1 and f.day > current_date - 60 order by f.day`, [chosenPage(settings, accounts)]),
  });
}));

autopilotRouter.patch('/settings', asyncHandler(async (req, res) => {
  const was = await getAutopilot();
  const settings = await saveAutopilot(req.body, who(req));
  await audit(req.admin, 'autopilot.settings', { detail: req.body });
  if (settings.enabled && !was.enabled) runSoon();
  res.json(settings);
}));

/* ---------------------------------------------------------------- posts */

autopilotRouter.get('/posts', asyncHandler(async (req, res) => {
  const q = z.object({ from: day, to: day }).parse(req.query);
  res.json(await many(`${POSTS} where a.publish_at >= $1 and a.publish_at < $2::timestamptz + interval '1 day' order by a.publish_at, a.id limit 500`, [moment(q.from, '00:00'), moment(q.to, '00:00')]));
}));

/** A suggestion to look at: text, pictures and the finished captions. Nothing is stored. */
autopilotRouter.post('/write', asyncHandler(async (req, res) => {
  const body = what.extend({ hook: hook.optional() }).parse(req.body);
  const settings = await getAutopilot();
  const chosen = body.product_ids.length || body.video_url
    ? { kind: body.kind, products: await loadProducts(body.product_ids), video: body.video_url } : await choose(body.kind, clock.now());
  if (!chosen) throw new HttpError(400, 'No pair with a price, a size and a photo is in stock');
  const text = body.hook ? { hook: body.hook, written_by: 'owner' } : await writeHook({ ...chosen, language: settings.language });
  const final = await finished({ ...chosen, ...text }, settings);
  res.json({
    ...text, kind: chosen.kind, product_ids: chosen.products.map((p) => Number(p.id)), products: chosen.products.map((p) => ({ id: Number(p.id), sku: p.sku, name: p.name })),
    preview: { facebook: final.facebook.caption, instagram: final.instagram.caption }, pictures: final.pictures, video_url: final.video,
  });
}));

autopilotRouter.post('/posts', asyncHandler(async (req, res) => {
  const body = what.extend({ hook, platforms: z.array(z.enum(['facebook', 'instagram'])).min(1).default(['facebook', 'instagram']), publish_at: z.coerce.date().optional() }).parse(req.body);
  if (!body.product_ids.length && !body.video_url) throw new HttpError(400, 'Choose a pair or a video');
  if (body.video_url && !await one('select 1 from shop_videos where url = $1 union select 1 from product_videos where url = $1', [body.video_url])) throw new HttpError(400, 'Choose a video of the shop');
  const products = await loadProducts(body.product_ids);
  const page = await getAutopilot();
  const accounts = postingAccounts({ ...page, facebook: body.platforms.includes('facebook'), instagram: body.platforms.includes('instagram') }, await connectedAccounts());
  const post = await addPost({ source: 'manual', kind: body.kind, products, video: body.video_url, hook: body.hook, written_by: 'owner', publishAt: body.publish_at || clock.now(), accounts, by: who(req) });
  await audit(req.admin, 'autopilot.post', { target: String(post.id) });
  if (!body.publish_at || body.publish_at <= clock.now()) runSoon();
  res.status(201).json({ id: Number(post.id) });
}));

// Only what has not started: once a platform was asked to publish, the text is fixed.
const PLANNED = `status = 'planned' and final is null`;
autopilotRouter.patch('/posts/:id', asyncHandler(async (req, res) => {
  const body = z.object({ hook: hook.optional(), publish_at: z.coerce.date().optional() }).parse(req.body);
  const r = await one(`update autopilot_posts set hook = coalesce($2, hook), written_by = case when $2::text is null then written_by else 'owner' end, publish_at = coalesce($3, publish_at)
    where id = $1 and ${PLANNED} returning id`, [id.parse(req.params.id), body.hook ?? null, body.publish_at ?? null]);
  if (!r) throw new HttpError(400, 'Only a planned post can be changed');
  res.json({ ok: true });
}));

autopilotRouter.post('/posts/:id/cancel', asyncHandler(async (req, res) => {
  const r = await one(`update autopilot_posts set status = 'cancelled', note = $2 where id = $1 and ${PLANNED} returning id`, [id.parse(req.params.id), `Cancelled by ${who(req)}`]);
  if (!r) throw new HttpError(400, 'Only a planned post can be cancelled');
  res.json({ ok: true });
}));

// The owner asks for it, so these also go out while the autopilot is off.
autopilotRouter.post('/posts/:id/now', asyncHandler(async (req, res) => {
  const r = await one(`update autopilot_posts set source = 'manual', publish_at = $2 where id = $1 and ${PLANNED} returning id`, [id.parse(req.params.id), clock.now()]);
  if (!r) throw new HttpError(400, 'Only a planned post can be published now');
  runSoon();
  res.json({ ok: true });
}));

autopilotRouter.post('/posts/:id/retry', asyncHandler(async (req, res) => {
  const post = await one(`select * from autopilot_posts where id = $1 and status in ('failed', 'partly')`, [id.parse(req.params.id)]);
  if (!post) throw new HttpError(400, 'Only a failed post can be tried again');
  // Its text stays exactly as it was, so that a post that did arrive is recognised. It must still be true.
  const products = await loadProducts(post.product_ids);
  if (post.final) {
    const today = await finished({ kind: post.kind, hook: post.hook, products, video: post.video_url }, await getAutopilot());
    if (today.facebook.caption !== post.final.facebook.caption) throw new HttpError(400, 'The price or other details changed since then. Please make a new post in the AI studio.');
  }
  await query(`update autopilot_posts set status = 'publishing', source = 'manual' where id = $1`, [post.id]);
  await query(`update autopilot_targets set status = 'waiting', attempts = 0, next_try_at = null, error = null where post_id = $1 and status = 'failed'`, [post.id]);
  runSoon();
  res.json({ ok: true });
}));

autopilotRouter.get('/videos', asyncHandler(async (_req, res) => {
  res.json(await many(`select v.url, v.poster, v.caption, p.id::int as product_id, p.sku, exists (select 1 from autopilot_posts a where a.video_url = v.url and a.status <> 'cancelled') as used
    from shop_videos v left join products p on p.id = v.product_id where not v.hidden and (p.id is null or (p.active and p.quantity > 0)) order by v.created_at desc limit 60`));
}));

/* ---------------------------------------------------------------- comments */

autopilotRouter.get('/comments', asyncHandler(async (req, res) => {
  const q = z.object({ status: z.enum(['review', 'replied', 'ignored']).optional() }).parse({ status: req.query.status || undefined });
  res.json(await listComments(q, await getAutopilot()));
}));

autopilotRouter.post('/comments/:id/reply', asyncHandler(async (req, res) => {
  const { text } = z.object({ text: z.string().trim().min(1, 'Write an answer').max(1000) }).parse(req.body);
  await answerByHand(id.parse(req.params.id), text, who(req));
  res.json({ ok: true });
}));

autopilotRouter.post('/comments/:id/ignore', asyncHandler(async (req, res) => {
  await ignoreComment(id.parse(req.params.id));
  res.json({ ok: true });
}));
