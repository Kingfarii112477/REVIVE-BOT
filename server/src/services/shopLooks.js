/**
 * The photo search of the shop knows OUR photos as numbers (product_looks). They are made here, a few at a time in the
 * background, with a small open network. A customer's own photo is described on their phone and never comes to this server.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { img } from '../../../netlify/public/shop/lib.js';
import { describe, readSpace, WIDTH } from '../../../netlify/public/shop/eye/look.js';
import { SIDE, unpack } from '../../../netlify/public/shop/eye/net.js';
import { config } from '../config.js';
import { many, query } from '../db/pool.js';

const PHOTOS = 4; // of each pair: the sole and details say little about the whole shoe
const MODEL = { net: 'eye-1.bin', space: 'space-1.bin' };
const folder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../netlify/public/shop/eye');

/** On Netlify the files are on the CDN and not in the function. */
async function asset(name) {
  const b = await fs.readFile(path.join(folder, name)).catch(async () => {
    const r = await fetch(`${config.publicUrl}/shop/eye/${name}`, { signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`${name}: ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  });
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}
let eye = null;
const open = () => (eye ??= Promise.all([asset(MODEL.net), asset(MODEL.space)]).then(([a, b]) => ({ net: unpack(a), space: readSpace(b) })).catch((err) => { eye = null; throw err; }));

/** A picture as 224 x 224 RGBA, averaged like a browser does it. */
export function squeeze({ width, height, data }) {
  const out = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
    const [x0, x1, y0, y1] = [(x * width) / SIDE, ((x + 1) * width) / SIDE, (y * height) / SIDE, ((y + 1) * height) / SIDE];
    const sum = [0, 0, 0];
    let all = 0;
    for (let sy = Math.floor(y0); sy < y1; sy++) for (let sx = Math.floor(x0); sx < x1; sx++) {
      const w = (Math.min(x1, sx + 1) - Math.max(x0, sx)) * (Math.min(y1, sy + 1) - Math.max(y0, sy));
      if (w <= 0) continue;
      const i = (Math.min(sy, height - 1) * width + Math.min(sx, width - 1)) * 4;
      for (let k = 0; k < 3; k++) sum[k] += data[i + k] * w;
      all += w;
    }
    const o = (y * SIDE + x) * 4;
    for (let k = 0; k < 3; k++) out[o + k] = sum[k] / all;
    out[o + 3] = 255;
  }
  return out;
}

/** A small JPEG of the photo, whatever format the original has. */
const small = (url) => (url.includes('res.cloudinary.com') ? url.replace('/image/upload/', '/image/upload/f_jpg,q_auto,c_limit,w_256/') : /^https:\/\/lh3\./.test(url) ? `${img(url, 256)}-rj` : url);

async function lookAt(url) {
  const { net, space } = await open();
  const r = await fetch(small(url), { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`photo answered ${r.status}`);
  const pixels = squeeze(jpeg.decode(Buffer.from(await r.arrayBuffer()), { useTArray: true, maxMemoryUsageInMB: 128, maxResolutionInMP: 40 }));
  return Buffer.from(describe(net, space, pixels).buffer);
}

/** Describes photos that are new, newest pairs first. A photo that cannot be read is tried again after a week. */
export async function makeLooks({ limit = 60, budgetMs = 60_000 } = {}) {
  await query(`delete from product_looks l where not exists (select 1 from product_images i where i.product_id = l.product_id and i.url = l.url)`);
  const todo = await many(
    `select x.product_id, x.url from (
       select i.product_id, i.url, p.created_at, row_number() over (partition by i.product_id order by i.position, i.id) as n
         from product_images i join products p on p.id = i.product_id where p.active and not p.is_draft and p.is_retail and p.quantity > 0 and not i.excluded) x
       left join product_looks l on l.product_id = x.product_id and l.url = x.url
      where x.n <= ${PHOTOS} and (l.url is null or (l.failed is not null and l.made_at < now() - interval '7 days'))
      order by x.n, x.created_at desc limit $1`, [limit]);
  const end = Date.now() + budgetMs;
  const out = { made: 0, failed: 0 };
  for (const { product_id: id, url } of todo) {
    if (Date.now() > end) break;
    let look = null;
    let failed = null;
    try { look = await lookAt(url); } catch (err) { failed = err.message.slice(0, 200); }
    await query(
      `insert into product_looks (product_id, url, look, failed) values ($1, $2, $3, $4)
       on conflict (product_id, url) do update set look = excluded.look, failed = excluded.failed, made_at = now()`, [id, url, look, failed]);
    out[look ? 'made' : 'failed']++;
  }
  return out;
}

/** For the phone: "LOOK", the size of the header, the header, then the numbers of every photo in stock. */
export async function looksFile() {
  const rows = await many(
    `select p.sku, l.look from product_looks l join products p on p.id = l.product_id
      where l.look is not null and p.active and not p.is_draft and p.is_retail and p.quantity > 0 order by p.sku, l.url`);
  const head = Buffer.from(JSON.stringify({ width: WIDTH, skus: rows.map((r) => r.sku) }));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(head.length);
  return Buffer.concat([Buffer.from('LOOK'), size, head, ...rows.map((r) => r.look)]);
}
