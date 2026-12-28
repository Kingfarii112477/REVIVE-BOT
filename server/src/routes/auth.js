import bcrypt from 'bcryptjs';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { one, query } from '../db/pool.js';
import { SharedRateStore } from '../lib/rateStore.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { clearSession, issueSession, requireAuth } from '../middleware/auth.js';
import { effectivePermissions } from '../middleware/permissions.js';

export const authRouter = express.Router();

const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: config.loginRateLimit, standardHeaders: 'draft-7', legacyHeaders: false,
  // Counted in the database when several copies of the app run, otherwise each copy would allow its own attempts.
  ...(config.serverless ? { store: new SharedRateStore('login') } : {}),
  message: { error: 'Too many login attempts. Try again in 15 minutes.' } });

// Constant-time-ish failure path: compare against a dummy hash when the user does not exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

authRouter.post('/login', loginLimiter, asyncHandler(async (req, res) => {
  const body = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) }).parse(req.body);
  const admin = await one('select * from admin_users where email = $1', [body.email.trim().toLowerCase()]);
  const ok = await bcrypt.compare(body.password, admin?.password_hash || DUMMY_HASH);
  if (!admin || !ok) throw new HttpError(401, 'Invalid email or password');
  if (!admin.active) throw new HttpError(401, 'This account has been disabled by the owner');
  await query('update admin_users set last_login_at = now() where id = $1', [admin.id]);
  issueSession(res, admin);
  res.json({ admin: { id: admin.id, email: admin.email, name: admin.name, role: admin.role, permissions: effectivePermissions(admin), account_ids: admin.role === 'owner' ? null : admin.account_ids } });
}));

authRouter.post('/logout', (req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => res.json({ admin: req.admin }));

authRouter.post('/change-password', requireAuth, asyncHandler(async (req, res) => {
  const body = z.object({ current_password: z.string().min(1), new_password: z.string().min(10).max(200) }).parse(req.body);
  const admin = await one('select * from admin_users where id = $1', [req.admin.id]);
  if (!(await bcrypt.compare(body.current_password, admin.password_hash))) throw new HttpError(400, 'Current password is wrong');
  await query('update admin_users set password_hash = $2 where id = $1', [admin.id, await bcrypt.hash(body.new_password, 12)]);
  res.json({ ok: true });
}));
