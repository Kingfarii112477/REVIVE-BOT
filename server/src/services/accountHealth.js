/** Connecting a WhatsApp number and checking that it still works. Every answer here comes from Meta's API. */
import { HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { getAccount, isConfigured, listAccounts, recordFailure, recordSuccess, saveCredentials, saveHealth } from './accounts.js';
import { graphRequest, PHONE_FIELDS } from './whatsapp.js';

const NEEDED_SCOPES = ['whatsapp_business_messaging', 'whatsapp_business_management'];

/** Expiry and permissions of a token, as Meta reports them. null when Meta does not tell. */
export async function inspectToken(token) {
  try {
    const { data } = await graphRequest(token, 'GET', `/debug_token?input_token=${encodeURIComponent(token)}`);
    if (!data || data.is_valid === undefined) return null;
    return {
      valid: data.is_valid,
      expiresAt: data.expires_at ? new Date(data.expires_at * 1000) : null, // 0 = never expires
      scopes: Array.isArray(data.scopes) ? data.scopes : null,
      type: data.type || null,
    };
  } catch {
    return null; // only extra information: a failure here says nothing about the number
  }
}

const explain = (err, what) => {
  const code = err.details?.code;
  if (code === 190 || err.status === 401) return new HttpError(400, `Meta did not accept the access token: ${err.message}`);
  if (err.status >= 400 && err.status < 500) return new HttpError(400, `${what}: ${err.message}`);
  return new HttpError(502, `Meta could not be reached (${err.message}). Nothing was saved, please try again.`);
};

/**
 * Check the credentials with Meta, subscribe our app to the number's messages, then save.
 * Nothing is saved when Meta rejects any part.
 */
export async function connectAccount(id, { token, phoneNumberId, wabaId, appSecret, adminId }) {
  let info;
  try {
    info = await graphRequest(token, 'GET', `/${phoneNumberId}?fields=${PHONE_FIELDS}`);
  } catch (err) {
    throw explain(err, 'This token cannot open this Phone Number ID');
  }
  if (!info.display_phone_number) throw new HttpError(400, 'This ID is not a WhatsApp phone number. Copy the "Phone number ID" (not the phone number itself).');

  let numbers;
  try {
    numbers = await graphRequest(token, 'GET', `/${wabaId}/phone_numbers?fields=id,display_phone_number&limit=100`);
  } catch (err) {
    throw explain(err, 'This token cannot open this WhatsApp Business Account ID');
  }
  if (!(numbers.data || []).some((n) => String(n.id) === phoneNumberId)) {
    throw new HttpError(400, `The number ${info.display_phone_number} does not belong to WhatsApp Business Account ${wabaId}. Check the two IDs.`);
  }

  const details = await inspectToken(token);
  if (details?.valid === false) throw new HttpError(400, 'Meta reports that this access token is not valid');
  const missing = details?.scopes ? NEEDED_SCOPES.filter((s) => !details.scopes.includes(s)) : [];
  if (missing.length) throw new HttpError(400, `The token is missing the permission ${missing.join(' and ')}. Create it again with both WhatsApp permissions ticked.`);

  // Without this subscription Meta never sends this account's messages to our webhook.
  try {
    await graphRequest(token, 'POST', `/${wabaId}/subscribed_apps`);
  } catch (err) {
    throw explain(err, 'Messages of this account could not be connected to our webhook');
  }

  const account = await saveCredentials(id, {
    token, phoneNumberId, wabaId, appSecret, info, tokenExpiresAt: details?.expiresAt || null, adminId,
  });
  const warnings = [];
  if (details?.expiresAt) warnings.push(`This token expires on ${details.expiresAt.toISOString().slice(0, 10)}. Use a permanent System User token so the number does not stop.`);
  if (info.status && info.status !== 'CONNECTED') warnings.push(`Meta shows this number as ${info.status}: finish its registration before it can send messages.`);
  return { account, warnings };
}

/** Live check of one number. Never throws: the result says what is wrong. */
export async function checkAccount(id) {
  const account = await getAccount(id);
  if (!isConfigured(account)) return { id, ok: false, status: 'not_connected', error: `${account.name} is not connected` };
  try {
    const info = await graphRequest(account.token, 'GET', `/${account.phone_number_id}?fields=${PHONE_FIELDS}`);
    const token = await inspectToken(account.token);
    await recordSuccess(account);
    await saveHealth(id, { info, tokenExpiresAt: token ? token.expiresAt : undefined });
    return { id, ok: true, status: 'connected', phone: info, token_expires_at: token?.expiresAt || null };
  } catch (err) {
    await recordFailure(account, err);
    await saveHealth(id, {}).catch(() => {});
    return { id, ok: false, status: (await getAccount(id)).status, error: err.message };
  }
}

/** All numbers at the same time and independently: a slow or broken one does not delay the others. */
export async function checkAllAccounts() {
  const accounts = (await listAccounts({ fresh: true })).filter((a) => isConfigured(a) && a.enabled);
  const results = await Promise.allSettled(accounts.map((a) => checkAccount(a.id)));
  return results.map((r, i) => {
    if (r.status === 'fulfilled') return { id: r.value.id, ok: r.value.ok, status: r.value.status };
    logger.warn(`accounts: check of ${accounts[i].id} failed: ${r.reason?.message}`);
    return { id: accounts[i].id, ok: false, status: 'error' };
  });
}

/** Register a verified number with the Cloud API (sets its two-step verification PIN). */
export async function registerNumber(id, pin) {
  const account = await getAccount(id);
  if (!isConfigured(account)) throw new HttpError(400, 'Connect this account first');
  try {
    await graphRequest(account.token, 'POST', `/${account.phone_number_id}/register`, { messaging_product: 'whatsapp', pin });
  } catch (err) {
    throw explain(err, 'Meta did not register this number');
  }
  return checkAccount(id);
}
