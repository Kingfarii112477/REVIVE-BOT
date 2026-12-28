/**
 * Read-only client for Meta's Marketing API. It can only send GET requests: nothing in this app can start,
 * stop or change an ad. The token travels in the Authorization header, so it is not part of logged addresses.
 */
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { ExternalApiError } from '../../lib/errors.js';

const RATE_CODES = new Set([4, 17, 32, 341, 613]);
const AUTH_CODES = new Set([102, 190]);
const wait = (ms) => new Promise((r) => setTimeout(r, config.isTest ? 1 : ms));

export const isRateLimit = (err) => {
  const code = Number(err?.details?.code);
  return RATE_CODES.has(code) || (code >= 80000 && code <= 80014) || err?.status === 429;
};
export const isAuthError = (err) => AUTH_CODES.has(Number(err?.details?.code));
const isTransient = (err) => !isRateLimit(err) && !isAuthError(err)
  && (err.details?.transient || err.status >= 500 || err.status === 0 || [1, 2].includes(Number(err.details?.code)));
const tooMuchData = (err) => /reduce the amount of data/i.test(err?.message || '');

/** Minutes until Meta accepts calls again, as its usage header tells; 60 when it does not. */
function minutesToWait(res) {
  try {
    const usage = JSON.parse(res.headers.get('x-business-use-case-usage') || '{}');
    const times = Object.values(usage).flat().map((u) => Number(u.estimated_time_to_regain_access) || 0);
    return Math.min(Math.max(...times, 0) || 60, 24 * 60);
  } catch {
    return 60;
  }
}

/** conn: { token, useProof }. One GET request; temporary errors are tried again twice. */
export async function adsGet(conn, path, params = {}) {
  const url = new URL(`${config.whatsapp.apiBase}/${config.meta.adsApiVersion}/${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  if (conn.useProof) url.searchParams.set('appsecret_proof', crypto.createHmac('sha256', config.whatsapp.appSecret).update(conn.token).digest('hex'));
  for (let attempt = 0; ; attempt++) {
    try {
      return await request(url, conn.token);
    } catch (err) {
      if (attempt >= 2 || tooMuchData(err) || !isTransient(err)) throw err;
      await wait(1000 * 3 ** attempt);
    }
  }
}

async function request(url, token) {
  let res;
  let data;
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(45000) });
    data = await res.json();
  } catch (err) {
    if (res?.ok === false) data = {};
    else throw new ExternalApiError('Meta', res?.status || 0, `no usable answer (${err.message})`, { transient: true });
  }
  if (res.ok && !data.error) return data;
  const e = data.error || {};
  const err = new ExternalApiError('Meta', res.status, e.error_user_msg || e.message || res.statusText, {
    code: e.code, subcode: e.error_subcode, transient: e.is_transient, fbtrace_id: e.fbtrace_id,
  });
  if (isRateLimit(err)) err.details.waitMinutes = minutesToWait(res);
  throw err;
}

/** All pages of a list. The page size is halved when Meta finds an answer too large. */
export async function adsGetAll(conn, path, params = {}, { limit = 100, maxPages = 200 } = {}) {
  const rows = [];
  let after;
  let size = limit;
  for (let page = 0; page < maxPages; page++) {
    let data;
    try {
      data = await adsGet(conn, path, { ...params, limit: size, after });
    } catch (err) {
      if (!tooMuchData(err) || size <= 5) throw err;
      size = Math.floor(size / 2);
      page--;
      continue;
    }
    rows.push(...(data.data || []));
    // paging.next holds the token in its address, so only the cursor is used.
    after = data.paging?.next ? data.paging.cursors?.after : null;
    if (!after) return rows;
  }
  throw new ExternalApiError('Meta', 200, `${path}: the list is longer than ${maxPages} pages`);
}
