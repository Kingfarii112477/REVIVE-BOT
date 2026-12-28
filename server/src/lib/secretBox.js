import crypto from 'node:crypto';
import { config } from '../config.js';

/** AES-256-GCM for tokens kept in the database (social media page tokens). The key is derived from JWT_SECRET. */
const key = () => crypto.createHash('sha256').update(`${config.jwtSecret}:revive-social-tokens`).digest();

export function seal(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join('.');
}

export function open(sealed) {
  const [v, iv, tag, data] = String(sealed || '').split('.');
  if (v !== 'v1') throw new Error('Unknown token format');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}
