import { config } from '../config.js';
import { ExternalApiError } from '../lib/errors.js';
import { getAccount, isActive, isConfigured, recordFailure, recordSuccess } from './accounts.js';

/**
 * Minimal official WhatsApp Cloud API (Graph API) client.
 * Docs: https://developers.facebook.com/docs/whatsapp/cloud-api
 *
 * There is no "default" number: a client always belongs to one account and uses only that account's
 * token and phone number, so a reply cannot leave through another number.
 */
export const PHONE_FIELDS = 'display_phone_number,verified_name,quality_rating,code_verification_status,name_status,status';
const base = () => `${config.whatsapp.apiBase}/${config.whatsapp.apiVersion}`;

export async function graphRequest(token, method, path, body, { timeout = 20000 } = {}) {
  const res = await fetch(`${base()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) throw graphError(res, data);
  return data;
}

function graphError(res, data, fallback) {
  const e = data?.error || {};
  return new ExternalApiError('WhatsApp', res.status, e.message || fallback || res.statusText, {
    code: e.code, subcode: e.error_subcode, fbtrace_id: e.fbtrace_id,
  });
}

/** Is this account ready to send and receive? */
export async function isWhatsAppConfigured(accountId) {
  return isActive(await getAccount(accountId));
}

/** The client of one account (by id). */
export async function whatsappFor(accountId) {
  return clientFor(await getAccount(accountId));
}

export function clientFor(account) {
  /** Every call reports to this account's health record; one account's trouble never touches the others. */
  async function tracked(fn) {
    if (!isConfigured(account)) throw new ExternalApiError('WhatsApp', 0, `${account.name} is not connected (WhatsApp accounts page)`);
    try {
      const result = await fn();
      await recordSuccess(account);
      return result;
    } catch (err) {
      await recordFailure(account, err);
      throw err;
    }
  }
  const graph = (method, path, body, opts) => tracked(() => graphRequest(account.token, method, path, body, opts));

  async function sendMessage(payload) {
    if (!account.enabled) throw new ExternalApiError('WhatsApp', 0, `${account.name} is switched off (WhatsApp accounts page)`);
    const data = await graph('POST', `/${account.phone_number_id}/messages`, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...payload,
    });
    return { waMessageId: data?.messages?.[0]?.id || null, raw: data };
  }

  return {
    accountId: account.id,
    sendText(to, body) {
      return sendMessage({ to, type: 'text', text: { body: body.slice(0, 4096), preview_url: false } });
    },
    sendImage(to, link, caption) {
      return sendMessage({ to, type: 'image', image: { link, ...(caption ? { caption: caption.slice(0, 1024) } : {}) } });
    },
    /** An image uploaded with uploadMedia, so that it needs no public link. */
    sendImageId(to, mediaId, caption) {
      return sendMessage({ to, type: 'image', image: { id: mediaId, ...(caption ? { caption: caption.slice(0, 1024) } : {}) } });
    },
    /** MP4 (H.264 + AAC), max 16 MB, by public https link. */
    sendVideo(to, link, caption) {
      return sendMessage({ to, type: 'video', video: { link, ...(caption ? { caption: caption.slice(0, 1024) } : {}) } });
    },
    /** Up to 3 quick-reply buttons: [{ id, title }] */
    sendButtons(to, body, buttons) {
      return sendMessage({
        to,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: body.slice(0, 1024) },
          action: {
            buttons: buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title.slice(0, 20) } })),
          },
        },
      });
    },
    /** Approved template (required for business-initiated messages outside the 24h window). */
    sendTemplate(to, name, languageCode, bodyParams = [], { headerImage } = {}) {
      const components = [
        ...(headerImage ? [{ type: 'header', parameters: [{ type: 'image', image: { link: headerImage } }] }] : []),
        ...(bodyParams.length ? [{ type: 'body', parameters: bodyParams.map((t) => ({ type: 'text', text: String(t) })) }] : []),
      ];
      return sendMessage({
        to,
        type: 'template',
        template: {
          name,
          language: { code: languageCode || 'en' },
          ...(components.length ? { components } : {}),
        },
      });
    },
    /** Voice note / audio by uploaded media id. voice: true marks it as a voice message (Ogg/Opus, mono). */
    sendAudio(to, mediaId, { voice = true } = {}) {
      return sendMessage({ to, type: 'audio', audio: { id: mediaId, ...(voice ? { voice: true } : {}) } });
    },
    /** Upload media (e.g. a generated voice note) to WhatsApp. Returns the media id (kept by WhatsApp for 30 days). */
    async uploadMedia(buffer, mimeType, filename = 'voice.ogg') {
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append('type', mimeType);
      form.append('file', new Blob([buffer], { type: mimeType }), filename);
      return tracked(async () => {
        const res = await fetch(`${base()}/${account.phone_number_id}/media`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${account.token}` },
          body: form,
          signal: AbortSignal.timeout(30000),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.id) throw graphError(res, data, 'media upload failed');
        return data.id;
      });
    },
    markRead(messageId) {
      return graph('POST', `/${account.phone_number_id}/messages`, {
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: messageId,
      });
    },
    /** Download media by id (customer photos and voice notes, or uploaded media). Returns { buffer, mimeType }. */
    async downloadMedia(mediaId, { maxBytes = 16 * 1024 * 1024, timeoutMs = 20000 } = {}) {
      const meta = await graph('GET', `/${mediaId}`);
      if (meta.file_size && Number(meta.file_size) > maxBytes) throw new ExternalApiError('WhatsApp', 413, 'media file is too large');
      const res = await fetch(meta.url, {
        headers: { Authorization: `Bearer ${account.token}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new ExternalApiError('WhatsApp', res.status, 'media download failed');
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length > maxBytes) throw new ExternalApiError('WhatsApp', 413, 'media file is too large');
      return { buffer, mimeType: meta.mime_type || res.headers.get('content-type') || 'application/octet-stream' };
    },
    async phoneNumberInfo() {
      return graph('GET', `/${account.phone_number_id}?fields=${PHONE_FIELDS}`);
    },
    async listTemplates() {
      if (!account.waba_id) throw new ExternalApiError('WhatsApp', 0, `${account.name} has no WhatsApp Business Account ID, so its templates cannot be read`);
      const data = await graph('GET', `/${account.waba_id}/message_templates?fields=name,status,language,category,components&limit=100`);
      return data.data || [];
    },
    /** Submit a template to this account's WhatsApp Business Account. Meta reviews it before it can be used. */
    createTemplate({ name, language, category, components }) {
      return graph('POST', `/${account.waba_id}/message_templates`, { name, language, category, components });
    },
  };
}
