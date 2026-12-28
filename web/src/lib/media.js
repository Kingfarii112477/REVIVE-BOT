import { api } from './api.js';

/** Cloudinary thumbnail (smaller, auto format) for gallery grids; other hosts are used as-is. */
export function thumb(url, size = 240) {
  const m = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/.exec(url || '');
  return m ? `${m[1]}c_fill,w_${size},h_${size},q_auto,f_auto/${m[2]}` : url;
}

/** One upload may hold about 4.5 MB when the app runs as functions on Netlify. */
const UPLOAD_BYTES = 4 * 1024 * 1024;

const IMAGE_TYPES = /^image\/(jpeg|png|webp|heic|heif)$/;

/**
 * Shrink a phone photo before upload (max 1600 px, JPEG): faster on mobile data,
 * small enough for WhatsApp, and fixes EXIF rotation. Falls back to the original
 * when the browser cannot decode the format (e.g. HEIC outside Safari).
 */
export async function compressImage(file, { max = 1600, quality = 0.85, background = '#fff' } = {}) {
  if (!IMAGE_TYPES.test(file.type) && !/\.(heic|heif)$/i.test(file.name)) {
    throw new Error(`${file.name}: only JPEG, PNG, WebP or HEIC photos`);
  }
  let source;
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    source = await new Promise((resolve) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }
  if (!source) {
    if (file.size > UPLOAD_BYTES) throw new Error(`${file.name} is over 4 MB and this browser cannot shrink it. Save it as JPEG first.`);
    return file;
  }
  const w = source.width;
  const h = source.height;
  const scale = Math.min(1, max / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background; // behind transparent parts
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close?.();
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
  if (!blob) return file;
  return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
}

export async function compressAll(files) {
  const out = [];
  for (const f of files) out.push(await compressImage(f));
  return out;
}

/** Split photos into uploads that are small enough. */
export function uploadBatches(files, maxBytes = UPLOAD_BYTES) {
  const batches = [];
  let size = 0;
  for (const f of files) {
    if (!batches.length || size + f.size > maxBytes) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1).push(f);
    size += f.size;
  }
  return batches;
}

/** Photos that must travel together (the AI looks at all of them): made smaller until they fit into one upload. */
export async function fitOneUpload(files, maxBytes = UPLOAD_BYTES) {
  let out = files;
  for (const max of [1280, 1024, 800]) {
    if (out.reduce((n, f) => n + f.size, 0) <= maxBytes) break;
    out = await Promise.all(files.map((f) => compressImage(f, { max, quality: 0.8 })));
  }
  return out;
}

export const VIDEO_EXT = ['mp4', 'mov', 'webm', '3gp', 'm4v', 'avi', 'mkv'];
/** Cloudinary's free plan refuses videos over 100 MB; bigger ones are made smaller in the browser first. */
const CLOUDINARY_MB = 100;
const MAX_VIDEO_MB = 1024;
export const VIDEO_STAGES = { shrink: 'Step 1 of 2: making the video smaller. Keep this page open', upload: 'Uploading video' };

export const uploadProductVideo = (productId, file, onProgress) => uploadVideo(`/products/${productId}/videos`, file, onProgress);
/** Video of the shop's home page. `use`: 'hero' (silent loop) or 'section' (with sound). */
export const uploadShopVideo = (use, file, onProgress) => uploadVideo(`/shop-admin/videos/${use}`, file, onProgress);
/** Video of the feed customers swipe through. */
export const uploadFeedVideo = (file, onProgress) => uploadVideo('/shop-admin/feed/videos', file, onProgress);
export const uploadWholesaleVideo = (file, onProgress) => uploadVideo('/wholesale-videos', file, onProgress);
/** Video of the pairs selected for one wholesale buyer. */
export const uploadSelectedVideo = (leadId, file, onProgress) => uploadVideo(`/wholesale-leads/${leadId}/videos`, file, onProgress);

/**
 * Upload a video straight to Cloudinary with a server-issued signature, then record it at the given API path.
 * onProgress gets { stage, value }. The result says silent: true when the sound could not be kept.
 */
async function uploadVideo(path, original, onProgress) {
  let file = original;
  let silent = false;
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!VIDEO_EXT.includes(ext) && !/^video\//.test(file.type)) throw new Error('Choose an MP4, MOV, WebM, 3GP, M4V, AVI or MKV video');
  if (file.size > MAX_VIDEO_MB * 1024 * 1024) throw new Error('Video is larger than 1 GB. Trim it on your phone first.');
  if (file.size > CLOUDINARY_MB * 1024 * 1024) {
    onProgress?.({ stage: 'shrink', value: 0 });
    const { shrinkVideo } = await import('./shrinkVideo.js');
    ({ file, silent } = await shrinkVideo(file, {
      maxBytes: CLOUDINARY_MB * 1024 * 1024,
      onProgress: (value) => onProgress?.({ stage: 'shrink', value }),
    }));
  }
  onProgress?.({ stage: 'upload', value: 0 });
  const sig = await api.post(`${path}/sign`);
  const form = new FormData();
  form.append('file', file);
  form.append('api_key', sig.api_key);
  for (const [k, v] of Object.entries(sig.params)) form.append(k, v);
  form.append('signature', sig.signature);
  const uploaded = await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', sig.upload_url);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.({ stage: 'upload', value: e.loaded / e.total });
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new Error(`Cloudinary upload failed: ${data?.error?.message || xhr.statusText || xhr.status}`));
    };
    xhr.onerror = () => reject(new Error('Upload failed: check your internet connection'));
    xhr.send(form);
  });
  const saved = await api.post(path, {
    public_id: uploaded.public_id, format: uploaded.format, duration: uploaded.duration, bytes: uploaded.bytes, width: uploaded.width, height: uploaded.height,
  });
  return { ...saved, silent };
}

const n = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
export const fileSize = (v) => { const b = n(v); return b === null ? '' : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`; };
export const duration = (v) => { const s = n(v); return s === null ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`; };
