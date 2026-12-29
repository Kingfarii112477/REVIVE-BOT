/**
 * Social media import (Facebook Page + its Instagram account, official Graph API only).
 *
 *  connect:  Facebook Login → long-lived user token → Page tokens (kept encrypted) → Page + Instagram accounts
 *  sync:     new posts since the account's import date (first connect: the last 30 days) → social_posts
 *  process:  download the post's photos → Gemini photo analysis (+ caption) → not footwear: skipped;
 *            otherwise photos and videos are stored with Cloudinary and a DRAFT product is created.
 *            The same post on Facebook and Instagram becomes one draft.
 * Drafts are never live: the owner checks size, price and stock and publishes them.
 */
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { many, one, query } from '../db/pool.js';
import { ExternalApiError, HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { open, seal } from '../lib/secretBox.js';
import { uploadImage, uploadVideoFromUrl } from './cloudinary.js';
import { analyzeFootwearImages } from './imageAnalysis.js';
import { addProductImage, addProductVideo, createProduct } from './products.js';
import { getSettings } from './settings.js';

export const SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_read_user_content', 'instagram_basic', 'business_management'];
/** The autopilot also posts and answers comments. Asked for only when the owner connects for that. */
export const POSTING_SCOPES = [...SCOPES, 'pages_manage_posts', 'pages_manage_engagement', 'instagram_content_publish', 'instagram_manage_comments', 'instagram_manage_insights'];
export const BACKFILL_DAYS = 30;
const MAX_ATTEMPTS = 4;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

const graphUrl = (path) => `${config.whatsapp.apiBase}/${config.whatsapp.apiVersion}/${path.replace(/^\//, '')}`;

export function isSocialConfigured() {
  return Boolean(config.meta.appId && config.whatsapp.appSecret && config.jwtSecret);
}

/** One call to the Graph API. A failure carries Meta's own error code in `details`. */
export async function graphCall(method, path, params = {}, token = null, { timeoutMs = 20000 } = {}) {
  const url = new URL(/^https?:/.test(path) ? path : graphUrl(path));
  const send = method === 'GET' ? url.searchParams : new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) send.set(k, String(v));
  if (token) {
    send.set('access_token', token);
    // Proves the call comes from our app server (needed when "Require app secret" is on).
    send.set('appsecret_proof', crypto.createHmac('sha256', config.whatsapp.appSecret).update(token).digest('hex'));
  }
  const res = await fetch(url, { method, ...(method !== 'GET' && { body: send }), signal: AbortSignal.timeout(timeoutMs) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data?.error;
    throw new ExternalApiError('Meta', res.status, e?.error_user_msg || e?.message || res.statusText, { code: e?.code, subcode: e?.error_subcode, transient: e?.is_transient });
  }
  return data;
}
const graphGet = (path, params, token) => graphCall('GET', path, params, token);

export function redirectUri(baseUrl) {
  return `${config.publicUrl || baseUrl}/api/social/callback`;
}

/** The Facebook Login link (state is signed and tied to the signed-in owner; valid 15 minutes). posting: also for the autopilot. */
export function connectUrl(admin, baseUrl, { posting = false } = {}) {
  if (!isSocialConfigured()) throw new HttpError(400, 'META_APP_ID is not set. Add it in Netlify → Environment variables.');
  const state = jwt.sign({ sub: String(admin.id), purpose: 'social-connect', posting }, config.jwtSecret, { expiresIn: '15m', issuer: 'revive-pk' });
  const url = new URL(`${config.meta.dialogBase}/${config.whatsapp.apiVersion}/dialog/oauth`);
  url.searchParams.set('client_id', config.meta.appId);
  url.searchParams.set('redirect_uri', redirectUri(baseUrl));
  url.searchParams.set('state', state);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', (posting ? POSTING_SCOPES : SCOPES).join(','));
  return url.toString();
}

/** Facebook Login came back: store the Page and its Instagram account. Returns what was connected. */
export async function completeConnect({ admin, code, state, baseUrl }) {
  let payload;
  try {
    payload = jwt.verify(String(state || ''), config.jwtSecret, { issuer: 'revive-pk' });
  } catch {
    throw new HttpError(400, 'The connection link expired. Try Connect again.');
  }
  if (payload.purpose !== 'social-connect' || payload.sub !== String(admin.id)) throw new HttpError(400, 'This connection was started by another account.');
  if (!code) throw new HttpError(400, 'Facebook did not send an authorisation code.');

  const short = await graphGet('oauth/access_token', {
    client_id: config.meta.appId, client_secret: config.whatsapp.appSecret, redirect_uri: redirectUri(baseUrl), code,
  });
  const long = await graphGet('oauth/access_token', {
    grant_type: 'fb_exchange_token', client_id: config.meta.appId, client_secret: config.whatsapp.appSecret, fb_exchange_token: short.access_token,
  });
  const pages = await graphGet('me/accounts', { fields: 'id,name,access_token,instagram_business_account{id,username,name}', limit: 50 }, long.access_token);
  const list = (pages.data || []).filter((p) => p.access_token);
  if (!list.length) throw new HttpError(400, 'No Facebook Page was shared. Connect again and allow access to your Page.');

  // The owner can untick a permission in the Facebook window, so what was really granted is asked. null = could not be read.
  const scopes = await graphGet('me/permissions', {}, long.access_token)
    .then((r) => (r.data || []).filter((x) => x.status === 'granted').map((x) => x.permission)).catch(() => null);

  const since = new Date(Date.now() - BACKFILL_DAYS * 86400000);
  // With several Pages the owner chooses which ones to import. Connecting for the autopilot starts no import.
  const enabled = list.length === 1 && !payload.posting;
  const connected = [];
  for (const p of list) {
    const token = seal(p.access_token);
    const rows = [['facebook', p.id, p.name, null]];
    if (p.instagram_business_account?.id) {
      const ig = p.instagram_business_account;
      rows.push(['instagram', ig.id, ig.name || ig.username || p.name, ig.username || null]);
    }
    for (const [platform, id, name, username] of rows) {
      await query(
        `insert into social_accounts (platform, external_id, name, username, page_id, token_encrypted, enabled, import_since, connected_by, scopes)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (platform, external_id) do update set name = excluded.name, username = excluded.username,
           page_id = excluded.page_id, token_encrypted = excluded.token_encrypted, connected_by = excluded.connected_by, scopes = excluded.scopes,
           connected_at = now(), last_error = null`,
        [platform, id, name, username, p.id, token, enabled, since, admin.id, scopes],
      );
      connected.push({ platform, name: username ? `@${username}` : name });
    }
  }
  return connected;
}

export async function listAccounts() {
  return many(`select id, platform, external_id, name, username, page_id, enabled, import_since, connected_at, last_synced_at, last_error,
                      (select count(*)::int from social_posts s where s.account_id = a.id) as posts,
                      (select count(*)::int from social_posts s where s.account_id = a.id and s.status = 'pending') as pending
               from social_accounts a order by page_id, platform`);
}

/* ---------------------------------------------------------------- fetching posts */

function fbMedia(att) {
  const items = [];
  const add = (a) => {
    const type = String(a.media_type || a.type || '');
    if (/video/.test(type)) items.push({ type: 'video', id: a.target?.id || null, thumbnail: a.media?.image?.src || null, url: a.media?.source || null });
    else if (/photo/.test(type) && a.media?.image?.src) items.push({ type: 'image', id: a.target?.id || null, url: a.media.image.src });
  };
  for (const a of att?.data || []) {
    if (a.subattachments?.data?.length) a.subattachments.data.forEach(add);
    else add(a);
  }
  return items;
}

function igMedia(m) {
  const one = (x) => (x.media_type === 'VIDEO'
    ? { type: 'video', id: x.id, url: x.media_url || null, thumbnail: x.thumbnail_url || null }
    : { type: 'image', id: x.id, url: x.media_url || null });
  return m.media_type === 'CAROUSEL_ALBUM' ? (m.children?.data || []).map(one) : [one(m)];
}

/** Fetch posts newer than the last one stored (or than import_since). Returns how many new posts were saved. */
export async function fetchNewPosts(account) {
  const token = open(account.token_encrypted);
  const last = await one('select max(posted_at) as t from social_posts where account_id = $1', [account.id]);
  const since = new Date(Math.max(new Date(account.import_since).getTime(), last?.t ? new Date(last.t).getTime() - 60000 : 0));
  const posts = [];
  if (account.platform === 'facebook') {
    let page = await graphGet(`${account.external_id}/posts`, {
      fields: 'id,message,created_time,permalink_url,attachments{media_type,type,media,target,url,subattachments{media_type,type,media,target,url}}',
      since: Math.floor(since.getTime() / 1000), limit: 25,
    }, token);
    for (let n = 0; page && n < 8; n++) {
      for (const p of page.data || []) {
        if (new Date(p.created_time) < since) continue;
        posts.push({ id: p.id, caption: p.message || null, permalink: p.permalink_url || null, posted_at: p.created_time, media: fbMedia(p.attachments) });
      }
      page = page.paging?.next ? await graphGet(page.paging.next) : null;
    }
  } else {
    let page = await graphGet(`${account.external_id}/media`, {
      fields: 'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,children{id,media_type,media_url,thumbnail_url}',
      limit: 25,
    }, token);
    let older = false;
    for (let n = 0; page && n < 8 && !older; n++) {
      for (const m of page.data || []) {
        if (new Date(m.timestamp) < since) { older = true; continue; }
        posts.push({ id: m.id, caption: m.caption || null, permalink: m.permalink || null, posted_at: m.timestamp, media: igMedia(m) });
      }
      page = !older && page.paging?.next ? await graphGet(page.paging.next) : null;
    }
  }
  let added = 0;
  for (const p of posts) {
    const r = await query(
      `insert into social_posts (account_id, platform, external_id, permalink, caption, posted_at, media)
       values ($1, $2, $3, $4, $5, $6, $7) on conflict (platform, external_id) do nothing`,
      [account.id, account.platform, p.id, p.permalink, p.caption ? p.caption.slice(0, 5000) : null, p.posted_at, JSON.stringify(p.media)],
    );
    added += r.rowCount;
  }
  await query('update social_accounts set last_synced_at = now(), last_error = null where id = $1', [account.id]);
  return added;
}

/* ---------------------------------------------------------------- caption facts */

/** Price and sizes the owner wrote in the caption (never read from photos). Drafts mark them as "from the caption". */
export function captionFacts(caption) {
  const text = String(caption || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٬،]/g, ',');
  let price = null;
  const pm = /(?:\b(?:rs|pkr|price|qeemat|keemat|rate)\b|قیمت|کیمت|ریٹ)\.?\s*[:=\-]?\s*(?:rs\.?|pkr)?\s*(\d{1,3}(?:,\d{3})+|\d{3,6})/i.exec(text)
    || /\b(\d{1,3}(?:,\d{3})+|\d{3,6})\s*(?:\/-|rs\b|pkr\b|rupees\b|روپے)/i.exec(text);
  if (pm) {
    const n = Number(pm[1].replace(/,/g, ''));
    if (n >= 300 && n <= 1000000) price = n;
  }
  const sizes = new Set();
  const num = '\\d{1,2}(?:\\.5)?';
  for (const m of text.matchAll(new RegExp(`\\b(uk|eu|us)\\s*[:\\-]?\\s*(${num})\\b`, 'gi'))) sizes.add(`${m[1].toUpperCase()} ${m[2]}`);
  const sm = new RegExp(`\\bsizes?\\s*[:\\-]?\\s*((?:(?:uk|eu|us)\\s*)?${num}(?:\\s*(?:,|/|&|and|-|\\s)\\s*(?:(?:uk|eu|us)\\s*)?${num})*)`, 'i').exec(text);
  if (sm) {
    let system = null;
    for (const m of sm[1].matchAll(new RegExp(`(?:(uk|eu|us)\\s*)?(${num})`, 'gi'))) {
      if (m[1]) system = m[1].toUpperCase();
      const label = system ? `${system} ${m[2]}` : m[2];
      if (![...sizes].some((s) => s.endsWith(` ${m[2]}`))) sizes.add(label);
    }
  }
  return { price, sizes: [...sizes].slice(0, 20) };
}

/* ---------------------------------------------------------------- processing */

const normCaption = (c) => String(c || '').toLowerCase().replace(/https?:\/\/\S+/g, '').replace(/#[\p{L}\p{N}_]+/gu, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function similarCaptions(a, b) {
  const x = normCaption(a);
  const y = normCaption(b);
  if (x.length < 8 || y.length < 8) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  const A = new Set(x.split(' '));
  const B = new Set(y.split(' '));
  const inter = [...A].filter((w) => B.has(w)).length;
  return inter / new Set([...A, ...B]).size >= 0.8;
}

/** The same post shared on Facebook and Instagram within 3 hours with the same caption: already imported. */
async function findCrossPost(post) {
  const others = await many(
    `select id, caption, product_id from social_posts
     where platform <> $1 and status = 'imported' and product_id is not null
       and posted_at between $2::timestamptz - interval '3 hours' and $2::timestamptz + interval '3 hours'`,
    [post.platform, post.posted_at],
  );
  return others.find((o) => similarCaptions(o.caption, post.caption)) || null;
}

/** Fresh media links for a stored post (CDN links expire, so they are fetched again just before use). */
async function freshMedia(post, token) {
  if (post.platform === 'instagram') {
    const m = await graphGet(post.external_id, { fields: 'media_type,media_url,thumbnail_url,children{id,media_type,media_url,thumbnail_url}' }, token);
    return igMedia({ ...m, id: post.external_id });
  }
  const out = [];
  for (const item of post.media) {
    if (item.type === 'image' && item.id) {
      const p = await graphGet(item.id, { fields: 'images' }, token).catch(() => null);
      const best = (p?.images || []).sort((a, b) => b.width - a.width)[0];
      out.push({ ...item, url: best?.source || item.url });
    } else if (item.type === 'video' && item.id) {
      const v = await graphGet(item.id, { fields: 'source,picture' }, token).catch(() => null);
      out.push({ ...item, url: v?.source || item.url, thumbnail: v?.picture || item.thumbnail });
    } else out.push(item);
  }
  return out;
}

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'follow' });
  if (!res.ok) throw new ExternalApiError('Meta CDN', res.status, `Could not download a photo (${res.status})`);
  const type = (res.headers.get('content-type') || 'image/jpeg').split(';')[0];
  if (!/^image\//.test(type)) throw new ExternalApiError('Meta CDN', 0, `Expected a photo, got ${type}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_IMAGE_BYTES) throw new ExternalApiError('Meta CDN', 0, 'Photo is larger than 15 MB');
  return { buffer, mimeType: type };
}

async function finish(postId, status, set = {}) {
  await query(
    `update social_posts set status = $2, error = $3, product_id = coalesce($4, product_id), processed_at = now() where id = $1`,
    [postId, status, set.error || null, set.productId || null],
  );
}

/** Turn one stored post into a draft product (or mark it merged/skipped). */
export async function processPost(post) {
  await query('update social_posts set attempts = attempts + 1 where id = $1', [post.id]);
  // Posts of our own autopilot are about pairs that are already in the inventory.
  if (post.caption && await one(`select 1 from autopilot_posts where final->$1->>'caption' = $2 limit 1`, [post.platform, post.caption.trim()])) {
    return finish(post.id, 'skipped', { error: 'Posted by the autopilot' });
  }
  const cross = await findCrossPost(post);
  if (cross) return finish(post.id, 'merged', { productId: cross.product_id });

  const account = await one('select * from social_accounts where id = $1', [post.account_id]);
  const token = open(account.token_encrypted);
  const media = await freshMedia(post, token);
  const settings = await getSettings();
  const imageItems = media.filter((m) => m.type === 'image' && m.url);
  const videos = media.filter((m) => m.type === 'video' && m.url);
  // A video-only post: its cover frame is a real photo of the pair.
  const photoUrls = imageItems.length ? imageItems.map((m) => m.url) : videos.map((v) => v.thumbnail).filter(Boolean);
  if (!photoUrls.length) return finish(post.id, 'skipped', { error: 'No photo or video in this post' });

  const photos = [];
  for (const url of photoUrls.slice(0, Math.min(Number(settings.photo_max_per_product) || 10, 10))) photos.push(await download(url));
  const result = await analyzeFootwearImages(photos.slice(0, 6), { hint: post.caption ? `Post caption: ${post.caption.slice(0, 450)}` : undefined });
  if (result.analysis?.is_footwear === false) return finish(post.id, 'skipped', { error: 'The AI found no footwear in this post' });

  const facts = captionFacts(post.caption);
  const s = result.suggested;
  const firstLine = String(post.caption || '').split('\n').map((l) => l.trim()).find((l) => l.length >= 2) || '';
  const product = await createProduct({
    name: (s.name || firstLine || `${account.platform === 'instagram' ? 'Instagram' : 'Facebook'} post`).slice(0, 200).padEnd(2, '.'),
    brand: s.brand, model: s.model, category: s.category, shoe_type: s.shoe_type, gender: s.gender, color: s.color, material: s.material,
    condition_grade: result.analysis?.condition?.suggested_grade || 'A-grade', condition_notes: s.condition_notes,
    description: s.description, selling_points: s.selling_points, tags: s.tags, content: s.content, ai_analysis: result.analysis,
    price: facts.price, sizes: facts.sizes, quantity: 1, is_retail: true, is_wholesale: false,
    active: false, is_draft: true,
    source: {
      platform: post.platform, post_id: post.external_id, permalink: post.permalink, posted_at: post.posted_at,
      caption: post.caption ? post.caption.slice(0, 1000) : null,
      from_caption: { price: facts.price !== null, sizes: facts.sizes.length > 0 },
    },
  }, { reason: 'social_import', actor: 'social import' });
  for (const ph of photos) {
    const up = await uploadImage(ph.buffer, ph.mimeType, 'social.jpg');
    await addProductImage(product.id, up.url, up.publicId);
  }
  for (const v of videos.slice(0, 3)) {
    try {
      const up = await uploadVideoFromUrl(v.url);
      await addProductVideo(product.id, { url: up.url, public_id: up.publicId, thumbnail_url: up.thumbnailUrl, duration_sec: up.duration, bytes: up.bytes, original_url: post.permalink });
    } catch (err) {
      await logger.warn(`Social import: a video of post ${post.external_id} could not be saved: ${err.message}`);
    }
  }
  return finish(post.id, 'imported', { productId: product.id });
}

/**
 * Fetch new posts for every enabled account, then turn pending posts into drafts until the time budget is used.
 * Called by the scheduler (every 30 minutes) and by "Sync now".
 */
export async function runSocialImport({ budgetMs = 12000, maxPosts = 3 } = {}) {
  const started = Date.now();
  const accounts = await many('select * from social_accounts where enabled order by id');
  if (!accounts.length) return { accounts: 0 };
  let fetched = 0;
  for (const a of accounts) {
    try {
      fetched += await fetchNewPosts(a);
    } catch (err) {
      await query('update social_accounts set last_error = $2 where id = $1', [a.id, err.message.slice(0, 500)]);
      await logger.error('social.fetch', err, { account: a.id });
    }
  }
  const done = { imported: 0, merged: 0, skipped: 0, failed: 0 };
  for (let n = 0; n < maxPosts && Date.now() - started < budgetMs; n++) {
    const post = await one(
      `select p.* from social_posts p join social_accounts a on a.id = p.account_id
       where p.status = 'pending' and a.enabled and p.attempts < $1 order by p.posted_at asc, p.id asc limit 1`,
      [MAX_ATTEMPTS],
    );
    if (!post) break;
    try {
      await processPost(post);
      const r = await one('select status from social_posts where id = $1', [post.id]);
      done[r.status] = (done[r.status] || 0) + 1;
    } catch (err) {
      const last = post.attempts + 1 >= MAX_ATTEMPTS;
      await query('update social_posts set status = $2, error = $3 where id = $1', [post.id, last ? 'failed' : 'pending', err.message.slice(0, 500)]);
      if (last) done.failed++;
      await logger.error('social.process', err, { post: post.id });
      if (err.status === 429) break; // the AI limit: try again in the next run
    }
  }
  const left = await one(`select count(*)::int as n from social_posts where status = 'pending' and attempts < $1`, [MAX_ATTEMPTS]);
  return { accounts: accounts.length, fetched, ...done, pending: left.n };
}
