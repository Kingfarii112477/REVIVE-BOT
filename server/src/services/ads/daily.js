/** What happens after new numbers arrived: alerts, and the report of the finished day, week or month. */
import { one } from '../../db/pool.js';
import { checkAlerts } from './alerts.js';
import { createReport } from './director.js';
import { addDays, dayIn, getAdsSettings, TZ } from './settings.js';

const REPORT_HOUR = 8; // reports are written in the morning, when yesterday's numbers have settled

/** Reports that are due today: yesterday; on Monday also the week; on the 1st also the month. */
export function dueReports(today) {
  const yesterday = addDays(today, -1);
  const list = [{ kind: 'daily', from: yesterday, to: yesterday }];
  if (new Date(`${today}T00:00:00Z`).getUTCDay() === 1) list.push({ kind: 'weekly', from: addDays(today, -7), to: yesterday });
  if (today.endsWith('-01')) list.push({ kind: 'monthly', from: `${yesterday.slice(0, 8)}01`, to: yesterday });
  return list;
}

export async function afterSync(now = new Date()) {
  const alerts = await checkAlerts();
  const reports = [];
  const settings = await getAdsSettings();
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(now));
  if (settings.auto_reports && hour >= REPORT_HOUR) {
    for (const r of dueReports(dayIn(TZ, now))) {
      if (await one('select 1 from meta_reports where kind = $1 and period_from = $2 and period_to = $3', [r.kind, r.from, r.to])) continue;
      const spent = await one('select 1 from meta_daily_insights where day between $1 and $2 and spend > 0 limit 1', [r.from, r.to]);
      if (!spent) continue; // nothing was advertised: no report, no AI call
      reports.push((await createReport(r)).id);
    }
  }
  return { alerts, reports };
}
