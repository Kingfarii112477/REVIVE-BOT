import crypto from 'node:crypto';
import { config } from '../config.js';
import { ExternalApiError } from '../lib/errors.js';
import { VIDEO_FORMATS } from '../lib/media.js';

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

async function call(path, form, timeoutMs = 60000) {
  const res = await fetch(`${config.cloudinary.apiBase}/${config.cloudinary.cloudName}${path}`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ExternalApiError('Cloudinary', res.status, data?.error?.message || res.statusText);
  return data;
}

export async function uploadImage(buffer, mimeType, filename = 'product.jpg', folder = config.cloudinary.folder) {
  if (!isCloudinaryConfigured()) throw new ExternalApiError('Cloudinary', 0, 'Cloudinary credentials are not configured');
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { folder, timestamp };
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mimeType }), filename);
  form.append('api_key', config.cloudinary.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', folder);
  form.append('signature', sign(params));
  const data = await call('/image/upload', form);
  return { url: data.secure_url, publicId: data.public_id, assetId: data.asset_id, width: data.width ?? null, height: data.height ?? null };
}

export async function deleteImage(publicId) {
  return deleteMedia(publicId, 'image');
}

export async function deleteMedia(publicId, resourceType = 'image') {
  if (!isCloudinaryConfigured() || !publicId) return;
  const timestamp = Math.floor(Date.now() / 1000);
  const form = new FormData();
  form.append('public_id', publicId);
  form.append('api_key', config.cloudinary.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('invalidate', 'true');
  form.append('signature', sign({ invalidate: 'true', public_id: publicId, timestamp }));
  await call(`/${resourceType === 'video' ? 'video' : 'image'}/destroy`, form);
}

/**
 * Signature for a browser-to-Cloudinary video upload. Large videos never pass through this server
 * (hosting platforms cap request size), and the API secret never leaves it: the browser only gets
 * a signature that is valid for this folder, these formats and the next hour.
 */
export function signVideoUpload({ eager, folder = videoFolder() }) {
  if (!isCloudinaryConfigured()) throw new ExternalApiError('Cloudinary', 0, 'Cloudinary credentials are not configured');
  const timestamp = Math.floor(Date.now() / 1000);
  const params = {
    allowed_formats: VIDEO_FORMATS.join(','),
    eager,
    eager_async: 'true',
    folder,
    timestamp,
  };
  return {
    upload_url: `${config.cloudinary.apiBase}/${config.cloudinary.cloudName}/video/upload`,
    cloud_name: config.cloudinary.cloudName,
    api_key: config.cloudinary.apiKey,
    params: { ...params, timestamp: String(timestamp) },
    signature: sign(params),
    max_bytes: 100 * 1024 * 1024,
  };
}

/** Upload a video this server holds (one that arrived on WhatsApp). `eager`: the copy that will play, prepared right away. */
export async function uploadVideo(buffer, mimeType, { folder, eager }) {
  if (!isCloudinaryConfigured()) throw new ExternalApiError('Cloudinary', 0, 'Cloudinary credentials are not configured');
  const params = { eager, eager_async: 'true', folder, timestamp: Math.floor(Date.now() / 1000) };
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mimeType }), 'video.mp4');
  form.append('api_key', config.cloudinary.apiKey);
  for (const [k, v] of Object.entries(params)) form.append(k, String(v));
  form.append('signature', sign(params));
  const data = await call('/video/upload', form, 300_000);
  return { publicId: data.public_id, width: data.width ?? null, height: data.height ?? null, duration: data.duration ?? null };
}

export const videoFolder = () => `${config.cloudinary.folder}/videos`;
/** Pictures of the 360° views. */
export const spinFolder = () => `${config.cloudinary.folder}/spin`;
/** Photos and videos of the shop's home page. */
export const shopFolder = () => `${config.cloudinary.folder}/shop`;

/**
 * Store a video that is already online (a social media post): Cloudinary downloads it itself,
 * so the file never passes through this server.
 */
export async function uploadVideoFromUrl(sourceUrl) {
  if (!isCloudinaryConfigured()) throw new ExternalApiError('Cloudinary', 0, 'Cloudinary credentials are not configured');
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = videoFolder();
  const form = new FormData();
  form.append('file', sourceUrl);
  form.append('api_key', config.cloudinary.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', folder);
  form.append('signature', sign({ folder, timestamp }));
  const data = await call('/video/upload', form);
  return {
    url: data.secure_url,
    publicId: data.public_id,
    thumbnailUrl: data.secure_url ? data.secure_url.replace(/\.[a-z0-9]+$/i, '.jpg') : null,
    duration: data.duration ?? null,
    bytes: data.bytes ?? null,
  };
}
