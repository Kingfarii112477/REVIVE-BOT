/** The social autopilot: one run every half hour (netlify/functions/cron.mjs). Off until the owner switches it on. */
import { one, query } from '../../db/pool.js';
import { logger } from '../../lib/logger.js';
import { handleComments } from './comments.js';
import { planDay, publishDue } from './publish.js';
import { dailyReport } from './report.js';
import { chosenPage, clock, connectedAccounts, getAutopilot, postingAccounts } from './settings.js';

const LOCK = 'autopilot';

async function work(now, budgetMs) {
  const locked = await one(
    `insert into job_locks (name, locked_until) values ('${LOCK}', now() + interval '14 minutes')
     on conflict (name) do update set locked_until = excluded.locked_until where job_locks.locked_until <= now() returning name`);
  if (!locked) return { skipped: 'already running' };
  const deadline = Date.now() + budgetMs;
  const result = {};
  const step = async (name, fn) => {
    try {
      result[name] = await fn();
    } catch (err) {
      await logger.error(`autopilot.${name}`, err);
    }
  };
  try {
    const settings = await getAutopilot();
    const accounts = await connectedAccounts();
    if (settings.enabled) await step('planned', () => planDay(settings, postingAccounts(settings, accounts), now));
    await step('published', () => publishDue(now, { deadline }));
    const page = chosenPage(settings, accounts);
    const mine = accounts.filter((a) => a.page_id === page);
    if ((settings.enabled || settings.auto_reply) && mine.length) await step('comments', () => handleComments(settings, mine, now, { deadline }));
    if (settings.enabled && mine.length) await step('report', () => dailyReport(settings, mine, now));
    return result;
  } finally {
    await query(`update job_locks set locked_until = now() where name = '${LOCK}'`).catch(() => {});
  }
}

let current = Promise.resolve();
/** Runs in this process follow each other; another process is kept out by the lock. */
export function runAutopilot({ now = clock.now(), budgetMs = 10 * 60 * 1000 } = {}) {
  current = current.then(() => work(now, budgetMs)).catch((err) => logger.error('autopilot', err).then(() => ({ error: err.message })));
  return current;
}
