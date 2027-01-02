import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { ZodError } from 'zod';
import { config } from './config.js';
import { query } from './db/pool.js';
import { asyncHandler, ExternalApiError, HttpError } from './lib/errors.js';
import { logger } from './lib/logger.js';
import { runScheduledJobs } from './jobs/scheduler.js';
import { adsRouter } from './routes/ads.js';
import { adminRouter } from './routes/admin.js';
import { aiRouter, marketingRouter } from './routes/ai.js';
import { authRouter } from './routes/auth.js';
import { inventoryRouter } from './routes/inventory.js';
import { legalRouter } from './routes/legal.js';
import { accountsRouter, campaignsRouter } from './routes/accounts.js';
import { shopRouter } from './routes/shop.js';
import { shopAdminRouter } from './routes/shopAdmin.js';
import { shopManageRouter } from './routes/shopManage.js';
import { autopilotRouter } from './routes/autopilot.js';
import { socialRouter } from './routes/social.js';
import { audit } from './services/audit.js';
import { createBackup } from './services/backup.js';
import { webhookRouter } from './webhook/router.js';
import crypto from 'node:crypto';

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultWebDist = path.resolve(here, '../../web/dist');
const shopDir = path.resolve(here, '../../netlify/public/shop');

export function createApp({ webDist = defaultWebDist } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          mediaSrc: ["'self'", 'blob:', 'https:'],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          // Direct, signed video uploads to Cloudinary.
          connectSrc: ["'self'", 'https://api.cloudinary.com'],
          // WebAssembly from our own files only: the studio page finds the shoe inside the browser.
          scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );

  // Closed off from other sites, the browser lets the studio page work on all processor cores.
  app.use(['/studio', '/assets', '/cutout'], (_req, res, next) => { res.set('cross-origin-embedder-policy', 'credentialless'); next(); });

  // The webhook needs the raw body for signature verification, so it is mounted before express.json().
  app.use('/webhook', webhookRouter);

  // CSV imports arrive as JSON in chunks; allow a larger body only there.
  app.use('/api/inventory/import', express.json({ limit: '6mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', asyncHandler(async (_req, res) => {
    await query('select 1');
    res.json({ ok: true, time: new Date().toISOString() });
  }));

  // External cron (e.g. cron-job.org) for free hosts that sleep: runs follow-ups and keeps the app warm.
  const cronOnly = (req, _res, next) => {
    const given = req.get('x-cron-secret') || '';
    const ok = config.cronSecret && given.length === config.cronSecret.length &&
      crypto.timingSafeEqual(Buffer.from(given), Buffer.from(config.cronSecret));
    next(ok ? undefined : new HttpError(401, 'Invalid cron secret'));
  };
  app.post('/api/cron/run', cronOnly, asyncHandler(async (_req, res) => res.json(await runScheduledJobs())));
  // The daily backup function fetches the encrypted file here and stores it outside the database.
  app.post('/api/cron/backup', cronOnly, asyncHandler(async (_req, res) => res.type('application/octet-stream').send((await createBackup()).file)));
  app.post('/api/cron/backup-stored', cronOnly, asyncHandler(async (req, res) => {
    await audit(null, 'backup_stored', { target: String(req.body?.name || '').slice(0, 40), detail: { bytes: Number(req.body?.bytes) || 0 } });
    res.json({ ok: true });
  }));

  // Public legal pages (Meta requires a privacy policy URL).
  app.use(legalRouter);

  const apiLimiter = rateLimit({ windowMs: 60_000, limit: config.apiRateLimit, standardHeaders: 'draft-7', legacyHeaders: false });
  app.use('/api', apiLimiter);
  const aiLimiter = rateLimit({ windowMs: 60_000, limit: config.aiRateLimit, standardHeaders: 'draft-7', legacyHeaders: false,
    skip: (req) => req.method === 'GET', // a picture is asked for every few seconds until it is finished
    message: { error: 'Too many AI requests, please wait a minute' } });
  app.use('/api/shop', shopRouter);
  app.use('/api/shop-admin', shopAdminRouter);
  app.use('/api/shop-manage', shopManageRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/inventory', inventoryRouter);
  app.use('/api/ai', aiLimiter, aiRouter);
  app.use('/api/marketing/generate', aiLimiter);
  app.use('/api/marketing', marketingRouter);
  app.use(['/api/ads/ask', '/api/ads/ideas', '/api/ads/reports'], aiLimiter);
  app.use('/api/ads', adsRouter);
  app.use('/api/social', socialRouter);
  app.use('/api/autopilot/write', aiLimiter);
  app.use('/api/autopilot', autopilotRouter);
  app.use('/api/accounts', accountsRouter);
  app.use('/api/campaigns', campaignsRouter);
  app.use('/api', adminRouter);
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

  // Customer shop app. On Netlify the CDN serves these files itself and this folder is not in the server bundle.
  if (fs.existsSync(shopDir)) app.use('/shop', express.static(shopDir, { maxAge: '5m' }));

  // Admin dashboard (built React app).
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api|webhook).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
  } else {
    app.get('/', (_req, res) => res.type('text/plain').send('REVIVE PK API is running. Build the dashboard with `npm run build`.'));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err instanceof ZodError) {
      return res.status(400).json({ error: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') });
    }
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File too large (max 8 MB)' });
    if (err?.code === 'LIMIT_FILE_COUNT' || err?.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: 'Too many files in one upload' });
    }
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large: send fewer rows at a time' });
    // A third-party service failed (Gemini, Cloudinary, WhatsApp): tell the admin which one and why.
    if (err instanceof ExternalApiError) {
      logger.error(`http ${req.method} ${req.path}`, err);
      const status = err.status === 429 ? 429 : 502;
      return res.status(status).json({ error: err.message, service: err.service });
    }
    const status = err.status || 500;
    if (status >= 500) logger.error(`http ${req.method} ${req.path}`, err);
    res.status(status).json({ error: status >= 500 && config.isProduction ? 'Internal server error' : err.message });
  });

  return app;
}
