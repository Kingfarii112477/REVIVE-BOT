/**
 * The five WhatsApp accounts. Everything else in the system is shared; an account only says
 * which number a customer wrote to, and holds the credentials of that number.
 *
 * Account 1 uses the WHATSAPP_* environment variables until the owner saves its credentials here.
 */
import { config } from '../config.js';
import { many, one, query } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { open, seal } from '../lib/secretBox.js';

export const ACCOUNT_IDS = [1, 2, 3, 4, 5];
const CACHE_MS = 15000;
const ALERT_EVERY_MS = 24 * 3600 * 1000;

let cache = null;
let cacheAt = 0;

function readSecret(sealed, what, row) {
  if (!sealed) return '';
  try {
    return open(sealed);
  } catch {
    logger.warn(`accounts: the saved ${what} of account ${row.id} cannot be read (was JWT_SECRET changed?)`);
    return '';
  }
}

/** Row + usable credentials. Never send this object to the browser: use publicAccount(). */
function resolve(row) {
  const fromEnv = row.id === 1 && !row.token_encrypted;
  const { token_encrypted: sealedToken, app_secret_encrypted: sealedSecret, ...rest } = row;
  const ownSecret = readSecret(sealedSecret, 'app secret', row);
  return {
    ...rest,
    source: fromEnv ? (config.whatsapp.accessToken ? 'environment' : null) : sealedToken ? 'dashboard' : null,
    token: fromEnv ? config.whatsapp.accessToken : readSecret(sealedToken, 'token', row),
    phone_number_id: fromEnv ? config.whatsapp.phoneNumberId || null : row.phone_number_id,
    waba_id: fromEnv ? config.whatsapp.businessAccountId || null : row.waba_id,
    app_secret: ownSecret || config.whatsapp.appSecret,
    own_app_secret: Boolean(sealedSecret),
  };
}

export async function listAccounts({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cacheAt < CACHE_MS) return cache;
  const rows = await many('select * from whatsapp_accounts order by id');
  cache = rows.map(resolve);
  cacheAt = Date.now();
  return cache;
}

export function invalidateAccounts() {
  cache = null;
}

export async function getAccount(id) {
  const a = (await listAccounts()).find((x) => x.id === Number(id));
  if (!a) throw new Error(`WhatsApp account ${id} does not exist`);
  return a;
}

/** Has credentials (it may still be switched off or have an expired token). */
export const isConfigured = (a) => Boolean(a?.token && a.phone_number_id);
export const isActive = (a) => isConfigured(a) && a.enabled;

/** The account a webhook belongs to. Unknown numbers return null: never guess an account. */
export async function accountByPhoneNumberId(phoneNumberId) {
  if (!phoneNumberId) return null;
  const match = (list) => list.find((a) => a.phone_number_id && a.phone_number_id === String(phoneNumberId)) || null;
  // A number connected a moment ago on another server instance may not be in this cache yet.
  return match(await listAccounts()) || match(await listAccounts({ fresh: true }));
}

/** Accounts that can send alerts to the team's own phones, the most reliable first. */
export async function alertAccounts() {
  const doubt = (a) => (['token_expired', 'blocked'].includes(a.status) ? 2 : 0) + (a.platform_status && a.platform_status !== 'CONNECTED' ? 1 : 0);
  return (await listAccounts()).filter(isActive).sort((a, b) => doubt(a) - doubt(b) || a.id - b.id);
}

/** What the dashboard may see: no token, no secret. */
export function publicAccount(a, { credentials = true } = {}) {
  const base = {
    id: a.id, name: a.name, display_phone: a.display_phone, verified_name: a.verified_name, enabled: a.enabled,
    configured: isConfigured(a), status: isConfigured(a) ? a.status : 'not_connected',
  };
  if (!credentials) return base;
  return {
    ...base,
    source: a.source,
    phone_number_id: a.phone_number_id, waba_id: a.waba_id,
    token_hint: a.source === 'environment' ? `…${a.token.slice(-4)}` : a.token_hint,
    token_expires_at: a.token_expires_at, own_app_secret: a.own_app_secret,
    quality_rating: a.quality_rating, platform_status: a.platform_status,
    consecutive_failures: a.consecutive_failures, last_ok_at: a.last_ok_at, last_checked_at: a.last_checked_at,
    last_webhook_at: a.last_webhook_at, last_error: a.last_error, last_error_at: a.last_error_at,
    rate_limited_until: a.rate_limited_until, connected_at: a.connected_at,
  };
}

// ------------------------------------------------------------ health
const RATE_CODES = new Set([4, 80007, 130429, 131048]);
// 133010: the number was never registered with the Cloud API (or was removed from it), so it cannot send anything.
const BLOCKED_CODES = new Set([3, 10, 368, 131031, 131042, 131045, 133010]);

/**
 * What an API failure says about the ACCOUNT. null = only about this message or recipient
 * (e.g. "re-engagement message"), which must not mark the number as broken.
 */
export function classifyFailure(err) {
  const code = Number(err?.details?.code) || 0;
  const status = Number(err?.status);
  if (code === 190 || status === 401) return 'token_expired';
  if (RATE_CODES.has(code) || status === 429) return 'rate_limited';
  if (BLOCKED_CODES.has(code) || (code >= 200 && code < 300) || status === 403) return 'blocked';
  if (err?.name === 'TimeoutError' || (err instanceof TypeError && /fetch failed/i.test(err.message)) || status >= 500) return 'unreachable';
  return null;
}

/** Remember a success at most every five minutes, or at once when the account was in trouble. */
export async function recordSuccess(account) {
  const now = Date.now();
  const calm = account.status === 'connected' && !account.consecutive_failures && account.last_ok_at && now - new Date(account.last_ok_at) < 300_000;
  if (calm) return;
  Object.assign(account, { status: 'connected', consecutive_failures: 0, last_ok_at: new Date(now) });
  await query(
    `update whatsapp_accounts set status = 'connected', consecutive_failures = 0, last_ok_at = now(), rate_limited_until = null where id = $1`,
    [account.id],
  ).catch((err) => logger.warn(`accounts: health not saved: ${err.message}`));
}

const PROBLEM_TEXT = {
  token_expired: 'The access token has expired or was revoked. Connect this number again with a new token (WhatsApp accounts page).',
  blocked: 'Meta is refusing requests for this number, so AI replies may not reach customers either. Answer from the phone, and check the alerts of the Meta app and the account status in WhatsApp Manager',
  error: 'The WhatsApp API could not be reached several times in a row.',
};

export async function recordFailure(account, err) {
  const kind = classifyFailure(err);
  if (!kind) return null;
  const message = String(err.message || err).slice(0, 500);
  try {
    if (kind === 'rate_limited') {
      await query(`update whatsapp_accounts set rate_limited_until = now() + interval '5 minutes', last_error = $2, last_error_at = now() where id = $1`, [account.id, message]);
      return kind;
    }
    const row = await one(
      `update whatsapp_accounts set consecutive_failures = consecutive_failures + 1, last_error = $2, last_error_at = now(),
              status = case when $3 <> 'unreachable' then $3 when consecutive_failures >= 2 then 'error' else status end
        where id = $1 returning status, consecutive_failures, alerted_at`,
      [account.id, message, kind],
    );
    Object.assign(account, { status: row.status, consecutive_failures: row.consecutive_failures });
    if (PROBLEM_TEXT[row.status]) await alertProblem(account, PROBLEM_TEXT[row.status], message);
  } catch (e) {
    logger.warn(`accounts: health not saved: ${e.message}`);
  }
  return kind;
}

/** One dashboard alert per account per day, however many messages fail. */
async function alertProblem(account, text, detail) {
  const first = await one(
    `update whatsapp_accounts set alerted_at = now()
      where id = $1 and (alerted_at is null or alerted_at < now() - make_interval(secs => $2)) returning id`,
    [account.id, ALERT_EVERY_MS / 1000],
  );
  if (!first) return;
  await query('insert into admin_notifications (type, title, body, account_id) values ($1, $2, $3, $4)', [
    'whatsapp_account_problem', `${account.name}: WhatsApp problem`, `${text} (${detail})`.slice(0, 500), account.id,
  ]);
}

const touched = new Map(); // account id -> when this copy of the app last saved it

/** "Last message in" on the accounts page, saved about once a minute. */
export async function touchWebhook(account) {
  if (Date.now() - (touched.get(account.id) || 0) < 60_000) return;
  touched.set(account.id, Date.now());
  await query(
    `update whatsapp_accounts set last_webhook_at = now() where id = $1 and (last_webhook_at is null or last_webhook_at < now() - interval '1 minute')`,
    [account.id],
  );
}

// ------------------------------------------------------------ changes (owner only)
export async function renameAccount(id, { name, enabled }) {
  const set = {};
  if (name !== undefined) set.name = name;
  if (enabled !== undefined) set.enabled = enabled;
  const cols = Object.keys(set);
  if (cols.length) await query(`update whatsapp_accounts set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} where id = $1`, [id, ...cols.map((c) => set[c])]);
  invalidateAccounts();
  return getAccount(id);
}

export async function saveCredentials(id, { token, phoneNumberId, wabaId, appSecret, info, tokenExpiresAt, adminId }) {
  const clash = (await listAccounts({ fresh: true })).find((a) => a.id !== id && a.phone_number_id === phoneNumberId);
  if (clash) throw new HttpError(409, `This Phone Number ID is already connected as ${clash.name}. One number can be connected only once.`);
  await query(
    `update whatsapp_accounts set token_encrypted = $2, token_hint = $3, phone_number_id = $4, waba_id = $5,
            app_secret_encrypted = $6, display_phone = $7, verified_name = $8, quality_rating = $9, platform_status = $10,
            token_expires_at = $11, connected_by = $12, connected_at = now(), status = 'connected', consecutive_failures = 0,
            last_ok_at = now(), last_checked_at = now(), last_error = null, last_error_at = null, alerted_at = null,
            rate_limited_until = null, enabled = true
      where id = $1`,
    [id, seal(token), `…${token.slice(-4)}`, phoneNumberId, wabaId, appSecret ? seal(appSecret) : null,
      info?.display_phone_number || null, info?.verified_name || null, info?.quality_rating || null, info?.status || null,
      tokenExpiresAt || null, adminId || null],
  );
  invalidateAccounts();
  return getAccount(id);
}

/** Forget the credentials. Customers, chats and orders of this account stay. */
export async function removeCredentials(id) {
  await query(
    `update whatsapp_accounts set token_encrypted = null, token_hint = null, app_secret_encrypted = null, token_expires_at = null,
            phone_number_id = null, waba_id = null, status = 'not_connected', consecutive_failures = 0, last_error = null,
            last_error_at = null, alerted_at = null, connected_at = null where id = $1`,
    [id],
  );
  invalidateAccounts();
  return getAccount(id);
}

export async function saveHealth(id, { info, tokenExpiresAt }) {
  await query(
    `update whatsapp_accounts set last_checked_at = now(), display_phone = coalesce($2, display_phone), verified_name = coalesce($3, verified_name),
            quality_rating = coalesce($4, quality_rating), platform_status = coalesce($5, platform_status),
            token_expires_at = case when $7 then $6::timestamptz else token_expires_at end
      where id = $1`,
    [id, info?.display_phone_number || null, info?.verified_name || null, info?.quality_rating || null, info?.status || null,
      tokenExpiresAt || null, tokenExpiresAt !== undefined],
  );
  invalidateAccounts();
}

// ------------------------------------------------------------ access and filters
/**
 * SQL condition for a list of accounts, e.g. accountSql([1, 3], 'c.account_id') → "c.account_id in (1,3)".
 * null = every account. Only the digits 1-5 ever reach the SQL text.
 */
export function accountSql(accounts, column) {
  if (accounts === null || accounts === undefined) return 'true';
  const ids = accounts.map(Number).filter((n) => ACCOUNT_IDS.includes(n));
  return ids.length ? `${column} in (${ids.join(',')})` : 'false';
}

/** May this team member work with this account? */
export function canUseAccount(admin, accountId) {
  return Boolean(admin) && (!admin.account_ids || admin.account_ids.includes(Number(accountId)));
}

/** Accounts a request may see: the chosen one (?account=2) or all the member has access to. null = all. */
export function requestAccounts(req) {
  const wanted = req.query.account;
  if (wanted === undefined || wanted === '' || wanted === 'all') return req.admin.account_ids || null;
  const n = Number(wanted);
  if (!ACCOUNT_IDS.includes(n)) throw new HttpError(400, 'Unknown WhatsApp account');
  if (!canUseAccount(req.admin, n)) throw new HttpError(403, 'You do not have access to this WhatsApp account. Ask the owner.');
  return [n];
}
