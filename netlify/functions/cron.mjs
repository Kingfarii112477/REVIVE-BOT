// Follow-ups and housekeeping, twice an hour. A scheduled function may run only 30 seconds, so it just starts the job.
import { sendJob } from '../lib/jobs.mjs';

export default async () => {
  if (/^(0|false|no|off)$/i.test(process.env.ENABLE_SCHEDULER || '')) return;
  await sendJob(process.env.URL, 'scheduled');
};

export const config = { schedule: '*/30 * * * *' };
