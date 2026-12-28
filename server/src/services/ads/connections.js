/** Logins that can read ad accounts, and the ad accounts they can see. */
import jwt from 'jsonwebtoken';
import { config } from '../../config.js';
import { many, one, query } from '../../db/pool.js';
import { HttpError } from '../../lib/errors.js';
import { open, seal } from '../../lib/secretBox.js';
import { notifyAdmin } from '../notifications.js';
import { adsGet, adsGetAll, isAuthError } from './client.js';

export const SCOPES = ['ads_read', 'business_management'];
const PURPOSE = 'ads-connect';

export const isLoginConfigured = () => Boolean(config.meta.appId && config.whatsapp.appSecret);
export const redirectUri = (baseUrl) => `${config.publicUrl || baseUrl}/api/ads/callback`;
export const toClient = (row) => ({ token: open(row.token_encrypted), useProof: row.use_proof });

/** Facebook Login address. The state is signed, tied to the signed-in person and valid for 15 minutes. */
export function loginUrl(admin, baseUrl) {
  if (!isLoginConfigured()) throw new HttpError(400, 'Facebook Login needs META_APP_ID in Netlify → Environment variables. Connect with a System User token instead.');
  const url = new URL(`${config.meta.dialogBase}/${config.meta.adsApiVersion}/dialog/oauth`);
  url.search = new URLSearchParams({
    client_id: config.meta.appId,
    redirect_uri: redirectUri(baseUrl),
    state: jwt.sign({ sub: String(admin.id), purpose: PURPOSE }, config.jwtSecret, { expiresIn: '15m', issuer: 'revive-pk' }),
    response_type: 'code',
    scope: SCOPES.join(','),
  });
  return url.toString();
}

export async function completeLogin({ admin, code, state, baseUrl }) {
  let payload;
  try {
    payload = jwt.verify(String(state || ''), config.jwtSecret, { issuer: 'revive-pk' });
  } catch {
    throw new HttpError(400, 'The connection link expired. Try again.');
  }
  if (payload.purpose !== PURPOSE || payload.sub !== String(admin.id)) throw new HttpError(400, 'This connection was started by another account.');
  if (!code) throw new HttpError(400, 'Facebook did not send an authorisation code.');
  const exchange = async (params) => {
    const url = new URL(`${config.whatsapp.apiBase}/${config.meta.adsApiVersion}/oauth/access_token`);
    const res = await fetch(url, {
      method: 'POST',
      body: new URLSearchParams({ client_id: config.meta.appId, client_secret: config.whatsapp.appSecret, ...params }),
      signal: AbortSignal.timeout(20000),
    });
    const data = await res.json().catch(() => ({}));
    if (!data.access_token) throw new HttpError(400, `Facebook did not complete the login: ${data.error?.message || res.statusText}`);
    return data.access_token;
  };
  const short = await exchange({ redirect_uri: redirectUri(baseUrl), code: String(code) });
  const long = await exchange({ grant_type: 'fb_exchange_token', fb_exchange_token: short });
  return connect({ token: long, method: 'facebook_login', admin });
}

/** Expiry of the token as Meta reports it; undefined when Meta does not tell. */
async function tokenDetails(conn) {
  try {
    const { data } = await adsGet(conn, 'debug_token', { input_token: conn.token });
    return data || {};
  } catch {
    return {}; // only extra information
  }
}

/** Checks the token with Meta and saves it. Nothing is saved when Meta refuses it or it opens no ad account. */
export async function connect({ token, method = 'token', admin }) {
  const conn = { token: token.trim(), useProof: true };
  let me;
  try {
    me = await adsGet(conn, 'me', { fields: 'id,name' });
  } catch (err) {
    if (isAuthError(err) || !/appsecret_proof/i.test(err.message)) throw refused(err);
    conn.useProof = false; // a token of another Meta app: valid, but our app secret proves nothing about it
    me = await adsGet(conn, 'me', { fields: 'id,name' }).catch((e) => { throw refused(e); });
  }
  const granted = await adsGet(conn, 'me/permissions').then((r) => (r.data || []).filter((p) => p.status === 'granted').map((p) => p.permission), () => null);
  if (granted?.length && !granted.includes('ads_read') && !granted.includes('ads_management')) {
    throw new HttpError(400, 'This token is missing the permission ads_read. Create it again and tick ads_read.');
  }
  const accounts = await readAdAccounts(conn).catch((err) => { throw refused(err); });
  if (!accounts.length) {
    throw new HttpError(400, 'This login has no ad account. In Meta Business settings → Ad accounts, give this person or system user access to the ad account, then try again.');
  }
  const details = await tokenDetails(conn);
  const row = await one(
    `insert into meta_connections (method, meta_user_id, name, app_id, token_encrypted, token_hint, token_expires_at, use_proof, connected_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     on conflict (meta_user_id) do update set method = excluded.method, name = excluded.name, app_id = excluded.app_id,
       token_encrypted = excluded.token_encrypted, token_hint = excluded.token_hint, token_expires_at = excluded.token_expires_at,
       use_proof = excluded.use_proof, connected_by = excluded.connected_by, connected_at = now(), status = 'connected',
       last_error = null, alerted_at = null
     returning id, name`,
    [method, String(me.id), me.name || null, details.app_id ? String(details.app_id) : null, seal(conn.token), `…${conn.token.slice(-4)}`,
      details.expires_at ? new Date(details.expires_at * 1000) : null, conn.useProof, admin?.id || null],
  );
  await saveAdAccounts(row.id, accounts, { claim: true });
  return { id: row.id, name: row.name, accounts: accounts.map((a) => ({ id: a.account_id, name: a.name })), expires_at: details.expires_at ? new Date(details.expires_at * 1000) : null };
}

const refused = (err) => new HttpError(err.status >= 500 || !err.status ? 502 : 400, `Meta did not accept this login: ${err.message}`);

const ACCOUNT_FIELDS = 'account_id,name,currency,timezone_name,account_status,disable_reason,amount_spent,spend_cap,balance';
/** Business names need an extra permission; the accounts are still useful without them. */
const readAdAccounts = (conn) => adsGetAll(conn, 'me/adaccounts', { fields: `${ACCOUNT_FIELDS},business{id,name}` })
  .catch((err) => {
    if (isAuthError(err) || ![10, 100, 200].includes(Number(err.details?.code))) throw err;
    return adsGetAll(conn, 'me/adaccounts', { fields: ACCOUNT_FIELDS });
  });

/** Meta sends account money in the smallest unit; these currencies have none. */
const WHOLE = new Set(['CLP', 'COP', 'CRC', 'HUF', 'ISK', 'IDR', 'JPY', 'KRW', 'PYG', 'TWD', 'VND']);
export const money = (v, currency) => (v === undefined || v === null || v === '' ? null : Number(v) / (WHOLE.has(currency) ? 1 : 100));
/** The same, where Meta writes 0 for "not set". */
export const moneyOrNone = (v, currency) => money(v, currency) || null;

/** claim: take over accounts another connection already reads (after a new login). */
async function saveAdAccounts(connectionId, accounts, { claim = false } = {}) {
  for (const a of accounts) {
    await query(
      `insert into meta_ad_accounts as m (id, connection_id, name, business_id, business_name, currency, timezone, account_status, disable_reason, amount_spent, spend_cap, balance)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       on conflict (id) do update set connection_id = case when $13 then excluded.connection_id else coalesce(m.connection_id, excluded.connection_id) end,
         name = excluded.name, business_id = coalesce(excluded.business_id, m.business_id), business_name = coalesce(excluded.business_name, m.business_name),
         currency = excluded.currency, timezone = excluded.timezone, account_status = excluded.account_status, disable_reason = excluded.disable_reason,
         amount_spent = excluded.amount_spent, spend_cap = excluded.spend_cap, balance = excluded.balance`,
      [String(a.account_id), connectionId, a.name || null, a.business?.id || null, a.business?.name || null, a.currency, a.timezone_name || null,
        a.account_status ?? null, a.disable_reason ?? null, money(a.amount_spent, a.currency), moneyOrNone(a.spend_cap, a.currency), money(a.balance, a.currency), claim],
    );
  }
}

/** Ask every connection again which accounts it can open. One broken login does not stop the others. */
export async function refreshAccounts() {
  for (const row of await many('select * from meta_connections')) {
    try {
      const accounts = await readAdAccounts(toClient(row));
      await saveAdAccounts(row.id, accounts);
      // Access that was taken away: another connection may take the account over; the numbers stay.
      await query('update meta_ad_accounts set connection_id = null where connection_id = $1 and not (id = any($2))', [row.id, accounts.map((a) => String(a.account_id))]);
      await query(`update meta_connections set status = 'connected', last_error = null, alerted_at = null where id = $1`, [row.id]);
    } catch (err) {
      await connectionFailed(row, err);
    }
  }
}

/** The owner hears once that a login stopped working. */
export async function connectionFailed(row, err) {
  const expired = isAuthError(err);
  await query('update meta_connections set status = $2, last_error = $3 where id = $1', [row.id, expired ? 'expired' : 'error', err.message.slice(0, 500)]);
  if (!expired) return;
  const first = await one('update meta_connections set alerted_at = now() where id = $1 and alerted_at is null returning id', [row.id]);
  if (first) await notifyAdmin({ type: 'ads_connection', title: 'Meta ads: the login stopped working', body: `${row.name || 'Meta login'}: ${err.message.slice(0, 300)} Connect it again under Meta ads → Accounts.` });
}

export const listConnections = () => many(
  `select c.id, c.method, c.name, c.token_hint, c.token_expires_at, c.status, c.last_error, c.connected_at, u.email as connected_by,
          (select count(*) from meta_ad_accounts a where a.connection_id = c.id) as accounts
     from meta_connections c left join admin_users u on u.id = c.connected_by order by c.id`);

export async function disconnect(id) {
  const row = await one('delete from meta_connections where id = $1 returning id, name', [id]);
  if (!row) throw new HttpError(404, 'Connection not found');
  return row;
}
