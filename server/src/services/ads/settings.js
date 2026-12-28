/** The one row of settings of the ads module (budgets, limits, exchange rates, sync). */
import { one, query } from '../../db/pool.js';
import { HttpError } from '../../lib/errors.js';

export const BASE = 'PKR'; // orders are in rupees, so everything is compared in rupees
export const TZ = 'Asia/Karachi';

export const getAdsSettings = () => one('select * from meta_settings where id = 1');

const FIELDS = ['sync_minutes', 'touch_window_days', 'daily_limit', 'weekly_budget', 'monthly_budget', 'cost_increase_percent', 'no_result_spend', 'auto_reports'];

export async function updateAdsSettings(patch, by) {
  const cols = FIELDS.filter((f) => patch[f] !== undefined);
  if (cols.length) await query(`update meta_settings set ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')} where id = 1`, cols.map((c) => patch[c]));
  if (patch.rate) {
    const { currency, value } = patch.rate;
    if (currency === BASE) throw new HttpError(400, 'Rupees need no exchange rate');
    await query(`update meta_settings set rates = rates || jsonb_build_object($1::text, jsonb_build_object('rate', $2::numeric, 'set_at', now())) where id = 1`, [currency, value]);
  }
  await query('update meta_settings set updated_by = $1, updated_at = now() where id = 1', [by]);
  return getAdsSettings();
}

/** {"PKR": 1, "USD": 280.5}: rupees for one unit. A currency without a rate is absent, so its amounts stay unknown. */
export const rateTable = (settings) => ({ [BASE]: 1, ...Object.fromEntries(Object.entries(settings.rates || {}).map(([c, r]) => [c, Number(r.rate)])) });

/** Calendar day (YYYY-MM-DD) of a moment in a time zone. */
export function dayIn(tz = TZ, at = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  } catch {
    return dayIn(TZ, at); // a time zone name this system does not know
  }
}
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
