/** Phones save photos as HEIC, which only Safari opens by itself. Everywhere else it is read here, on the phone, with the free libheif. */

const text = (bytes, from, to) => String.fromCharCode(...bytes.slice(from, to));
const BRANDS = /hei[cxsm]|hev[cx]|mif1|msf1/;

/** By content: galleries and chat apps give wrong names and types. */
export const isHeic = (bytes) => text(bytes, 4, 8) === 'ftyp' && BRANDS.test(text(bytes, 8, Math.min(64, new DataView(bytes.buffer, bytes.byteOffset).getUint32(0))));

/** Some phones save Display P3, which has stronger reds and greens than the usual sRGB. */
export function isP3(bytes) {
  const head = text(bytes, 0, 16384);
  const plain = head.indexOf('colrnclx');
  if (plain >= 0 && head.charCodeAt(plain + 8) * 256 + head.charCodeAt(plain + 9) === 12) return true;
  return /colr(prof|rICC)/.test(head) && head.replaceAll('\0', '').includes('Display P3');
}

/** lib: libheif. Returns { data (RGBA), width, height, colorSpace }, the right way up. */
export async function decodeHeic(lib, bytes) {
  const refuse = () => new Error('This HEIC photo could not be opened. Take it again, or send it as JPEG.');
  const decoder = new lib.HeifDecoder();
  let images = [];
  try {
    images = decoder.decode(bytes) || [];
    const image = images.find((i) => i.is_primary()) || images[0];
    if (!image) throw refuse();
    const [width, height] = [image.get_width(), image.get_height()];
    const data = new Uint8ClampedArray(width * height * 4);
    if (!await new Promise((done) => { image.display({ data, width, height }, done); })) throw refuse();
    return { data, width, height, colorSpace: isP3(bytes) ? 'display-p3' : 'srgb' };
  } finally {
    images.forEach((i) => i.free());
    if (decoder.decoder) lib.heif_context_free(decoder.decoder);
  }
}
