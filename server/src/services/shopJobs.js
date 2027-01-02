/** The shop's own work in the background, every half hour: photo search, points, messages to other tools, cleaning up. */
import { query } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { collect, deliver } from './automation.js';
import { syncPoints } from './shopClub.js';
import { getFeatures } from './shopFeatures.js';
import { makeLooks } from './shopLooks.js';

const tidy = async () => {
  await query(`delete from automation_outbox where created_at < now() - interval '30 days'`);
  await query(`delete from shop_daily where day < current_date - 400`);
  await query(`delete from shop_searches where day < current_date - 180`);
  await query(`delete from shop_logins where expires_at < now() - interval '1 day'`);
  await query('delete from shop_sessions where expires_at < now()');
  await query(`delete from shop_votes v using shop_battles b where b.id = v.battle_id and b.day < current_date - 2`); // the counts stay, who voted does not
};

export async function runShopJobs({ budgetMs = 120_000 } = {}) {
  const features = await getFeatures({ fresh: true });
  const steps = {
    automation: async () => ({ found: await collect(), ...await deliver() }),
    points: () => syncPoints(),
    tidy,
    looks: () => (features.photo_search ? makeLooks({ limit: 200, budgetMs }) : null),
  };
  const out = {};
  for (const [name, work] of Object.entries(steps)) {
    try { out[name] = (await work()) ?? null; } catch (err) {
      out[name] = { error: err.message };
      await logger.error(`shop.job_${name}`, err);
    }
  }
  return out;
}
