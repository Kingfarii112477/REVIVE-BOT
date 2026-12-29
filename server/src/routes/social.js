import express from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../config.js';
import { many, one, query } from '../db/pool.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { getProduct, updateProduct } from '../services/products.js';
import {
  BACKFILL_DAYS, completeConnect, connectUrl, isSocialConfigured, listAccounts, redirectUri, runSocialImport, SCOPES,
} from '../services/social.js';

/** Facebook + Instagram connection, post import and draft products (inventory permission). */
export const socialRouter = express.Router();
socialRouter.use(requireAuth, requirePermission('inventory'));

const baseUrl = (req) => `${req.protocol}://${req.get('host')}`;
const id = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Invalid id');
  return n;
};

socialRouter.get('/status', asyncHandler(async (req, res) => {
  res.json({
    configured: isSocialConfigured(),
    missing: [!config.meta.appId && 'META_APP_ID', !config.whatsapp.appSecret && 'META_APP_SECRET'].filter(Boolean),
    redirect_uri: redirectUri(baseUrl(req)),
    scopes: SCOPES,
    backfill_days: BACKFILL_DAYS,
    accounts: await listAccounts(),
    counts: await one(`select
        count(*) filter (where status = 'pending')::int as pending,
        count(*) filter (where status = 'imported')::int as imported,
        count(*) filter (where status = 'merged')::int as merged,
        count(*) filter (where status = 'skipped')::int as skipped,
        count(*) filter (where status = 'failed')::int as failed,
        (select count(*)::int from products where is_draft) as drafts
      from social_posts`),
  });
}));

socialRouter.post('/connect', asyncHandler(async (req, res) => {
  const { posting } = z.object({ posting: z.boolean().default(false) }).parse(req.body || {});
  res.json({ url: connectUrl(req.admin, baseUrl(req), { posting }) });
}));

// Facebook Login sends the browser back here (a top-level GET, so the session cookie comes along).
socialRouter.get('/callback', asyncHandler(async (req, res) => {
  const back = (params) => res.redirect(`/${jwt.decode(String(req.query.state || ''))?.posting ? 'autopilot' : 'social'}?${new URLSearchParams(params)}`);
  if (req.query.error) return back({ error: String(req.query.error_description || req.query.error).slice(0, 200) });
  try {
    const connected = await completeConnect({ admin: req.admin, code: req.query.code, state: req.query.state, baseUrl: baseUrl(req) });
    return back({ connected: connected.map((c) => c.name).join(', ') });
  } catch (err) {
    await logger.error('social.connect', err);
    return back({ error: err.message.slice(0, 200) });
  }
}));

socialRouter.patch('/accounts/:id', asyncHandler(async (req, res) => {
  const body = z.object({ enabled: z.boolean() }).parse(req.body);
  const r = await one('update social_accounts set enabled = $2 where id = $1 returning id', [id(req.params.id), body.enabled]);
  if (!r) throw new HttpError(404, 'Account not found');
  res.json({ ok: true });
}));

// Disconnecting removes the stored token and the post records; drafts and saved photos stay.
socialRouter.delete('/accounts/:id', asyncHandler(async (req, res) => {
  const r = await query('delete from social_accounts where id = $1', [id(req.params.id)]);
  if (!r.rowCount) throw new HttpError(404, 'Account not found');
  res.json({ ok: true });
}));

socialRouter.post('/sync', asyncHandler(async (_req, res) => {
  res.json(await runSocialImport({ budgetMs: 18000, maxPosts: 4 }));
}));

socialRouter.get('/posts', asyncHandler(async (req, res) => {
  const status = ['pending', 'imported', 'merged', 'skipped', 'failed'].includes(req.query.status) ? req.query.status : null;
  res.json(await many(
    `select s.id, s.platform, s.permalink, s.caption, s.posted_at, s.status, s.error, s.attempts, s.product_id,
            jsonb_array_length(s.media) as media_count, a.name as account_name, a.username, p.name as product_name, p.is_draft
     from social_posts s join social_accounts a on a.id = s.account_id left join products p on p.id = s.product_id
     where ($1::text is null or s.status = $1) order by s.posted_at desc nulls last limit 200`,
    [status],
  ));
}));

// Try a skipped or failed post again.
socialRouter.post('/posts/:id/retry', asyncHandler(async (req, res) => {
  const r = await one(`update social_posts set status = 'pending', attempts = 0, error = null
                       where id = $1 and status in ('skipped', 'failed') returning id`, [id(req.params.id)]);
  if (!r) throw new HttpError(400, 'Only skipped or failed posts can be tried again');
  res.json({ ok: true });
}));

/** A draft goes live once it has a price, at least one size and stock. */
export async function publishDraft(productId) {
  const p = await getProduct(productId);
  if (!p) throw new HttpError(404, 'Product not found');
  if (!p.is_draft) throw new HttpError(400, 'This product is not a draft');
  const missing = [];
  if (p.is_retail && (p.price === null || Number(p.price) <= 0)) missing.push('price');
  if (p.is_wholesale && !p.is_retail && (p.wholesale_price === null || Number(p.wholesale_price) <= 0)) missing.push('wholesale price');
  if (!p.sizes?.length) missing.push('size');
  if (!(p.quantity > 0)) missing.push('quantity');
  if (!p.images?.length) missing.push('photo');
  if (missing.length) throw new HttpError(400, `Add the ${missing.join(', ')} before publishing.`);
  return updateProduct(productId, { is_draft: false, active: true });
}
