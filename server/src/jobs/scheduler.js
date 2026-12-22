import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { query } from '../db/pool.js';
import { runFollowups } from './followups.js';
import { resumeIdlePhoneHandovers } from '../services/handover.js';
import { cancelAbandonedOrders } from '../services/orders.js';
import { purgeOldProofs } from '../services/payments.js';
import { getSettings } from '../services/settings.js';

let running = false;

export async function runScheduledJobs() {
  if (running) return { skipped: 'already running' };
  running = true;
  try {
    const settings = await getSettings({ fresh: true });
    const resumedFromPhone = await resumeIdlePhoneHandovers(settings.owner_reply_pause_hours);
    const followups = await runFollowups();
    // Unpaid orders whose customer went quiet are cancelled (they hold no stock: stock is reserved only on approval).
    const abandonedOrders = await cancelAbandonedOrders(settings.order_abandon_days);
    // Payment screenshots are deleted after the retention period; the verification record stays.
    const proofsPurged = await purgeOldProofs(settings.payment_proof_retention_days);
    // Housekeeping: keep error logs for 30 days, activity statistics for 400 days.
    await query(`delete from error_logs where created_at < now() - interval '30 days'`);
    await query(`delete from activity_events where created_at < now() - interval '400 days'`);
    return { followups, resumedFromPhone, abandonedOrders, proofsPurged };
  } catch (err) {
    await logger.error('jobs.scheduler', err);
    return { error: err.message };
  } finally {
    running = false;
  }
}

export function startScheduler() {
  if (!config.enableScheduler) return null;
  const t = setInterval(runScheduledJobs, config.schedulerIntervalMs);
  t.unref();
  return t;
}
