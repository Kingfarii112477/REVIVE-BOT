import express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../config.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { SharedRateStore } from '../lib/rateStore.js';
import { catalogueCsv } from '../services/metaFeed.js';
import { getShopCatalog } from '../services/shop.js';
import { battlePage, vote } from '../services/shopBattle.js';
import { deleteMember, dropLogin, finishLogin, keepLogin, logout, memberOrders, memberPage, redeem, requireMember, startLogin } from '../services/shopClub.js';
import { recordEvents } from '../services/shopEvents.js';
import { getFeatures } from '../services/shopFeatures.js';
import { looksFile } from '../services/shopLooks.js';
import { checkBag } from '../services/shopOrder.js';
import { askStylist } from '../services/shopStylist.js';
import { addReview, publicReviews, reportReview } from '../services/shopReviews.js';
import { newsFor } from '../services/shopNews.js';

/** Public. Nothing here changes stock, prices or orders: orders are placed in the WhatsApp chat, where the AI agent takes over. */
export const shopRouter = express.Router();

const MINUTE = 60_000;
/** shared: counted in the database, because several copies of the app run at once on Netlify. Only for what is rare and worth it. */
const limiter = (name, limit, minutes, { shared = false, error = 'Too many requests. Please wait a little.', ...more } = {}) => rateLimit({
  windowMs: minutes * MINUTE, limit: limit * config.shopLimitFactor, standardHeaders: 'draft-7', legacyHeaders: false, message: { error },
  ...(shared && config.serverless ? { store: new SharedRateStore(`shop-${name}`) } : {}), ...more,
});
/** A part of the shop the owner can switch off. */
const part = (key) => async (_req, _res, next) => {
  try { next((await getFeatures())[key] ? undefined : new HttpError(404, 'Not available')); } catch (err) { next(err); }
};
/** Answers that are the same for everybody and may be some minutes old. */
const onCdn = (res, seconds) => res.set({ 'Cache-Control': 'public, max-age=30', 'Netlify-CDN-Cache-Control': `public, durable, max-age=${seconds}, stale-while-revalidate=3600` });
const mine = (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); };

shopRouter.get('/catalog', asyncHandler(async (_req, res) => {
  const catalog = await getShopCatalog();
  res.set({
    'Cache-Control': 'public, max-age=30',
    // The CDN answers almost every visitor, so the shop does not take capacity from the WhatsApp webhook.
    // After a quiet hour the visitor gets the last list at once (the app then asks again) instead of waiting for a cold start.
    'Netlify-CDN-Cache-Control': 'public, durable, max-age=60, stale-while-revalidate=86400',
    'Netlify-Vary': 'query=v',
  });
  res.json(catalog);
}));

const ROBOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|whatsapp\//i;
shopRouter.post('/events', limiter('events', 60, 10), express.text({ type: 'text/plain', limit: '20kb' }), asyncHandler(async (req, res) => {
  // A page that is closing can only send plain text.
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  if (!ROBOT.test(req.get('user-agent') || 'bot')) await recordEvents(body, new Set((await getShopCatalog()).products.map((p) => p.sku)));
  res.json({ ok: true });
}));

shopRouter.post('/order-check', limiter('order', 40, 10), asyncHandler(async (req, res) => res.json(await checkBag(req.body))));

/** Asked by the Android app in the background, for a customer who switched messages on. Nothing of the question is stored. */
shopRouter.post('/news', part('alerts'), limiter('news', 30, 10), asyncHandler(async (req, res) => res.json(newsFor(req.body, (await getShopCatalog()).products))));

// ---------------------------------------------------------------- stylist and photo search
shopRouter.post('/stylist', part('stylist'), mine, limiter('stylist', 12, 10, { shared: true, error: 'Too many questions. Please wait a little.' }), asyncHandler(async (req, res) => {
  res.json(await askStylist(req.body, (await getShopCatalog()).products));
}));
/** Numbers that describe OUR photos. The customer's photo is compared with them on the phone and is never sent here. */
shopRouter.get('/looks', part('photo_search'), asyncHandler(async (_req, res) => {
  const file = await looksFile();
  onCdn(res, 3600);
  res.type('application/octet-stream').send(file);
}));

// ---------------------------------------------------------------- sneaker battles
shopRouter.get('/battles', part('battle'), asyncHandler(async (_req, res) => {
  const page = await battlePage((await getShopCatalog()).products);
  onCdn(res, 300);
  res.json(page);
}));
shopRouter.post('/battles/vote', part('battle'), limiter('vote', 60, 10), asyncHandler(async (req, res) => res.json(await vote(req.body, req.ip))));

// ---------------------------------------------------------------- customers who log in (the code comes in the WhatsApp chat)
const loginPart = [part('login'), mine];
shopRouter.post('/login/start', loginPart, limiter('login', 10, 15, { shared: true, error: 'Too many logins. Please wait 15 minutes.' }), asyncHandler(async (_req, res) => res.json(await startLogin())));
shopRouter.post('/login/finish', loginPart, limiter('code', 20, 15, { shared: true, error: 'Too many tries. Please wait 15 minutes.' }), asyncHandler(async (req, res) => {
  keepLogin(res, (await finishLogin(req.body)).token);
  res.json({ ok: true });
}));
shopRouter.post('/logout', mine, asyncHandler(async (req, res) => { await logout(req); dropLogin(res); res.json({ ok: true }); }));
shopRouter.get('/me', mine, requireMember, asyncHandler(async (req, res) => res.json(await memberPage(req.member))));
shopRouter.delete('/me', mine, requireMember, asyncHandler(async (req, res) => { await deleteMember(req.member); dropLogin(res); res.json({ ok: true }); }));
shopRouter.get('/orders', mine, requireMember, asyncHandler(async (req, res) => res.json({ orders: await memberOrders(req.member) })));
shopRouter.post('/redeem', mine, requireMember, limiter('redeem', 10, 15), asyncHandler(async (req, res) => res.json(await redeem(req.member, req.body))));

// ---------------------------------------------------------------- reviews
shopRouter.get('/reviews', part('reviews'), asyncHandler(async (_req, res) => { onCdn(res, 300); res.json(await publicReviews()); }));
const photo = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 }, fileFilter: (_req, file, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(file.mimetype)) });
shopRouter.post('/reviews', part('reviews'), mine, requireMember, limiter('review', 10, 60, { shared: true }), photo.single('photo'), asyncHandler(async (req, res) => {
  res.status(201).json(await addReview(req.member, req.body, req.file));
}));
// The same person counts once a day for a review.
shopRouter.post('/reviews/:id/report', part('reviews'), limiter('report', 1, 24 * 60, { shared: true, keyGenerator: (req) => `${ipKeyGenerator(req.ip)}:${req.params.id}`, error: 'Thank you, we already have your report' }), asyncHandler(async (req, res) => {
  await reportReview(z.coerce.number().int().positive().parse(req.params.id));
  res.json({ ok: true });
}));

/** For Meta's Commerce Manager, which reads it every hour (docs/WHATSAPP_CATALOGUE.md). */
shopRouter.get('/whatsapp-catalogue.csv', asyncHandler(async (req, res) => {
  const csv = await catalogueCsv(config.publicUrl || `${req.protocol}://${req.get('host')}`);
  // No stale copy here: Meta would take an old price or a sold pair for a whole hour.
  res.set({ 'Cache-Control': 'public, max-age=60', 'Netlify-CDN-Cache-Control': 'public, max-age=60' });
  res.type('text/csv').send(csv);
}));
