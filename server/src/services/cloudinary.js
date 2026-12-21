import crypto from 'node:crypto';
import { config } from '../config.js';
import { ExternalApiError } from '../lib/errors.js';

/** Signed Cloudinary uploads (server-side only; secret never reaches the browser). */
export function isCloudinaryConfigured() {
  const c = config.cloudinary;
  return Boolean(c.cloudName && c.apiKey && c.apiSecret);
}

function sign(params) {
  const toSign = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return crypto.createHash('sha1').update(toSign + config.cloudinary.apiSecret).digest('hex');
}

async function call(path, form) {
  const res = await fetch(`${config.cloudinary.apiBase}/${config.cloudinary.cloudName}${path}`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(60000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ExternalApiError('Cloudinary', res.status, data?.error?.message || res.statusText);
  return data;
}

export async function uploadImage(buffer, mimeType, filename = 'product.jpg') {
  if (!isCloudinaryConfigured()) throw new ExternalApiError('Cloudinary', 0, 'Cloudinary credentials are not configured');
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { folder: config.cloudinary.folder, timestamp };
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mimeType }), filename);
  form.append('api_key', config.cloudinary.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', config.cloudinary.folder);
  form.append('signature', sign(params));
  const data = await call('/image/upload', form);
  return { url: data.secure_url, publicId: data.public_id };
}

export async function deleteImage(publicId) {
  if (!isCloudinaryConfigured() || !publicId) return;
  const timestamp = Math.floor(Date.now() / 1000);
  const form = new FormData();
  form.append('public_id', publicId);
  form.append('api_key', config.cloudinary.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('signature', sign({ public_id: publicId, timestamp }));
  await call('/image/destroy', form);
}
