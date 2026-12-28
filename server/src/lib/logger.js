import { query } from '../db/pool.js';

function redact(value) {
  if (!value || typeof value !== 'object') return value;
  const out = Array.isArray(value) ? [] : {};
  for (const [k, v] of Object.entries(value)) {
    if (/token|secret|password|authorization|api_?key/i.test(k)) out[k] = '[redacted]';
    else if (v && typeof v === 'object') out[k] = redact(v);
    else out[k] = v;
  }
  return out;
}

export const logger = {
  info(msg, ctx) {
    if (process.env.NODE_ENV === 'test' && !process.env.DEBUG) return;
    console.log(`[info] ${msg}`, ctx ? JSON.stringify(redact(ctx)) : '');
  },
  warn(msg, ctx) {
    if (process.env.NODE_ENV === 'test' && !process.env.DEBUG) return;
    console.warn(`[warn] ${msg}`, ctx ? JSON.stringify(redact(ctx)) : '');
  },
  /** Logs to stderr and persists to error_logs (visible in the dashboard). */
  async error(source, err, ctx = {}) {
    const message = err instanceof Error ? err.message : String(err);
    if (process.env.NODE_ENV !== 'test' || process.env.DEBUG) {
      console.error(`[error] ${source}: ${message}`, err instanceof Error && err.stack ? err.stack : '');
    }
    try {
      await query('insert into error_logs (source, message, context) values ($1, $2, $3)', [
        source,
        message.slice(0, 2000),
        JSON.stringify(redact({ ...ctx, ...(err && err.details ? { details: err.details } : {}) })),
      ]);
    } catch {
      /* database unavailable: stderr is all we have */
    }
  },
};
