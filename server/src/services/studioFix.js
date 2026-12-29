import { config } from '../config.js';
import { ExternalApiError, HttpError } from '../lib/errors.js';
import { deleteImage, isCloudinaryConfigured, uploadImage } from './cloudinary.js';

/** Studio photos put right by Google's picture AI (Nano Banana), reached through the shop's own Cloudinary account and its free credits. */
const MODEL = 'nano-banana-2.1-edit';
const TASK = /^[a-f0-9]{1,256}$/;
const REF = /^[\w-]{1,120}$/;

// Dirt, stains and wear are not in this list on purpose: customers must see them.
const JOBS = {
  laces: 'Tie the shoelaces of each shoe whose laces are loose into one small neat bow that lies on top of the lacing. Keep the laces threaded through every hole and loop they go through now. No loose lace may hang over the shoe.',
  tongue: 'Pull the tongue of the shoe up into its normal place.',
  tag: 'Remove the price tag or sticker that hangs on the shoe.',
  paper: 'Remove the paper or plastic that sticks out of the shoe.',
  hand: 'Remove the hand and fingers. Where they covered the background, continue the background.',
};
export const AI_FIXES = Object.keys(JOBS);

const prompt = (what) => `Edit photo [1] of real second-hand shoes. Change ONLY this:
${what.map((w) => `- ${JOBS[w]}`).join('\n')}
Keep everything else exactly as it is, pixel for pixel: same camera angle, same position and size in the frame, same shoe shape, colours, logos, stitching, material texture, creases, scratches, stains and dirt, same background, light and shadow. Do not clean, repair, smooth or beautify the shoe. Its marks must stay visible.`;

const folder = () => `${config.cloudinary.folder}/studio-temp`;
const drop = (ref) => deleteImage(`${folder()}/${ref}`).catch(() => {}); // a leftover copy is harmless

const creditsOf = (limits) => {
  const q = limits?.addons_quota?.find((x) => x.type === 'image_generation');
  return q && Number.isFinite(q.remaining) ? { left: q.remaining, of: q.limit } : null;
};

async function call(path, body) {
  const base = `${config.cloudinary.apiBase.replace(/\/v1_1$/, '')}/v2/generate/${config.cloudinary.cloudName}`;
  const res = await fetch(`${base}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: `Basic ${Buffer.from(`${config.cloudinary.apiKey}:${config.cloudinary.apiSecret}`).toString('base64')}`,
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 402 || data.error?.code === 'MG_00602' || creditsOf(data.limits)?.left === 0) {
    throw new HttpError(429, 'The free AI picture credits are used up for now. Nothing is charged. Put the shoe right by hand and take the photo again, or try later.');
  }
  throw new ExternalApiError('Cloudinary', res.status, data.error?.message || res.statusText);
}

/** Starts the work; it takes about half a minute. Returns { task, ref } to ask for the result. */
export async function startFix(image, what) {
  if (!isCloudinaryConfigured()) throw new HttpError(400, 'The picture AI needs the Cloudinary keys. Add them in Netlify → Environment variables.');
  const photo = await uploadImage(image.buffer, image.mimeType, 'photo.jpg', folder());
  const ref = photo.publicId.split('/').pop();
  try {
    const { data } = await call('image_to_image', {
      prompt: prompt(what),
      reference_images: [{ source_type: 'managed_asset', asset_id: photo.assetId }],
      model: { id: MODEL },
      image_size: { aspect_ratio: '1:1', resolution: '1K' },
      format: 'jpeg',
      target: { target_type: 'temporary' },
      async: true,
    });
    if (!TASK.test(data?.task_id || '')) throw new ExternalApiError('Cloudinary', 502, 'The picture AI gave no answer. Try again.');
    return { task: data.task_id, ref };
  } catch (err) {
    await drop(ref);
    throw err;
  }
}

export async function fixResult(task, ref) {
  if (!TASK.test(task) || !REF.test(ref)) throw new HttpError(400, 'Unknown picture');
  const { data } = await call(`tasks/${task}`);
  if (data?.status === 'failed') {
    await drop(ref);
    return { status: 'failed' };
  }
  if (data?.status !== 'completed') return { status: 'working' };
  const asset = data.result.assets[0];
  const res = await fetch(asset.storage.secure_url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new ExternalApiError('Cloudinary', res.status, 'The finished picture could not be loaded');
  const image = Buffer.from(await res.arrayBuffer()).toString('base64');
  await drop(ref);
  return { status: 'done', image: `data:image/${asset.format === 'png' ? 'png' : 'jpeg'};base64,${image}`, credits: creditsOf(data.limits) };
}
