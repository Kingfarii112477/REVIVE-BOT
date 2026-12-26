import crypto from 'node:crypto';
import { one, query } from '../db/pool.js';

/** Store for express-rate-limit that counts in the database, for hosts that run several copies of the app at once. */
export class SharedRateStore {
  constructor(name) {
    this.name = name;
  }

  init({ windowMs }) {
    this.windowSeconds = windowMs / 1000;
  }

  #key(key) {
    return `${this.name}:${crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 32)}`;
  }

  async increment(key) {
    const r = await one(
      `insert into rate_limits as l (key, hits, reset_at) values ($1, 1, now() + make_interval(secs => $2))
       on conflict (key) do update set hits = case when l.reset_at <= now() then 1 else l.hits + 1 end,
                                       reset_at = case when l.reset_at <= now() then excluded.reset_at else l.reset_at end
       returning hits, reset_at`,
      [this.#key(key), this.windowSeconds],
    );
    return { totalHits: r.hits, resetTime: r.reset_at };
  }

  async decrement(key) {
    await query('update rate_limits set hits = greatest(hits - 1, 0) where key = $1', [this.#key(key)]);
  }

  async resetKey(key) {
    await query('delete from rate_limits where key = $1', [this.#key(key)]);
  }
}
