import { many, query } from '../db/pool.js';
import { logger } from '../lib/logger.js';

/** Record a sensitive action of a team member. Never put tokens or passwords in detail. */
export async function audit(admin, action, { accountId, target, detail } = {}) {
  await query('insert into audit_log (actor_id, actor, action, account_id, target, detail) values ($1, $2, $3, $4, $5, $6)', [
    admin?.id || null, admin?.email || null, action, accountId || null, target || null, JSON.stringify(detail || {}),
  ]).catch((err) => logger.error('audit', err, { action }));
}

export function listAudit({ limit = 100 } = {}) {
  return many(
    `select l.id, l.actor, l.action, l.target, l.detail, l.created_at, l.account_id, a.name as account_name
       from audit_log l left join whatsapp_accounts a on a.id = l.account_id order by l.id desc limit $1`,
    [Math.min(Number(limit) || 100, 300)],
  );
}
