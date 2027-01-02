import express from 'express';
import { config } from '../config.js';
import { asyncHandler } from '../lib/errors.js';
import { catalogueCsv } from '../services/metaFeed.js';
import { getShopCatalog } from '../services/shop.js';

/** Public and read-only: no login, no writes. Orders are placed in the WhatsApp chat, where the AI agent takes over. */
export const shopRouter = express.Router();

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

/** For Meta's Commerce Manager, which reads it every hour (docs/WHATSAPP_CATALOGUE.md). */
shopRouter.get('/whatsapp-catalogue.csv', asyncHandler(async (req, res) => {
  const csv = await catalogueCsv(config.publicUrl || `${req.protocol}://${req.get('host')}`);
  // No stale copy here: Meta would take an old price or a sold pair for a whole hour.
  res.set({ 'Cache-Control': 'public, max-age=60', 'Netlify-CDN-Cache-Control': 'public, max-age=60' });
  res.type('text/csv').send(csv);
}));
