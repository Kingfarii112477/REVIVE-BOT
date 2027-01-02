/** Reviews: only from customers whose pair was delivered, and nothing is public before the team has read it. */
import { z } from 'zod';
import { many, one, query } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { deleteMedia, isCloudinaryConfigured, shopFolder, uploadImage } from './cloudinary.js';

const HIDE_AT = 3; // reports until the team has to look at it again
const yes = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]);
const schema = z.object({
  sku: z.string().min(1).max(60), rating: z.coerce.number().int().min(1).max(5), body: z.string().trim().min(5, 'write a few words').max(800),
  display_name: z.string().trim().min(2, 'your name').max(40), photo_ok: yes.default(false),
});

export async function addReview(member, input, file) {
  const v = schema.parse(input);
  const bought = await one(
    `select o.id, i.product_name, i.size, p.brand from orders o join customers c on c.id = o.customer_id join order_items i on i.order_id = o.id left join products p on p.sku = i.sku
      where c.wa_id = $1 and o.status = 'delivered' and i.sku = $2 order by o.id desc limit 1`, [member.wa_id, v.sku]);
  if (!bought) throw new HttpError(403, 'You can review a pair after it was delivered to you');
  if (file && !v.photo_ok) throw new HttpError(400, 'Please allow us to show your photo, or send the review without it');
  if (await one('select 1 from shop_reviews where member_id = $1 and sku = $2', [member.id, v.sku])) throw new HttpError(409, 'You have already reviewed this pair');
  let photo = null;
  if (file) {
    if (!isCloudinaryConfigured()) throw new HttpError(400, 'Photos cannot be sent at the moment. Please send the review without one.');
    photo = await uploadImage(file.buffer, file.mimetype, 'review.jpg', `${shopFolder()}/reviews`);
  }
  const row = await one(
    `insert into shop_reviews (member_id, order_id, sku, product_name, brand, size, verified, display_name, rating, body, photo_url, photo_id)
     values ($1, $2, $3, $4, $5, $6, true, $7, $8, $9, $10, $11) on conflict (member_id, sku) do nothing returning id`,
    [member.id, bought.id, v.sku, bought.product_name, bought.brand, bought.size, v.display_name, v.rating, v.body, photo?.url || null, photo?.publicId || null]);
  if (!row) throw new HttpError(409, 'You have already reviewed this pair');
  return { id: row.id, status: 'pending' };
}

export async function publicReviews() {
  const [reviews, sum] = await Promise.all([
    many(`select id, sku, product_name, brand, size, verified, display_name, rating, body, photo_url, reply, created_at from shop_reviews where status = 'approved' order by created_at desc, id desc limit 60`),
    one(`select count(*)::int as count, round(avg(rating), 1)::float as average from shop_reviews where status = 'approved'`),
  ]);
  return { reviews, summary: sum };
}

export async function reportReview(id) {
  await query(`update shop_reviews set reports = reports + 1, status = case when reports + 1 >= ${HIDE_AT} then 'pending' else status end where id = $1 and status = 'approved'`, [id]);
}

// ---------------------------------------------------------------- dashboard
export const listReviews = () => many(
  `select id, sku, product_name, size, verified, display_name, rating, body, photo_url, status, reports, reply, decided_by, decided_at, created_at from shop_reviews
    order by (status = 'pending') desc, created_at desc limit 300`);

export async function decideReview(id, input, by) {
  const { status, reply } = z.object({ status: z.enum(['approved', 'rejected']).optional(), reply: z.string().trim().max(400).nullable().optional() }).strict().parse(input);
  const was = await one('select * from shop_reviews where id = $1', [id]);
  if (!was) throw new HttpError(404, 'Review not found');
  const row = await one(
    `update shop_reviews set status = coalesce($2, status), reply = case when $3 then $4 else reply end, reports = case when $2 = 'approved' then 0 else reports end, decided_by = $5, decided_at = now()
      where id = $1 returning id, status, reply`, [id, status || null, reply !== undefined, reply || null, by]);
  if (status === 'rejected' && was.photo_id) {
    await deleteMedia(was.photo_id).catch((err) => logger.warn('shop.photo_delete_failed', { error: err.message }));
    await query('update shop_reviews set photo_url = null, photo_id = null where id = $1', [id]);
  }
  return row;
}
