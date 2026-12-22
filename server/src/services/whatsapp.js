import { config } from '../config.js';
import { ExternalApiError } from '../lib/errors.js';

/**
 * Minimal official WhatsApp Cloud API (Graph API) client.
 * Docs: https://developers.facebook.com/docs/whatsapp/cloud-api
 */
function base() {
  return `${config.whatsapp.apiBase}/${config.whatsapp.apiVersion}`;
}

export function isWhatsAppConfigured() {
  return Boolean(config.whatsapp.accessToken && config.whatsapp.phoneNumberId);
}

async function graph(method, path, body) {
  if (!config.whatsapp.accessToken) {
    throw new ExternalApiError('WhatsApp', 0, 'WHATSAPP_ACCESS_TOKEN is not configured');
  }
  const res = await fetch(`${base()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.whatsapp.accessToken}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const e = data?.error || {};
    throw new ExternalApiError('WhatsApp', res.status, e.message || res.statusText, {
      code: e.code,
      subcode: e.error_subcode,
      fbtrace_id: e.fbtrace_id,
    });
  }
  return data;
}

async function sendMessage(payload) {
  if (!config.whatsapp.phoneNumberId) {
    throw new ExternalApiError('WhatsApp', 0, 'WHATSAPP_PHONE_NUMBER_ID is not configured');
  }
  const data = await graph('POST', `/${config.whatsapp.phoneNumberId}/messages`, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    ...payload,
  });
  return { waMessageId: data?.messages?.[0]?.id || null, raw: data };
}

export const whatsapp = {
  sendText(to, body) {
    return sendMessage({ to, type: 'text', text: { body: body.slice(0, 4096), preview_url: false } });
  },
  sendImage(to, link, caption) {
    return sendMessage({ to, type: 'image', image: { link, ...(caption ? { caption: caption.slice(0, 1024) } : {}) } });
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
  sendTemplate(to, name, languageCode, bodyParams = []) {
    return sendMessage({
      to,
      type: 'template',
      template: {
        name,
        language: { code: languageCode || 'en' },
        ...(bodyParams.length
          ? { components: [{ type: 'body', parameters: bodyParams.map((t) => ({ type: 'text', text: String(t) })) }] }
          : {}),
      },
    });
  },
  /** Voice note / audio by uploaded media id. voice: true marks it as a voice message (Ogg/Opus, mono). */
  sendAudio(to, mediaId, { voice = true } = {}) {
    return sendMessage({ to, type: 'audio', audio: { id: mediaId, ...(voice ? { voice: true } : {}) } });
  },
  /** Upload media (e.g. a generated voice note) to WhatsApp. Returns the media id (kept by WhatsApp for 30 days). */
  async uploadMedia(buffer, mimeType, filename = 'voice.ogg') {
    if (!config.whatsapp.accessToken || !config.whatsapp.phoneNumberId) {
      throw new ExternalApiError('WhatsApp', 0, 'WhatsApp is not configured');
    }
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    form.append('file', new Blob([buffer], { type: mimeType }), filename);
    const res = await fetch(`${base()}/${config.whatsapp.phoneNumberId}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.whatsapp.accessToken}` },
      body: form,
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.id) {
      const e = data?.error || {};
      throw new ExternalApiError('WhatsApp', res.status, e.message || 'media upload failed', { code: e.code, fbtrace_id: e.fbtrace_id });
    }
    return data.id;
  },
  markRead(messageId) {
    return graph('POST', `/${config.whatsapp.phoneNumberId}/messages`, {
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: messageId,
    });
  },
  /** Download media by id (customer photos and voice notes, or uploaded media). Returns { buffer, mimeType }. */
  async downloadMedia(mediaId, { maxBytes = 16 * 1024 * 1024 } = {}) {
    const meta = await graph('GET', `/${mediaId}`);
    if (meta.file_size && Number(meta.file_size) > maxBytes) throw new ExternalApiError('WhatsApp', 413, 'media file is too large');
    const res = await fetch(meta.url, {
      headers: { Authorization: `Bearer ${config.whatsapp.accessToken}` },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new ExternalApiError('WhatsApp', res.status, 'media download failed');
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > maxBytes) throw new ExternalApiError('WhatsApp', 413, 'media file is too large');
    return { buffer, mimeType: meta.mime_type || res.headers.get('content-type') || 'application/octet-stream' };
  },
  phoneNumberInfo() {
    return graph(
      'GET',
      `/${config.whatsapp.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,name_status`,
    );
  },
  async listTemplates() {
    if (!config.whatsapp.businessAccountId) {
      throw new ExternalApiError('WhatsApp', 0, 'WHATSAPP_BUSINESS_ACCOUNT_ID is not configured');
    }
    const data = await graph(
      'GET',
      `/${config.whatsapp.businessAccountId}/message_templates?fields=name,status,language,category,components&limit=100`,
    );
    return data.data || [];
  },
};
