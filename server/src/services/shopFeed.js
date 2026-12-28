/**
 * Video feed of the shop app. WhatsApp has no official way to read the posts of a channel, so a channel video gets here in
 * one of two ways: a team phone forwards it to a connected WhatsApp number, or it is uploaded in the dashboard.
 */
import { z } from 'zod';
import { config } from '../config.js';
import { many, one, query } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { SHOP_VIDEO } from '../lib/media.js';
import { isValidPhone, normalizePhone } from '../lib/phone.js';
import { deleteMedia, isCloudinaryConfigured, shopFolder, uploadVideo } from './cloudinary.js';
import { clearShopCache } from './shop.js';
import { whatsappFor } from './whatsapp.js';

/** Public link of the REVIVE.PK channel, until another one is saved in the dashboard. */
export const DEFAULT_CHANNEL = 'https://whatsapp.com/channel/0029VbE4taR8fewuoYIqRB1n';
const MAX_FEED = 60;
const MAX_CAPTION = 1000;
/** WhatsApp delivers files up to 100 MB, which is also Cloudinary's limit for one video. */
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

const settingsSchema = z.object({
  channel_url: z.string().trim().max(200)
    .refine((v) => v === '' || /^https:\/\/(www\.)?whatsapp\.com\/channel\/[A-Za-z0-9]+\/?$/.test(v), 'The channel link looks like https://whatsapp.com/channel/…'),
  senders: z.array(z.string().trim().refine(isValidPhone, 'Write each number like 0300 1234567')).max(10, 'At most 10 numbers')
    .transform((l) => [...new Set(l.map(normalizePhone))]),
});

export async function getFeedSettings() {
  const row = await one('select channel_url, senders from shop_feed where id = 1');
  return row || { channel_url: DEFAULT_CHANNEL, senders: [] };
}

export async function saveFeedSettings(input, by) {
  const s = settingsSchema.parse(input);
  await query(
    `insert into shop_feed (id, channel_url, senders, updated_by) values (1, $1, $2, $3)
     on conflict (id) do update set channel_url = excluded.channel_url, senders = excluded.senders, updated_by = excluded.updated_by, updated_at = now()`,
    [s.channel_url, s.senders, by]);
  clearShopCache();
  return getFeedSettings();
}

const COLUMNS = `v.id::int as id, v.url, v.poster, v.width, v.height, v.duration_sec::float as duration_sec, v.caption, v.source, v.hidden, v.added_by, v.created_at,
  p.sku, p.name as product_name`;
const FROM = 'from shop_videos v left join products p on p.id = v.product_id';

export const listFeedVideos = () => many(`select ${COLUMNS} ${FROM} order by v.created_at desc, v.id desc limit 300`);
const getFeedVideo = (id) => one(`select ${COLUMNS} ${FROM} where v.id = $1`, [id]);

/** Newest first, as customers see them. `sold`: the pair in the video is no longer in the shop. */
export async function publicFeed(products) {
  const inShop = new Set(products.map((p) => p.sku));
  const rows = await many(`select ${COLUMNS} ${FROM} where not v.hidden order by v.created_at desc, v.id desc limit $1`, [MAX_FEED]);
  const own = rows.map((v) => ({
    id: String(v.id), url: v.url, poster: v.poster, width: v.width, height: v.height, caption: v.caption,
    sku: v.sku && inShop.has(v.sku) ? v.sku : null, sold: Boolean(v.sku && !inShop.has(v.sku)), added_at: v.created_at,
  }));
  // Videos that already belong to a pair in stock play here too.
  const fromProducts = products.filter((p) => p.video).map((p) => ({
    id: `p-${p.sku}`, url: p.video, poster: p.images[0] || null, width: null, height: null, caption: '', sku: p.sku, sold: false, added_at: p.added_at,
  }));
  return [...own, ...fromProducts].sort((a, b) => new Date(b.added_at) - new Date(a.added_at)).slice(0, MAX_FEED);
}

async function productBySku(sku) {
  if (!sku) return null;
  const p = await one('select id, sku, name from products where upper(sku) = upper($1)', [sku]);
  if (!p) throw new HttpError(400, `There is no pair with the ID ${sku}`);
  return p;
}

/** "New Kayano RVC-028 size 42": the first product ID in the caption that exists. */
async function productInCaption(caption) {
  const ids = [...new Set((caption.toUpperCase().match(/[A-Z]{1,8}-?\d{1,6}(?:-\d{1,4})?/g) || []))].slice(0, 20);
  if (!ids.length) return null;
  const found = await many('select id, sku, name from products where upper(sku) = any($1)', [ids]);
  return ids.map((k) => found.find((p) => p.sku.toUpperCase() === k)).find(Boolean) || null;
}

async function insertVideo({ publicId, width, height, duration, caption, productId, source, hash, by }) {
  const base = `https://res.cloudinary.com/${config.cloudinary.cloudName}/video/upload`;
  const row = await one(
    `insert into shop_videos (public_id, url, poster, width, height, duration_sec, caption, product_id, source, file_hash, added_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict do nothing returning id`,
    [publicId, `${base}/${SHOP_VIDEO.section}/${publicId}.mp4`, `${base}/so_0,c_limit,w_720,h_1280,q_auto,f_jpg/${publicId}.jpg`,
      width || null, height || null, duration || null, caption, productId || null, source, hash || null, by]);
  clearShopCache();
  return row && getFeedVideo(row.id);
}

const side = z.coerce.number().int().min(1).max(20000).nullish();
const uploadSchema = z.object({
  public_id: z.string().max(300).regex(/^[A-Za-z0-9_\-/.]+$/), width: side, height: side, duration: z.coerce.number().min(0).max(36000).nullish(),
});
/** A video the browser has put into Cloudinary with our signature. */
export async function addUploadedVideo(input, by) {
  const v = uploadSchema.parse(input);
  if (!v.public_id.startsWith(`${shopFolder()}/`) || v.public_id.includes('..')) throw new HttpError(400, 'This video was not uploaded through REVIVE PK');
  const row = await insertVideo({ publicId: v.public_id, width: v.width, height: v.height, duration: v.duration, caption: '', source: 'upload', by });
  if (!row) throw new HttpError(409, 'This video is already in the feed');
  return row;
}

const changeSchema = z.object({ caption: z.string().trim().max(MAX_CAPTION).optional(), sku: z.string().trim().max(40).nullish(), hidden: z.boolean().optional() });
export async function updateFeedVideo(id, input) {
  const c = changeSchema.parse(input);
  const product = c.sku === undefined ? undefined : await productBySku(c.sku);
  const row = await one(
    `update shop_videos set caption = coalesce($2, caption), hidden = coalesce($3, hidden), product_id = case when $4 then $5::bigint else product_id end
      where id = $1 returning id`,
    [id, c.caption ?? null, c.hidden ?? null, product !== undefined, product?.id ?? null]);
  if (!row) throw new HttpError(404, 'Video not found');
  clearShopCache();
  return getFeedVideo(id);
}

export async function deleteFeedVideo(id) {
  const row = await one('delete from shop_videos where id = $1 returning public_id', [id]);
  if (!row) throw new HttpError(404, 'Video not found');
  clearShopCache();
  await deleteMedia(row.public_id, 'video').catch((err) => logger.error('cloudinary.delete', err));
}

// ---------------------------------------------------------------- videos from WhatsApp
/** Is this the phone of someone the owner allowed to fill the feed? WhatsApp vouches for the number. */
export async function isFeedSender(waId) {
  const row = await one('select 1 from shop_feed where id = 1 and $1 = any(senders)', [normalizePhone(waId)]);
  return Boolean(row);
}

/** Put a video message into the feed. Returns the answer for the team member; never throws. */
export async function addVideoFromWhatsApp(account, msg) {
  try {
    if (!isCloudinaryConfigured()) return '⚠️ Video feed mein nahi lagi: Cloudinary set nahi hai.';
    const { id: mediaId, sha256: hash = null, caption: text = '' } = msg.video || {};
    if (!mediaId) return NOT_READABLE;
    if (hash && await one('select 1 from shop_videos where file_hash = $1', [hash])) return 'ℹ️ Yeh video pehle se dukaan ki feed mein hai.';
    const { buffer, mimeType } = await (await whatsappFor(account.id)).downloadMedia(mediaId, { maxBytes: MAX_VIDEO_BYTES, timeoutMs: 180_000 });
    const up = await uploadVideo(buffer, mimeType, { folder: shopFolder(), eager: `${SHOP_VIDEO.section}/mp4` });
    const caption = String(text || '').trim().slice(0, MAX_CAPTION);
    const product = await productInCaption(caption);
    const video = await insertVideo({ ...up, caption, productId: product?.id, source: 'whatsapp', hash, by: 'WhatsApp' });
    if (!video) { // the same video arrived twice at the same moment
      await deleteMedia(up.publicId, 'video').catch((err) => logger.error('cloudinary.delete', err));
      return 'ℹ️ Yeh video pehle se dukaan ki feed mein hai.';
    }
    return `✅ Video dukaan ki feed mein lag gayi. 2 se 3 minute mein nazar aayegi.\n${product
      ? `Joota: ${product.sku} ${product.name}`
      : 'Joota jorna ho to agli dafa caption mein product ID likhein, ya dashboard mein Online shop > Videos kholein.'}`;
  } catch (err) {
    await logger.error('shop.feed_video', err, { accountId: account.id });
    return err.status === 413 ? '⚠️ Video 100 MB se bari hai. Chhoti kar ke dobara bhejein.'
      : '⚠️ Video feed mein nahi lag saki. Dobara forward karein, ya dashboard mein Online shop > Videos se upload karein.';
  }
}
export const NOT_READABLE = '⚠️ WhatsApp ne yeh message bot ko nahi diya. Agar yeh dukaan ki video thi to pehle phone mein save karein, phir gallery se bhejein.';
