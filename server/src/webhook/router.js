import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { inBackground, keepAlive } from '../lib/runtime.js';
import { listAccounts } from '../services/accounts.js';
import { handleWebhookPayload, hasCustomerMessages, whenIdle } from './processor.js';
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

/** Most numbers share one Meta app; a number of another app is saved with its own app secret. */
const appSecrets = async () => [...new Set([config.whatsapp.appSecret, ...(await listAccounts()).map((a) => a.app_secret)].filter(Boolean))];

/** Process a delivery to the end, AI answers included. */
const processToEnd = (payload, signedWith) => handleWebhookPayload(payload, { signedWith })
  .catch((err) => logger.error('webhook.process', err))
  .then(() => whenIdle({ maxMs: 13 * 60 * 1000 }));

/** The same work, started by the background function with the untouched body. Meta's signature is checked again. */
export async function processDelivery({ raw, signature }) {
  const signedWith = (await appSecrets()).find((s) => verifyMetaSignature(Buffer.from(raw, 'utf8'), signature, s));
  if (!signedWith) throw new Error('The signature of a handed-over webhook does not match');
  await processToEnd(JSON.parse(raw), signedWith);
}

webhookRouter.post('/whatsapp', limiter, express.raw({ type: '*/*', limit: '2mb' }), async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  let secrets;
  try {
    secrets = await appSecrets();
  } catch (err) {
    logger.error('webhook.accounts', err);
    return res.sendStatus(503); // Meta tries again later
  }
  if (!secrets.length) {
    logger.warn('Webhook rejected: META_APP_SECRET is not configured');
    return res.sendStatus(503);
  }
  const signature = req.get('x-hub-signature-256');
  const signedWith = secrets.find((s) => verifyMetaSignature(raw, signature, s));
  if (!signedWith) {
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
  const here = () => processToEnd(payload, signedWith);
  if (hasCustomerMessages(payload)) inBackground('webhook', { raw: raw.toString('utf8'), signature }, here);
  else keepAlive(here());
});
