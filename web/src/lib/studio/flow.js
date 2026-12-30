/** Google Flow has no connection for other programs: the owner takes the photo and the wording there and brings the picture back. */
import { api } from '../api.js';
import { PICTURE, square } from './stage.js';
import { fromFlow } from './views.js';

export const FLOW_URL = 'https://labs.google/fx/tools/flow';

function draw(image, from, w, h) {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, from.x, from.y, from.w, from.h, 0, 0, w, h);
  return c;
}
const jpeg = (c, quality) => c.convertToBlob({ type: 'image/jpeg', quality });
const small = async (blob) => {
  const image = await createImageBitmap(blob);
  return jpeg(draw(image, { x: 0, y: 0, w: image.width, h: image.height }, 1024, 1280), 0.85);
};

/** The picture from Flow in the size of our photos, and what the AI sees changed on the shoes next to the real photo. Without an answer of the AI: unchecked says why. */
export async function takeFlowPicture(file, real, allowed) {
  const image = await createImageBitmap(file).catch(() => { throw new Error('This file could not be opened as a photo.'); });
  const part = fromFlow(image.width, image.height, PICTURE);
  if (!part) throw new Error('This picture has another shape, and the shoes would be cut. Choose 4:5 or 3:4 in Flow and make it again.');
  if (image.width < 700) throw new Error('This picture is too small. Download it from Flow in full size.');
  const picture = await jpeg(draw(image, part, PICTURE.width, PICTURE.height), 0.93);
  const at = { x: 0, y: Math.round((PICTURE.height - PICTURE.width) / 2), w: PICTURE.width, h: PICTURE.width };
  const { x, y, side } = square(at);
  const thumb = await jpeg(draw(await createImageBitmap(picture), { x, y, w: side, h: side }, 448, 448), 0.8);
  const form = new FormData();
  form.append('files', await small(real), 'real.jpg');
  form.append('files', await small(picture), 'flow.jpg');
  form.append('allowed', JSON.stringify(allowed));
  const check = await api.upload('/ai/studio/compare', form).catch((e) => ({ unchecked: e.status === 429 ? 'the AI limit is used up for now' : e.message }));
  return { picture, thumb, ...check };
}
