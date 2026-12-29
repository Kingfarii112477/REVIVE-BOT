// Follow-ups and housekeeping, twice an hour. A scheduled function may run only 30 seconds, so it just starts the job.
import { sendJob } from '../lib/jobs.mjs';

export default async () => {
  // The social autopilot has its own switch in the dashboard and works also while the jobs below are off.
  const autopilot = sendJob(process.env.URL, 'autopilot').catch((err) => console.error('[error] cron.autopilot', err.message));
  if (/^(0|false|no|off)$/i.test(process.env.ENABLE_SCHEDULER || '')) return autopilot;
  await Promise.all([
    autopilot,
    sendJob(process.env.URL, 'scheduled'),
    // Keeps the shop's list of shoes on the CDN young: no customer waits for a cold start.
    fetch(`${process.env.URL}/api/shop/catalog?v=2`, { signal: AbortSignal.timeout(20000) }).catch(() => {}),
  ]);
};

export const config = { schedule: '*/30 * * * *' };
