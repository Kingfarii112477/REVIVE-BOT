import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultMigrationsDir = path.resolve(here, '../../../db/migrations');

export async function migrate({ log = console.log, dir = defaultMigrationsDir } = {}) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const client = await pool.connect();
  try {
    // One quick question first: functions start often and almost always find the database up to date.
    const known = async () => new Set((await client.query('select name from schema_migrations')).rows.map((r) => r.name));
    const exists = (await client.query(`select to_regclass('schema_migrations') is not null as yes`)).rows[0].yes;
    const done = exists ? await known() : new Set();
    for (const file of files.filter((f) => !done.has(f))) {
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      await client.query('begin');
      try {
        // Concurrent starts wait here. The lock belongs to the transaction, so it also works through a transaction pooler.
        await client.query('select pg_advisory_xact_lock(727274)');
        await client.query(`create table if not exists schema_migrations (
          name text primary key, applied_at timestamptz not null default now())`);
        await client.query('alter table schema_migrations enable row level security');
        if (!(await known()).has(file)) {
          log(`[migrate] applying ${file}`);
          await client.query(sql);
          await client.query('insert into schema_migrations (name) values ($1)', [file]);
        }
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
    }
    log('[migrate] database is up to date');
  } finally {
    client.release();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  migrate()
    .then(() => pool.end())
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
