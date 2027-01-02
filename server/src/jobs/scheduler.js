import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { one, query } from '../db/pool.js';
import { runAgent } from '../agent/agent.js';
import { answerMissed } from '../services/agentQueue.js';
import { answerAfterFailure } from '../services/aiRecovery.js';
import { inBackground } from '../lib/runtime.js';
import { runFollowups } from './followups.js';
import { resumeIdlePhoneHandovers } from '../services/handover.js';
import { cancelAbandonedOrders } from '../services/orders.js';
import { purgeOldProofs } from '../services/payments.js';
import { getSettings } from '../services/settings.js';
import { runAutopilot } from '../services/autopilot/index.js';
import { runSocialImport } from '../services/social.js';
import { checkAllAccounts } from '../services/accountHealth.js';
import { runCampaigns } from '../services/campaigns.js';
import { runAdsSync } from '../services/ads/sync.js';
import { runShopJobs } from '../services/shopJobs.js';
import { alertLowStock } from '../services/stock.js';
import { tagVipCustomers } from '../services/vip.js';

let running = false;

export async function runScheduledJobs() {
  if (running) return { skipped: 'already running' };
  running = true;
  let locked = null;
  try {
    // Another copy of the app may be running the same jobs. A crashed run frees the lock by itself after 14 minutes.
    locked = await one(
      `insert into job_locks (name, locked_until) values ('scheduled', now() + interval '14 minutes')
       on conflict (name) do update set locked_until = excluded.locked_until where job_locks.locked_until <= now() returning name`,
    );
    if (!locked) return { skipped: 'already running' };
    const settings = await getSettings({ fresh: true });
    const step = (name, fn) => fn().catch((err) => logger.error(name, err).then(() => ({ error: err.message })));
    // Customers first: messages whose answer was cut off get it now.
    const missed = config.serverless ? await step('agent.missed', () => answerMissed(runAgent)) : 0;
    const recovered = await step('agent.recovery', () => answerAfterFailure(runAgent));
    // Then find out which numbers work, so the jobs below do not wait on a broken one.
    const accounts = await step('accounts.health', checkAllAccounts);
    const resumedFromPhone = await resumeIdlePhoneHandovers(settings.owner_reply_pause_hours);
    const followups = await runFollowups();
    // Unpaid orders whose customer went quiet are cancelled (they hold no stock: stock is reserved only on approval).
    const abandonedOrders = await cancelAbandonedOrders(settings.order_abandon_days);
    // Payment screenshots are deleted after the retention period; the verification record stays.
    const proofsPurged = await purgeOldProofs(settings.payment_proof_retention_days);
    const lowStock = await step('stock.alerts', async () => (await alertLowStock()).length);
    const vip = await step('customers.vip', async () => (await tagVipCustomers()).length);
    const campaigns = await step('campaigns.run', () => runCampaigns({ budgetMs: 10_000 }));
    // Housekeeping: keep error logs for 30 days, activity statistics for 400 days.
    await query(`delete from error_logs where created_at < now() - interval '30 days'`);
    await query(`delete from activity_events where created_at < now() - interval '400 days'`);
    await query(`delete from rate_limits where reset_at < now() - interval '1 day'`);
    // New Facebook / Instagram posts become draft products (a few per run, so the AI limit is respected).
    const social = await runSocialImport().catch((err) => logger.error('social.import', err).then(() => ({ error: err.message })));
    // On Netlify the autopilot has its own job (netlify/functions/cron.mjs).
    if (!config.serverless) {
      await step('autopilot', () => runAutopilot({ budgetMs: 5 * 60_000 }));
      await step('shop', () => runShopJobs());
    }
    // Meta ads: only when a login is connected. Its own job, so a long first download does not hold up the others.
    const ads = (await one('select 1 from meta_connections limit 1')) ? await step('ads.sync', () => inBackground('ads', {}, () => runAdsSync())) : null;
    return { missed, recovered, accounts, followups, resumedFromPhone, abandonedOrders, proofsPurged, lowStock, vip, campaigns, social, ...(ads && { ads }) };
  } catch (err) {
    await logger.error('jobs.scheduler', err);
    return { error: err.message };
  } finally {
    if (locked) await query(`update job_locks set locked_until = now() where name = 'scheduled'`).catch(() => {});
    running = false;
  }
}

export function startScheduler() {
  if (!config.enableScheduler) return null;
  const t = setInterval(runScheduledJobs, config.schedulerIntervalMs);
  t.unref();
  return t;
}
