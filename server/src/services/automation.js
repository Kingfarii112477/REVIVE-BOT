/**
 * Messages to other tools (n8n, Make, a sheet ...) when something happens: signed, over https, tried again when the tool is down.
 * Optional: without a hook nothing is collected. They only tell; nothing another tool answers changes anything here.
 */
import crypto from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { z } from 'zod';
import { config } from '../config.js';
import { many, one, query } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { open, seal } from '../lib/secretBox.js';

export const EVENTS = ['product.created', 'product.stock', 'product.price', 'order.created', 'order.status', 'enquiry.created', 'review.created'];
const MAX_TRIES = 6;
const WAIT_MINUTES = [0, 5, 30, 120, 480, 1440];

const PRIVATE = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) PRIVATE.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['2002::', 16]]) PRIVATE.addSubnet(a, n, 'ipv6');
const hidden = (ip) => { const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1]; return PRIVATE.check(v4 || ip, v4 || net.isIPv4(ip) ? 'ipv4' : 'ipv6'); };
const isTestHost = (u) => config.isTest && u.host === process.env.AUTOMATION_TEST_HOST;
function checkUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new HttpError(400, 'This is not a web address'); }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!isTestHost(u) && (u.protocol !== 'https:' || u.username || u.password || (net.isIP(host) ? hidden(host) : !host.includes('.') || /\.(local|internal|localhost)$/i.test(host)))) {
    throw new HttpError(400, 'Use a public address that starts with https://');
  }
  return u.toString();
}

const schema = z.object({ name: z.string().trim().min(1).max(60), url: z.string().max(500), events: z.array(z.enum(EVENTS)).min(1), active: z.boolean().default(true) });
export async function saveHook(id, input, by) {
  const v = schema.parse(input);
  const url = checkUrl(v.url);
  if (id) {
    const row = await one('update automation_hooks set name = $2, url = $3, events = $4, active = $5 where id = $1 returning id, name, active', [id, v.name, url, v.events, v.active]);
    if (!row) throw new HttpError(404, 'Not found');
    return row;
  }
  const secret = `whsec_${crypto.randomBytes(24).toString('base64url')}`;
  const row = await one('insert into automation_hooks (name, url, secret, events, active, created_by) values ($1, $2, $3, $4, $5, $6) returning id, name, active', [v.name, url, seal(secret), v.events, v.active, by]);
  return { ...row, secret }; // shown this one time
}
export const listHooks = () => many(
  `select h.id, h.name, h.url, h.events, h.active, h.last_ok_at, h.last_error, h.created_at,
          (select count(*)::int from automation_outbox o where o.hook_id = h.id and o.sent_at is null and o.failed_at is null) as waiting,
          (select count(*)::int from automation_outbox o where o.hook_id = h.id and o.failed_at is not null) as failed
     from automation_hooks h order by h.id`);
export const deleteHook = (id) => one('delete from automation_hooks where id = $1 returning id', [id]);

/**
 * What happened since the last look, from the records themselves, so nothing in the shop's own work has to know about this.
 * ref names one happening: a hook gets it once. No cost prices, no addresses; a phone number only with orders and enquiries.
 */
const SOURCES = {
  'product.created': `select 'product:' || p.id as ref, p.created_at as at, jsonb_build_object('sku', p.sku, 'name', p.name, 'brand', p.brand, 'price', p.price, 'sizes', p.sizes) as data
                        from products p where p.active and not p.is_draft and p.created_at > $1`,
  'product.stock': `select 'stock:' || m.id as ref, m.created_at as at, jsonb_build_object('sku', m.sku, 'change', m.change, 'left', m.quantity_after, 'reason', m.reason) as data
                      from inventory_movements m join products p on p.id = m.product_id where m.created_at > $1 and m.created_at > p.created_at + interval '1 second' and not p.is_draft`,
  'product.price': `select 'price:' || c.id as ref, c.changed_at as at, jsonb_build_object('sku', p.sku, 'name', p.name, 'old_price', c.old_price, 'price', c.new_price) as data
                      from product_price_changes c join products p on p.id = c.product_id where c.changed_at > $1 and p.active and not p.is_draft`,
  'order.created': `select 'order:' || o.id as ref, o.created_at as at, jsonb_build_object('order', o.order_number, 'status', o.status, 'type', o.order_type, 'total', o.total, 'customer', c.name, 'whatsapp', c.wa_id) as data
                      from orders o join customers c on c.id = o.customer_id where o.created_at > $1`,
  'order.status': `select 'status:' || h.id as ref, h.created_at as at, jsonb_build_object('order', o.order_number, 'from', h.from_status, 'to', h.to_status, 'total', o.total, 'whatsapp', c.wa_id) as data
                     from order_status_history h join orders o on o.id = h.order_id join customers c on c.id = o.customer_id where h.created_at > $1 and h.from_status is distinct from h.to_status and h.from_status is not null`,
  'enquiry.created': `select 'enquiry:' || v.id as ref, v.created_at as at, jsonb_build_object('customer', coalesce(c.name, c.profile_name), 'whatsapp', c.wa_id, 'number', a.name) as data
                        from conversations v join customers c on c.id = v.customer_id join whatsapp_accounts a on a.id = v.account_id where v.created_at > $1`,
  'review.created': `select 'review:' || r.id as ref, r.created_at as at, jsonb_build_object('sku', r.sku, 'product', r.product_name, 'rating', r.rating, 'text', r.body, 'status', r.status) as data
                       from shop_reviews r where r.created_at > $1`,
};

export async function collect() {
  const hooks = await many('select id, events, created_at from automation_hooks where active');
  let n = 0;
  for (const h of hooks) {
    // Two days back at most: what the tool missed while it was switched off for long is no news any more.
    const since = new Date(Math.max(h.created_at.getTime(), Date.now() - 2 * 86_400_000));
    for (const event of h.events.filter((e) => SOURCES[e])) {
      n += (await query(`insert into automation_outbox (hook_id, event, ref, payload) select $2, $3, x.ref, jsonb_build_object('at', x.at, 'data', x.data) from (${SOURCES[event]} order by 2 limit 200) x
                         on conflict (hook_id, ref) do nothing`, [since, h.id, event])).rowCount;
    }
  }
  return n;
}

/** Connects only to public addresses, also when the name points somewhere else a moment later. */
const publicOnly = (host, options, cb) => dns.lookup(host, { ...options, all: true }, (err, list) => {
  if (err) return cb(err);
  if (list.some((a) => hidden(a.address))) return cb(new Error('the address is inside a private network'));
  return options.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
});
const post = (url, body, headers) => new Promise((resolve, reject) => {
  const u = new URL(url);
  const test = isTestHost(u);
  const req = (test ? http : https).request(test ? url.replace('https:', 'http:') : url, { method: 'POST', headers: { ...headers, 'content-length': Buffer.byteLength(body) }, timeout: 10_000, ...(test ? {} : { lookup: publicOnly }) }, (res) => {
    res.resume();
    res.on('end', () => resolve(res.statusCode));
  });
  req.on('timeout', () => req.destroy(new Error('no answer in 10 seconds')));
  req.on('error', reject);
  req.end(body);
});

export async function deliver({ limit = 100, budgetMs = 60_000 } = {}) {
  const due = await many(
    `update automation_outbox set tries = tries + 1, next_at = now() + interval '10 minutes'
      where id in (select o.id from automation_outbox o join automation_hooks h on h.id = o.hook_id where h.active and o.sent_at is null and o.failed_at is null and o.next_at <= now() order by o.id limit $1 for update of o skip locked)
      returning *`, [limit]);
  const hooks = new Map((await many('select id, url, secret from automation_hooks')).map((h) => [h.id, h]));
  const end = Date.now() + budgetMs;
  const out = { sent: 0, later: 0 };
  for (const o of due.sort((a, b) => a.id - b.id)) {
    if (Date.now() > end) break;
    const h = hooks.get(o.hook_id);
    const body = JSON.stringify({ id: `evt_${o.id}`, event: o.event, ...o.payload });
    const time = String(Math.floor(Date.now() / 1000));
    let error = null;
    try {
      const sign = crypto.createHmac('sha256', open(h.secret)).update(`${time}.${body}`).digest('hex');
      const status = await post(h.url, body, { 'content-type': 'application/json', 'user-agent': 'RevivePK-Automation/1', 'x-revive-event': o.event, 'x-revive-time': time, 'x-revive-signature': `sha256=${sign}` });
      if (status < 200 || status > 299) error = `answered ${status}`;
    } catch (err) {
      error = err.message.slice(0, 200);
    }
    out[error ? 'later' : 'sent']++;
    await query(
      error ? `update automation_outbox set error = $2, next_at = now() + make_interval(mins => $3), failed_at = case when tries >= ${MAX_TRIES} then now() end where id = $1`
        : 'update automation_outbox set sent_at = now(), error = $2 where id = $1 and $3::int is not null', [o.id, error, WAIT_MINUTES[o.tries] ?? 1440]);
    await query(error ? 'update automation_hooks set last_error = $2 where id = $1' : 'update automation_hooks set last_ok_at = now(), last_error = $2 where id = $1', [h.id, error]);
  }
  return out;
}
