import pg from 'pg';
import { config } from '../config.js';

// Return NUMERIC as JS numbers (prices fit comfortably) and BIGINT ids as numbers.
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: config.databasePoolMax,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
  idleTimeoutMillis: 30000,
});

pool.on('error', (err) => {
  console.error('[db] idle client error', err.message);
});

let lastUsed = Date.now();

/**
 * A function that was paused between two requests may hold connections the database closed in the meantime.
 * Called at the start of each request: after a longer pause the idle connections are thrown away, not used.
 */
export async function dropStaleConnections(maxIdleMs = 30_000) {
  const paused = Date.now() - lastUsed;
  lastUsed = Date.now();
  if (paused < maxIdleMs) return;
  for (let n = pool.idleCount; n > 0 && pool.idleCount > 0; n--) (await pool.connect()).release(true);
}

export function query(text, params) {
  return pool.query(text, params);
}

export async function one(text, params) {
  const { rows } = await pool.query(text, params);
  return rows[0] || null;
}

export async function many(text, params) {
  const { rows } = await pool.query(text, params);
  return rows;
}

/** Run fn(client) inside a transaction. */
export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
