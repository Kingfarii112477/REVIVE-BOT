import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { keepAlive } from '../lib/runtime.js';
import { handleWebhookPayload, whenIdle } from './processor.js';
import { verifyMetaSignature } from './signature.js';

export const webhookRouter = express.Router();

const limiter = rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false });

// Meta verification handshake (configured in App Dashboard → WhatsApp → Configuration).
webhookRouter.get('/whatsapp', limiter, (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && config.whatsapp.verifyToken && token === config.whatsapp.verifyToken) {
    return res.status(200).type('text/plain').send(String(challenge ?? ''));
  }
  return res.sendStatus(403);
});

webhookRouter.post('/whatsapp', limiter, express.raw({ type: '*/*', limit: '2mb' }), (req, res) => {
  if (!config.whatsapp.appSecret) {
    logger.warn('Webhook rejected: META_APP_SECRET is not configured');
    return res.sendStatus(503);
  }
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  if (!verifyMetaSignature(raw, req.get('x-hub-signature-256'), config.whatsapp.appSecret)) {
    logger.warn('Webhook rejected: invalid signature');
    return res.sendStatus(401);
  }
  let payload;
  try {
    payload = JSON.parse(raw.toString('utf8'));
  } catch {
    return res.sendStatus(400);
  }
  // Acknowledge immediately; Meta retries if we take too long. Duplicates are de-duplicated by message id.
  res.sendStatus(200);
  keepAlive(
    handleWebhookPayload(payload)
      .catch((err) => logger.error('webhook.process', err))
      .then(() => whenIdle()),
  );
});
