// Starts the daily backup (see netlify/lib/backup.mjs).
import { sendJob } from '../lib/jobs.mjs';

export default () => sendJob(process.env.URL, 'backup');

export const config = { schedule: '17 21 * * *' };
