/**
 * Customers who log in to the shop, their own orders, and the REVIVE Club.
 * Login: the shop makes a request, the customer sends it from WhatsApp, the chat answers with a code. That proves the number,
 * costs nothing and needs no SMS. Points: worked out here, from orders the team marked as delivered, never from what a phone says.
 */
import crypto from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { many, one, query, tx } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { deleteMedia } from './cloudinary.js';
import { getFeatures, levels } from './shopFeatures.js';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // without 0, O, 1 and I
const word = (n) => Array.from(crypto.randomBytes(n), (b) => LETTERS[b % 32]).join('');
const hash = (v) => crypto.createHmac('sha256', config.jwtSecret).update(`shop-login:${v}`).digest('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const TRIES = 5;
const LOGIN_MINUTES = 15;
const SESSION_DAYS = 90;
const CODE_DAYS = 60;

// ---------------------------------------------------------------- login
export async function startLogin() {
  const request = word(10);
  await query(`delete from shop_logins where expires_at < now() - interval '1 day'`);
  await query(`insert into shop_logins (request, expires_at) values ($1, now() + make_interval(mins => ${LOGIN_MINUTES}))`, [request]);
  return { request, text: `Mujhe REVIVE PK shop mein login karna hai.\nREVIVE LOGIN ${request}`, minutes: LOGIN_MINUTES };
}

export const loginRequest = (text) => /\bREVIVE\s+LOGIN[\s:]+([A-Z2-9]{10})\b/i.exec(text || '')?.[1]?.toUpperCase() || null;

/** The chat's answer to a login message. The code is returned once and never stored in readable form. */
export async function answerLogin(request, waId, name) {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const row = await one(
    `update shop_logins set wa_id = $2, name = $3, code_hash = $4 where request = $1 and expires_at > now() and (wa_id is null or wa_id = $2) returning request`,
    [request, waId, name || null, hash(`${request}:${code}`)],
  );
  return row
    ? { code, text: `REVIVE PK login code: *${code}*\n\nYeh code shop mein likhein. ${LOGIN_MINUTES} minute tak chalega. Kisi ko na batayein, hamari team yeh code kabhi nahi maangti.`,
      masked: 'REVIVE PK login code: •••••• (sent to the customer, not kept here)' }
    : { code: null, text: 'Yeh login request purani ho gayi hai. Shop mein dobara "Log in with WhatsApp" dabayein.' };
}

const finishSchema = z.object({ request: z.string().length(10), code: z.string().trim().regex(/^\d{6}$/), referral: z.string().max(20).nullish() });
export async function finishLogin(input) {
  const { request, code, referral } = finishSchema.parse(input);
  const wrong = new HttpError(400, 'This code is not right or too old. Please log in again.');
  // Counting the try comes first, so several guesses at the same moment cannot pass the limit.
  const row = await one('update shop_logins set tries = tries + 1 where request = $1 and expires_at > now() and code_hash is not null returning *', [request]);
  if (!row || row.tries > TRIES || !same(row.code_hash, hash(`${request}:${code}`))) throw wrong;
  const used = await one('delete from shop_logins where request = $1 returning request', [request]);
  if (!used) throw wrong;
  let member = await one('select * from shop_members where wa_id = $1', [row.wa_id]);
  const isNew = !member;
  if (isNew) {
    const friend = referral ? await one('select id from shop_members where referral_code = $1 and wa_id <> $2 and not blocked', [referral.trim().toUpperCase(), row.wa_id]) : null;
    const customerBefore = friend && await one(`select 1 from orders o join customers c on c.id = o.customer_id where c.wa_id = $1 and o.confirmed_at is not null limit 1`, [row.wa_id]);
    member = await one(
      `insert into shop_members (wa_id, name, referral_code, referred_by) values ($1, $2, $3, $4) on conflict (wa_id) do update set name = coalesce(shop_members.name, excluded.name) returning *`,
      [row.wa_id, row.name?.slice(0, 80) || null, word(7), friend && !customerBefore ? friend.id : null],
    );
  }
  if (member.blocked) throw new HttpError(403, 'This login is closed. Please ask our team on WhatsApp.');
  const token = crypto.randomBytes(32).toString('base64url');
  await query(`insert into shop_sessions (token_hash, member_id, expires_at) values ($1, $2, now() + make_interval(days => ${SESSION_DAYS}))`, [hash(token), member.id]);
  await query('update shop_members set last_login_at = now() where id = $1', [member.id]);
  await query('delete from shop_sessions where expires_at < now()');
  return { token };
}

/**
 * The login is a cookie that no script on the page can read: a fault in the page cannot carry it away. It goes to this
 * address only (__Host-), over https only, and never along with a request that another site made (Strict).
 */
const COOKIE = '__Host-revive_shop';
const how = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' };
export const keepLogin = (res, token) => res.cookie(COOKIE, token, { ...how, maxAge: SESSION_DAYS * 86_400_000 });
export const dropLogin = (res) => res.clearCookie(COOKIE, how);
const tokenOf = (req) => /^[\w-]{43}$/.exec(req.cookies?.[COOKIE] || '')?.[0];
/** Express: only for customers who are logged in. */
export async function requireMember(req, _res, next) {
  try {
    // A second lock besides Strict: a form on another site cannot send this header.
    if (req.method !== 'GET' && req.get('x-revive-shop') !== '1') throw new HttpError(403, 'Missing request header');
    const token = tokenOf(req);
    const on = (await getFeatures()).login;
    const member = on && token && await one('select m.* from shop_sessions s join shop_members m on m.id = s.member_id where s.token_hash = $1 and s.expires_at > now() and not m.blocked', [hash(token)]);
    if (!member) throw new HttpError(401, 'Please log in');
    req.member = member;
    next();
  } catch (err) {
    next(err);
  }
}
export const logout = (req) => query('delete from shop_sessions where token_hash = $1', [hash(tokenOf(req) || '')]);

/** Everything the shop keeps about a customer. Chat and orders are not touched: the privacy page says how those are deleted. */
export async function deleteMember(member) {
  const photos = await many('delete from shop_reviews where member_id = $1 returning photo_id', [member.id]);
  await tx(async (c) => {
    await c.query(`insert into shop_counted_orders (order_id) select order_id from shop_points where member_id = $1 and kind = 'purchase' and order_id is not null on conflict do nothing`, [member.id]);
    await c.query('delete from shop_members where id = $1', [member.id]);
  });
  for (const { photo_id: id } of photos) if (id) await deleteMedia(id).catch((err) => logger.warn('shop.photo_delete_failed', { error: err.message }));
}

// ---------------------------------------------------------------- orders
const STEPS = {
  details_pending: 'Waiting for your details', payment_pending: 'Waiting for the delivery charge', payment_verification: 'We are checking your payment',
  payment_verified: 'Payment received', summary_sent: 'Waiting for your OK on WhatsApp', awaiting_approval: 'Waiting for your OK on WhatsApp', confirmed: 'Confirmed',
  preparing_dispatch: 'Being packed', dispatched: 'On the way', in_transit: 'On the way', delivered: 'Delivered', cancelled: 'Cancelled', returned: 'Returned',
};
const CONFIRMED = ['confirmed', 'preparing_dispatch', 'dispatched', 'in_transit', 'delivered'];
/** A customer's own orders with the same number in every chat of the shop. */
export async function memberOrders(member) {
  const rows = await many(
    `select o.id, o.order_number, o.status, o.total, o.advance_amount, o.cod_amount, o.payment_status, o.courier, o.tracking_number, o.created_at, o.status_changed_at,
            coalesce((select json_agg(json_build_object('sku', i.sku, 'name', i.product_name, 'size', i.size, 'quantity', i.quantity, 'total', i.line_total) order by i.id)
                        from order_items i where i.order_id = o.id), '[]') as items,
            (select json_agg(r.sku) from shop_reviews r where r.member_id = $2 and r.sku in (select sku from order_items where order_id = o.id)) as reviewed
       from orders o join customers c on c.id = o.customer_id
      where c.wa_id = $1 and o.status = any($3) order by o.created_at desc, o.id desc limit 50`,
    [member.wa_id, member.id, Object.keys(STEPS)],
  );
  return rows.map((o) => ({
    number: o.order_number, step: STEPS[o.status], state: o.status, confirmed: CONFIRMED.includes(o.status), items: o.items, reviewed: o.reviewed || [],
    total: Number(o.total), advance: o.advance_amount == null ? null : Number(o.advance_amount), advance_paid: o.payment_status === 'paid', on_delivery: o.cod_amount == null ? null : Number(o.cod_amount),
    courier: o.courier, tracking: o.tracking_number, created_at: o.created_at, changed_at: o.status_changed_at,
  }));
}

// ---------------------------------------------------------------- points
/**
 * What a list of point entries comes to. The points that end first are spent first; what was spent and then taken back
 * (a returned order) is a debt that the next points pay. due: points that have just run out.
 */
export function account(rows, now = new Date()) {
  const lots = [];
  let debt = 0;
  let earned = 0;
  const live = (l, at) => l.left > 0 && (!l.ends || l.ends > at);
  for (const r of [...rows].sort((a, b) => a.created_at - b.created_at || a.id - b.id)) {
    if (['purchase', 'referral', 'reversal', 'team'].includes(r.kind)) earned += r.points;
    if (r.points > 0) {
      const pay = Math.min(debt, r.points);
      debt -= pay;
      lots.push({ id: r.id, ref: r.ref, left: r.points - pay, ends: r.expires_at });
      continue;
    }
    let need = -r.points;
    const own = r.kind === 'expired' || r.kind === 'reversal' ? lots.find((l) => l.ref === r.lot) : null;
    const take = (l) => { const n = Math.min(l.left, need); l.left -= n; need -= n; };
    if (own) take(own);
    if (r.kind === 'expired') continue;
    for (const l of lots.filter((x) => live(x, r.created_at)).sort((a, b) => (a.ends || Infinity) - (b.ends || Infinity))) take(l);
    debt += need;
  }
  const open = lots.filter((l) => live(l, now));
  const soon = open.filter((l) => l.ends).sort((a, b) => a.ends - b.ends)[0];
  return {
    balance: Math.max(0, open.reduce((n, l) => n + l.left, 0) - debt), debt, earned: Math.max(0, earned),
    due: lots.filter((l) => l.left > 0 && l.ends && l.ends <= now).map(({ id, left }) => ({ id, points: left })),
    ending: soon ? { points: soon.left, at: soon.ends } : null,
  };
}

/** Adds to every "taken back" or "ended" entry which entry it belongs to (lot). */
const withLots = (rows) => rows.map((r) => {
  const ended = /^ended:(\d+)$/.exec(r.ref);
  return { ...r, lot: ended ? rows.find((x) => String(x.id) === ended[1])?.ref : r.ref.replace(/^(order|friend)-back:/, '$1:') };
});
const entries = async (memberId, db = { query }) => withLots(
  (await db.query('select id, kind, points, ref, note, expires_at, created_at from shop_points where member_id = $1 order by created_at, id', [memberId])).rows);

/** Brings the points of some members (or all) up to date. Safe to run as often as one likes: each thing has one entry. */
export async function syncPoints(memberIds = null) {
  const f = await getFeatures();
  if (!f.club || !f.login) return 0;
  const who = memberIds ? 'and m.id = any($1::bigint[])' : 'and $1::bigint[] is null';
  // A pair delivered up to 30 days before joining counts too.
  const bought = await query(
    `insert into shop_points (member_id, kind, points, order_id, ref, note, expires_at)
     select m.id, 'purchase', floor((o.subtotal - coalesce(o.bundle_discount, 0)) * $2 / 1000)::int, o.id, 'order:' || o.id, 'Order ' || o.order_number, now() + make_interval(months => $3)
       from shop_members m join customers c on c.wa_id = m.wa_id join orders o on o.customer_id = c.id
      where o.status = 'delivered' and o.order_type = 'retail' and not m.blocked and coalesce(o.delivered_at, o.status_changed_at) > m.created_at - interval '30 days'
        and floor((o.subtotal - coalesce(o.bundle_discount, 0)) * $2 / 1000) >= 1 and not exists (select 1 from shop_counted_orders x where x.order_id = o.id) ${who}
     on conflict (ref) do nothing`, [memberIds, f.points_per_1000, f.points_months]);
  await query(
    `insert into shop_points (member_id, kind, points, order_id, ref, note)
     select p.member_id, 'reversal', -p.points, p.order_id, 'order-back:' || p.order_id, 'Order ' || o.order_number || ' came back'
       from shop_points p join orders o on o.id = p.order_id join shop_members m on m.id = p.member_id
      where p.kind = 'purchase' and (o.status in ('returned', 'cancelled') or o.payment_status = 'refunded') ${who} on conflict (ref) do nothing`, [memberIds]);
  if (f.referral_points) {
    // m: the friend who joined. Their inviter gets the points, once, after a first delivered pair.
    await query(
      `insert into shop_points (member_id, kind, points, ref, note, expires_at)
       select m.referred_by, 'referral', $2, 'friend:' || m.id, 'A friend you invited received a pair', now() + make_interval(months => $3)
         from shop_members m join shop_members r on r.id = m.referred_by
        where not m.blocked and not r.blocked and exists (select 1 from shop_points p where p.member_id = m.id and p.kind = 'purchase'
              and not exists (select 1 from shop_points b where b.ref = 'order-back:' || p.order_id)) ${who} on conflict (ref) do nothing`, [memberIds, f.referral_points, f.points_months]);
  }
  await query(
    `insert into shop_points (member_id, kind, points, ref, note)
     select p.member_id, 'reversal', -p.points, 'friend-back:' || m.id, 'The pair of your friend came back'
       from shop_points p join shop_members m on p.ref = 'friend:' || m.id
      where p.kind = 'referral' and not exists (select 1 from shop_points q where q.member_id = m.id and q.kind = 'purchase'
            and not exists (select 1 from shop_points b where b.ref = 'order-back:' || q.order_id)) ${who} on conflict (ref) do nothing`, [memberIds]);
  return bought.rowCount;
}

/** Writes down points that have run out, for the history. The balance is right without it. */
async function noteEnded(memberId, rows) {
  const { due } = account(rows);
  for (const d of due) {
    await query(`insert into shop_points (member_id, kind, points, ref, note) values ($1, 'expired', $2, $3, 'Points ended') on conflict (ref) do nothing`, [memberId, -d.points, `ended:${d.id}`]);
  }
  return due.length;
}

const maskPhone = (waId) => { const p = waId.replace(/^92/, '0'); return `${p.slice(0, 4)} •••• ${p.slice(-3)}`; };
export async function memberPage(member) {
  const f = await getFeatures();
  const page = { name: member.name, phone: maskPhone(member.wa_id), club: null };
  if (!f.club) return page;
  // The friend's first pair may be what gives this member points.
  const friends = (await many('select id from shop_members where referred_by = $1', [member.id])).map((r) => r.id);
  await syncPoints([member.id, ...friends]);
  let rows = await entries(member.id);
  if (await noteEnded(member.id, rows)) rows = await entries(member.id);
  const a = account(rows);
  const steps = levels(f);
  const at = steps.findLastIndex((l) => a.earned >= l.from);
  const next = steps[at + 1];
  const [rewards, codes] = await Promise.all([
    many('select id, title, detail, points, discount from shop_rewards where active order by points, id'),
    many(`select title, code, status, discount, expires_at, expires_at < now() as ended from shop_redemptions where member_id = $1 order by created_at desc limit 20`, [member.id]),
  ]);
  page.club = {
    points: a.balance, earned: a.earned, ending: a.ending, level: steps[at].name, next: next ? { name: next.name, missing: next.from - a.earned } : null,
    referral_code: member.referral_code, friends: friends.length, rewards, codes,
    history: rows.slice(-30).reverse().map(({ kind, points, note, created_at }) => ({ kind, points, note, at: created_at })),
  };
  return page;
}

export async function redeem(member, input) {
  const { reward: id } = z.object({ reward: z.coerce.number().int().positive() }).parse(input);
  if (!(await getFeatures()).club) throw new HttpError(404, 'The club is closed at the moment');
  await syncPoints([member.id]);
  return tx(async (c) => {
    await c.query('select id from shop_members where id = $1 for update', [member.id]); // one at a time
    const { rows: [reward] } = await c.query('select * from shop_rewards where id = $1 and active', [id]);
    if (!reward) throw new HttpError(404, 'This reward is not there any more');
    const { balance, debt } = account(await entries(member.id, c));
    if (balance < reward.points) throw new HttpError(400, `You need ${reward.points - balance + debt} more points for this reward`);
    const code = `RVC-${word(6)}`;
    const { rows: [r] } = await c.query(
      `insert into shop_redemptions (member_id, reward_id, title, points, discount, code, expires_at) values ($1, $2, $3, $4, $5, $6, now() + make_interval(days => ${CODE_DAYS})) returning id, code, title, expires_at`,
      [member.id, reward.id, reward.title, reward.points, reward.discount, code]);
    await c.query(`insert into shop_points (member_id, kind, points, ref, note) values ($1, 'reward', $2, $3, $4)`, [member.id, -reward.points, `reward:${r.id}`, reward.title]);
    return { code: r.code, title: r.title, expires_at: r.expires_at };
  });
}

/** A reward code in a chat message: what the team should know about it. Null: there is none. */
export async function rewardInText(text, waId) {
  const code = /\bRVC-([A-Z2-9]{6})\b/i.exec(text || '')?.[0]?.toUpperCase();
  if (!code) return null;
  const r = await one('select r.*, m.wa_id, r.expires_at < now() as ended from shop_redemptions r join shop_members m on m.id = r.member_id where r.code = $1', [code]);
  const state = !r ? 'This code does not exist. Give no discount.'
    : r.wa_id !== waId ? `${r.title}: the code belongs to ANOTHER customer. Give no discount.`
      : r.status !== 'open' ? `${r.title}: the code is already ${r.status}. Give no discount.`
        : r.ended ? `${r.title}: the code is too old. Give no discount.`
          : `${r.title}${r.discount ? ` (PKR ${r.discount} off)` : ''}: valid. Give it in the order, then mark the code as used in Online shop → Club.`;
  return { code, text: `${code}: ${state}` };
}

// ---------------------------------------------------------------- dashboard
const rewardSchema = z.object({
  title: z.string().trim().min(2).max(80), detail: z.string().trim().max(300).nullish(), points: z.number().int().min(1).max(1_000_000), discount: z.number().int().min(0).max(1_000_000).default(0), active: z.boolean().default(true),
});
export async function saveReward(id, input) {
  const r = rewardSchema.parse(input);
  const values = [r.title, r.detail || null, r.points, r.discount, r.active];
  const row = id
    ? await one('update shop_rewards set title = $2, detail = $3, points = $4, discount = $5, active = $6 where id = $1 returning *', [id, ...values])
    : await one('insert into shop_rewards (title, detail, points, discount, active) values ($1, $2, $3, $4, $5) returning *', values);
  if (!row) throw new HttpError(404, 'Reward not found');
  return row;
}

export async function clubOverview() {
  await syncPoints();
  const [members, points, rewards, redemptions, totals] = await Promise.all([
    many(`select m.id, m.wa_id, m.name, m.blocked, m.created_at, m.last_login_at, (select count(*)::int from shop_members f where f.referred_by = m.id) as friends from shop_members m order by m.created_at desc limit 200`),
    many('select member_id, id, kind, points, ref, expires_at, created_at from shop_points order by created_at, id'),
    many('select * from shop_rewards order by active desc, points, id'),
    many(`select r.id, r.title, r.code, r.points, r.discount, r.status, r.expires_at, r.expires_at < now() as ended, r.created_at, r.closed_by, r.closed_at, m.name, m.wa_id
            from shop_redemptions r join shop_members m on m.id = r.member_id order by (r.status = 'open') desc, r.created_at desc limit 200`),
    one('select count(*)::int as members from shop_members'),
  ]);
  const by = Map.groupBy(points, (p) => p.member_id);
  return { ...totals, rewards, redemptions, people: members.map((m) => {
    const a = account(withLots(by.get(m.id) || []));
    return { ...m, points: a.balance, earned: a.earned };
  }) };
}

export async function closeRedemption(id, input, by) {
  const { action } = z.object({ action: z.enum(['used', 'cancelled']) }).parse(input);
  return tx(async (c) => {
    const { rows: [r] } = await c.query(`update shop_redemptions set status = $2, closed_by = $3, closed_at = now() where id = $1 and status = 'open' returning *`, [id, action, by]);
    if (!r) throw new HttpError(409, 'This code is already closed');
    if (action === 'cancelled') {
      const f = await getFeatures();
      await c.query(`insert into shop_points (member_id, kind, points, ref, note, expires_at, created_by) values ($1, 'refund', $2, $3, $4, now() + make_interval(months => $5), $6) on conflict (ref) do nothing`,
        [r.member_id, r.points, `refund:${r.id}`, `${r.title}: points back`, f.points_months, by]);
    }
    return { id: r.id, status: r.status };
  });
}

const teamSchema = z.object({ points: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0, 'not 0').optional(), note: z.string().trim().max(200).optional(), blocked: z.boolean().optional() })
  .refine((v) => v.points === undefined || v.note, 'write why');
export async function changeMember(id, input, by) {
  const { points, note, blocked } = teamSchema.parse(input);
  const m = await one('update shop_members set blocked = coalesce($2, blocked) where id = $1 returning id, blocked', [id, blocked ?? null]);
  if (!m) throw new HttpError(404, 'Member not found');
  if (blocked) await query('delete from shop_sessions where member_id = $1', [id]);
  if (points) {
    await query(`insert into shop_points (member_id, kind, points, ref, note, expires_at, created_by) values ($1, 'team', $2, $3, $4, case when $2 > 0 then now() + make_interval(months => $5) end, $6)`,
      [id, points, `team:${crypto.randomUUID()}`, note, (await getFeatures()).points_months, by]);
  }
  return m;
}
