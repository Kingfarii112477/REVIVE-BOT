import logo from '../../assets/studio-logo.webp';
import { logoBox, PICTURE } from './stage.js';

const box = logoBox();
/** The same logo laid over a photo on the page, at the same place. */
export const LOGO = { src: logo, style: { right: `${(box.y / PICTURE.width) * 100}%`, top: `${(box.y / PICTURE.height) * 100}%`, width: `${(box.size / PICTURE.width) * 100}%` } };

let art;
/** The photo with the shop's own logo file in the corner. It is laid on last, so no AI ever draws it. */
export async function withLogo(picture) {
  art ??= fetch(logo).then((r) => r.blob()).then(createImageBitmap);
  art.catch(() => { art = undefined; }); // tried again with the next photo
  const [mark, photo] = await Promise.all([art, createImageBitmap(picture)]);
  const c = new OffscreenCanvas(photo.width, photo.height);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(photo, 0, 0);
  photo.close();
  const { x, y, size } = logoBox(c);
  ctx.drawImage(mark, x, y, size, size);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.93 });
}
