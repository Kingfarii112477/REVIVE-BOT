/** Photos sorted into products: { products: [{ id, photos: [{ index, angle }] }], left: [index] } */

/** Move a photo to product `to` (its id), to a 'new' product, or out of all products (null). */
export function movePhoto(groups, index, to) {
  const photo = groups.products.flatMap((p) => p.photos).find((p) => p.index === index) || { index, angle: 'other', problem: 'none' };
  const products = groups.products.map((p) => ({ ...p, photos: p.photos.filter((x) => x.index !== index) }));
  const left = groups.left.filter((i) => i !== index);
  if (to === null) left.push(index);
  else if (to === 'new') products.push({ id: Math.max(0, ...products.map((p) => p.id)) + 1, looks: '', sure: false, photos: [photo] });
  else products.find((p) => p.id === to).photos.push(photo);
  return { products: products.filter((p) => p.photos.length), left: left.sort((a, b) => a - b) };
}

const hex = async (data) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Name of a set of photos, whatever their order: the server uses it to never make the same draft twice. */
export async function photoKey(files) {
  const each = await Promise.all(files.map(async (f) => hex(await f.arrayBuffer())));
  return hex(new TextEncoder().encode(each.sort().join()));
}
