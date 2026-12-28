import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { one } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { effectivePermissions } from './permissions.js';

export const SESSION_COOKIE = 'revive_session';
const SESSION_HOURS = 12;

export function issueSession(res, admin) {
  const token = jwt.sign({ sub: String(admin.id), email: admin.email, role: admin.role }, config.jwtSecret, {
    expiresIn: `${SESSION_HOURS}h`,
    issuer: 'revive-pk',
  });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    maxAge: SESSION_HOURS * 3600 * 1000,
    path: '/',
  });
}

export function clearSession(res) {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

export async function requireAuth(req, _res, next) {
  try {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) throw new HttpError(401, 'Not signed in');
    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret, { issuer: 'revive-pk' });
    } catch {
      throw new HttpError(401, 'Session expired, please sign in again');
    }
    const admin = await one('select id, email, name, role, permissions, active, account_ids from admin_users where id = $1', [Number(payload.sub)]);
    if (!admin) throw new HttpError(401, 'Account no longer exists');
    if (!admin.active) throw new HttpError(401, 'This account has been disabled by the owner');
    admin.permissions = effectivePermissions(admin);
    if (admin.role === 'owner') admin.account_ids = null; // null = every WhatsApp account
    delete admin.active;
    // CSRF defence in addition to SameSite cookies: state-changing calls must carry a custom header,
    // which browsers never attach to cross-site form posts.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-revive-admin') !== '1') {
      throw new HttpError(403, 'Missing request header');
    }
    req.admin = admin;
    next();
  } catch (err) {
    next(err);
  }
}

/** Create the first admin from ADMIN_EMAIL / ADMIN_PASSWORD if it does not exist yet. */
export async function seedAdmin() {
  if (!config.adminEmail || !config.adminPassword) {
    logger.warn('ADMIN_EMAIL / ADMIN_PASSWORD not set: no admin account seeded');
    return;
  }
  if (config.adminPassword.length < 10) {
    logger.warn('ADMIN_PASSWORD must be at least 10 characters: admin not seeded');
    return;
  }
  const exists = await one('select id from admin_users where email = $1', [config.adminEmail]);
  if (exists) return;
  const hash = await bcrypt.hash(config.adminPassword, 12);
  await one(`insert into admin_users (email, password_hash, name, role) values ($1, $2, 'Owner', 'owner') returning id`, [
    config.adminEmail,
    hash,
  ]);
  logger.info(`Seeded admin account ${config.adminEmail}`);
}
