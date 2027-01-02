// Background function (up to 15 minutes): AI answers, campaigns, the half-hourly jobs and the daily backup.
import '../lib/env.mjs';
import { storeBackup } from '../lib/backup.mjs';
import { readJob } from '../lib/jobs.mjs';
import { start } from '../lib/start.mjs';
import { config as settings } from '../../server/src/config.js';
import { dropStaleConnections } from '../../server/src/db/pool.js';
import { runScheduledJobs } from '../../server/src/jobs/scheduler.js';
import { logger } from '../../server/src/lib/logger.js';
import { runAdsSync } from '../../server/src/services/ads/sync.js';
import { runAutopilot } from '../../server/src/services/autopilot/index.js';
import { runCampaigns } from '../../server/src/services/campaigns.js';
import { runShopJobs } from '../../server/src/services/shopJobs.js';
import { scheduleAgent, whenIdle } from '../../server/src/webhook/processor.js';
import { processDelivery } from '../../server/src/webhook/router.js';

const JOBS = {
  webhook: processDelivery,
  reply: async ({ conversationId }) => {
    scheduleAgent(conversationId);
    await whenIdle({ maxMs: 13 * 60 * 1000 });
  },
  campaign: ({ id }) => runCampaigns({ campaignId: id, budgetMs: 12 * 60 * 1000 }),
  // ENABLE_SCHEDULER=false keeps follow-ups quiet, e.g. while another installation still uses the same database.
  scheduled: async () => settings.enableScheduler && logger.info('jobs', await runScheduledJobs()),
  ads: runAdsSync,
  // The half-hourly start also does the shop's own work, one after the other.
  autopilot: async () => {
    await runAutopilot({ budgetMs: 10 * 60 * 1000 });
    logger.info('shop', await runShopJobs());
  },
  backup: storeBackup,
};

export default async (req) => {
  const job = await readJob(req);
  if (!job || !Object.hasOwn(JOBS, job.name)) {
    console.warn('[warn] worker: a call without a valid signature was ignored');
    return;
  }
  // An error here makes Netlify start the job again after a minute. That is right for a failed start (database not
  // reachable); once the work has begun, the job handles its own errors.
  await dropStaleConnections();
  await start();
  try {
    await JOBS[job.name](job.data);
  } catch (err) {
    await logger.error(`worker.${job.name}`, err);
  }
};

export const config = { background: true };
