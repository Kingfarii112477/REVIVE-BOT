import { api } from '../api.js';
import { changedBy } from './edit.js';
import { square } from './stage.js';

/** What the picture AI may put right. Dirt and wear are not here: the customer must see them. */
export const AI_FIXES = ['laces', 'tongue', 'tag', 'paper', 'hand'];
const MOST = 0.15; // of the square around the shoes; more than this is another picture, not a repair
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

function canvas(w, h) {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  return [c, ctx];
}
const jpeg = (c, quality) => c.convertToBlob({ type: 'image/jpeg', quality });

/** Only the changed places of the AI picture go into the studio photo. Returns { picture, thumb }. */
export async function takeChanges(picture, ai, at) {
  const [photo, edited] = await Promise.all([createImageBitmap(picture), createImageBitmap(ai)]);
  const { x, y, side } = square(at);
  const [out, o] = canvas(photo.width, photo.height);
  o.drawImage(photo, 0, 0);
  const [patch, p] = canvas(side, side);
  p.drawImage(edited, 0, 0, side, side);
  const px = p.getImageData(0, 0, side, side);
  const { alpha, share } = changedBy(o.getImageData(x, y, side, side).data, px.data, side, side);
  if (!share) throw new Error('The AI changed nothing on this photo. Put the shoe right by hand and take it again.');
  if (share > MOST) throw new Error('The AI changed more than it was asked to, so its picture is not used. Try once more, or take the photo again.');
  for (let i = 0; i < alpha.length; i++) px.data[i * 4 + 3] = alpha[i];
  p.putImageData(px, 0, 0);
  o.drawImage(patch, x, y);
  const [thumb, t] = canvas(448, 448);
  t.drawImage(out, x, y, side, side, 0, 0, 448, 448);
  return { picture: await jpeg(out, 0.92), thumb: await jpeg(thumb, 0.8) };
}

/** One studio photo put right by the AI: { picture, thumb, credits }. Takes about half a minute; nothing is used before the owner says yes. */
export async function askForPicture({ picture, at, what }) {
  const photo = await createImageBitmap(picture);
  const { x, y, side } = square(at);
  const [crop, c] = canvas(side, side);
  c.drawImage(photo, x, y, side, side, 0, 0, side, side);
  const form = new FormData();
  form.append('files', await jpeg(crop, 0.92), 'photo.jpg');
  form.append('what', JSON.stringify(what));
  const { task, ref } = await api.upload('/ai/studio/fix', form);
  let misses = 0;
  for (let i = 0; i < 60; i++) {
    await pause(3000);
    let r;
    try {
      r = await api.get(`/ai/studio/fix/${task}?ref=${encodeURIComponent(ref)}`);
      misses = 0;
    } catch (e) {
      if (++misses > 3) throw e;
      continue;
    }
    if (r.status === 'failed') throw new Error('The AI could not make this picture. Try again, or take the photo again.');
    if (r.status === 'done') {
      const bytes = Uint8Array.from(atob(r.image.split(',')[1]), (ch) => ch.charCodeAt(0));
      return { ...(await takeChanges(picture, new Blob([bytes]), at)), credits: r.credits };
    }
  }
  throw new Error('The AI took too long. Try again later.');
}
