/**
 * Team permissions. The owner can do everything (and is the only one who manages the team);
 * other team members get the permissions the owner ticks for them.
 */
import { HttpError } from '../lib/errors.js';

export const PERMISSIONS = {
  inventory: 'Manage inventory: products, stock, photos, videos, CSV import, AI photo tools, marketing content',
  pricing: 'Set and change prices',
  shop: 'Online shop: home page, hero photo or video, sections',
  customers: 'Chats, customers, handovers and wholesale leads',
  marketing: 'Marketing content and WhatsApp campaigns',
  ads: 'Meta ads: spending, results, sales and profit of the whole business, AI marketing director',
  orders: 'Manage orders: details, summaries, cancellations',
  approve_payments: 'Verify or reject advance payments',
  dispatch: 'Dispatch, courier, tracking and delivery status',
  payment_settings: 'Change the payment account and delivery charge',
  voice_settings: 'Change voice agent settings and run voice tests',
  ai_settings: 'Change AI, automation and WhatsApp settings; view error logs',
  analytics: 'View analytics',
};
export const PERMISSION_KEYS = Object.keys(PERMISSIONS);

/** Used when an account has no explicit list (accounts created before team permissions existed). */
export const ROLE_DEFAULTS = {
  admin: PERMISSION_KEYS.filter((p) => p !== 'payment_settings'),
  agent: ['customers', 'orders'],
  support: ['customers'],
  inventory: ['inventory', 'pricing'],
  marketing: ['marketing', 'analytics', 'ads'],
};

export const ROLES = {
  owner: 'Super Admin',
  admin: 'Administrator',
  agent: 'Sales Agent',
  support: 'Customer Support',
  inventory: 'Inventory Manager',
  marketing: 'Marketing Manager',
};

export function effectivePermissions(admin) {
  if (!admin) return [];
  if (admin.role === 'owner') return [...PERMISSION_KEYS];
  const list = Array.isArray(admin.permissions) ? admin.permissions.filter((p) => PERMISSIONS[p]) : [];
  return list.length ? list : [...(ROLE_DEFAULTS[admin.role] || [])];
}

export function hasPermission(admin, perm) {
  return Boolean(admin && (admin.role === 'owner' || admin.permissions?.includes(perm)));
}

/** Allow the request when the signed-in user has at least one of the permissions. */
export function requirePermission(...perms) {
  return (req, _res, next) => {
    if (perms.some((p) => hasPermission(req.admin, p))) return next();
    return next(new HttpError(403, `You do not have permission for this (${perms.map((p) => p.replace(/_/g, ' ')).join(' or ')}). Ask the owner.`));
  };
}

export function requireOwner(req, _res, next) {
  if (req.admin?.role === 'owner') return next();
  return next(new HttpError(403, 'Only the owner can do this'));
}

export function assertPermission(admin, perm, what) {
  if (!hasPermission(admin, perm)) throw new HttpError(403, `You do not have permission to ${what}. Ask the owner.`);
}
