/** Settings of the social autopilot, the accounts it may use and Pakistan time. */
import { z } from 'zod';
import { many, one, query } from '../../db/pool.js';
import { HttpError } from '../../lib/errors.js';
import { dayIn } from '../ads/settings.js';

export const KINDS = ['product', 'engagement', 'campaign', 'reel'];
export const PLAN_TIME = '09:00';
/** What each platform needs before it can be used, as granted in the Facebook window. */
const NEEDS = {
  facebook: { post: 'pages_manage_posts', reply: 'pages_manage_engagement' },
  instagram: { post: 'instagram_content_publish', reply: 'instagram_manage_comments' },
};

/** The time the autopilot works by. The tests set it. */
export const clock = { now: () => new Date() };

/** A clock time of a day in Pakistan (UTC+5, no summer time) as a moment. */
export const moment = (day, time) => new Date(`${day}T${time}:00+05:00`);
export const today = (now) => dayIn(undefined, now);

const time = z.string().regex(/^([01]\d|2[0-3]):(00|30)$/, 'Use a full or a half hour, like 11:00 or 17:30');
const schema = z.object({
  enabled: z.boolean(),
  auto_reply: z.boolean(),
  page_id: z.string().max(40).nullable(),
  facebook: z.boolean(),
  instagram: z.boolean(),
  language: z.enum(['roman_urdu', 'urdu', 'english']),
  show_price: z.boolean(),
  slots: z.array(z.object({ time, kind: z.enum(KINDS) })).max(6, 'At most 6 posts a day')
    .refine((l) => new Set(l.map((s) => s.time)).size === l.length, 'Two posts have the same time')
    .transform((l) => [...l].sort((a, b) => a.time.localeCompare(b.time))),
  report_time: time,
}).partial().strict();

export const getAutopilot = () => one('select * from social_autopilot where id = 1');

/** Connected accounts with what each is allowed to do. The token stays on the server. */
export async function connectedAccounts() {
  const rows = await many('select id::int as id, platform, external_id, name, username, page_id, scopes, last_error from social_accounts order by page_id, platform');
  return rows.map(({ scopes, ...a }) => ({
    ...a, can_post: Boolean(scopes?.includes(NEEDS[a.platform].post)), can_reply: Boolean(scopes?.includes(NEEDS[a.platform].reply)),
    missing: Object.values(NEEDS[a.platform]).filter((s) => !scopes?.includes(s)),
  }));
}

/** The Page the autopilot works on: the chosen one, or the only one that is connected for posting. */
export function chosenPage(settings, accounts) {
  const pages = [...new Set(accounts.filter((a) => a.can_post).map((a) => a.page_id))];
  if (settings.page_id) return pages.includes(settings.page_id) ? settings.page_id : null;
  return pages.length === 1 ? pages[0] : null;
}

/** Accounts the posts go to. An error says what is missing. */
export function postingAccounts(settings, accounts) {
  const page = chosenPage(settings, accounts);
  if (!page) {
    throw new HttpError(400, accounts.some((a) => a.can_post)
      ? 'Several Pages are connected. Choose the Page the posts go to.'
      : 'Connect Facebook and Instagram for posting first.');
  }
  const list = accounts.filter((a) => a.page_id === page && a.can_post && settings[a.platform]);
  if (!list.length) throw new HttpError(400, 'Choose Facebook, Instagram or both. An account that is not listed as "can post" must be connected again.');
  return list;
}

export async function saveAutopilot(input, by) {
  const patch = schema.parse(input);
  const was = await getAutopilot();
  const next = { ...was, ...patch };
  const accounts = await connectedAccounts();
  if (patch.page_id && !accounts.some((a) => a.page_id === patch.page_id && a.can_post)) throw new HttpError(400, 'This Page is not connected for posting');
  if (next.enabled) postingAccounts(next, accounts);
  if (next.auto_reply && !accounts.some((a) => a.page_id === chosenPage(next, accounts) && a.can_reply)) {
    throw new HttpError(400, 'Connect Facebook and Instagram again and allow comments first.');
  }
  if (next.auto_reply && !was.auto_reply) patch.reply_since = clock.now();
  const cols = Object.keys(patch);
  if (cols.length) {
    await query(`update social_autopilot set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_by = $1, updated_at = now() where id = 1`,
      [by, ...cols.map((c) => (c === 'slots' ? JSON.stringify(patch[c]) : patch[c]))]);
  }
  return getAutopilot();
}
