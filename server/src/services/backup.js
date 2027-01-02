import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { config } from '../config.js';
import { pool } from '../db/pool.js';

/**
 * A complete copy of the database in one encrypted file (AES-256-GCM, key derived from JWT_SECRET, like the stored
 * WhatsApp tokens). It holds customers, chats, orders, products, settings, team and accounts. Photos and videos stay
 * in Cloudinary; the file holds their links. Restore: `npm run restore -w server -- <file>` into an empty database.
 */
const MAGIC = Buffer.from('REVIVEBK1');
const SKIP = new Set(['schema_migrations', 'error_logs', 'agent_queue', 'job_locks', 'rate_limits', 'shop_logins', 'shop_sessions', 'product_looks']);
const key = () => crypto.createHash('sha256').update(`${config.jwtSecret}:revive-backup`).digest();
const zip = promisify(gzip);
const unzip = promisify(gunzip);
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;

/** Tables of the app, every table after the ones it refers to. */
async function tablesInOrder(client) {
  const names = (await client.query(`select tablename as t from pg_tables where schemaname = 'public' order by 1`)).rows.map((r) => r.t).filter((t) => !SKIP.has(t));
  const refs = (await client.query(
    `select c.relname as child, p.relname as parent from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_class p on p.oid = k.confrelid
      where k.contype = 'f' and k.connamespace = 'public'::regnamespace and c.oid <> p.oid`)).rows;
  const out = [];
  while (out.length < names.length) {
    const next = names.filter((t) => !out.includes(t) && refs.every((r) => r.child !== t || out.includes(r.parent) || !names.includes(r.parent)));
    if (!next.length) throw new Error('Tables refer to each other in a circle');
    out.push(...next);
  }
  return out;
}

const lastMigration = async (client) => (await client.query('select max(name) as m from schema_migrations')).rows[0].m;

export async function createBackup() {
  const client = await pool.connect();
  try {
    // One snapshot of all tables, also while customers are writing.
    await client.query('begin isolation level repeatable read read only');
    const data = { app: 'revive-pk', created_at: new Date().toISOString(), migration: await lastMigration(client), tables: {} };
    for (const t of await tablesInOrder(client)) {
      // Kept as the text Postgres writes, so no number or date passes through JavaScript.
      data.tables[t] = (await client.query(`select to_jsonb(x)::text as r from ${ident(t)} x`)).rows.map((r) => r.r);
    }
    await client.query('commit');
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
    const body = Buffer.concat([c.update(await zip(JSON.stringify(data))), c.final()]);
    return {
      file: Buffer.concat([MAGIC, iv, c.getAuthTag(), body]),
      name: `revive-backup-${data.created_at.slice(0, 16).replace(/[:T]/g, '-')}.rvbk`,
      counts: Object.fromEntries(Object.entries(data.tables).map(([t, rows]) => [t, rows.length])),
    };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function readBackup(file) {
  if (!file.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('This is not a REVIVE PK backup file');
  const at = MAGIC.length;
  const d = crypto.createDecipheriv('aes-256-gcm', key(), file.subarray(at, at + 12));
  d.setAuthTag(file.subarray(at + 12, at + 28));
  let plain;
  try {
    plain = Buffer.concat([d.update(file.subarray(at + 28)), d.final()]);
  } catch {
    throw new Error('The file is damaged or JWT_SECRET is not the one it was made with');
  }
  return JSON.parse(await unzip(plain));
}

/** Everything or nothing, and only into a database without business data. */
export async function restoreBackup(file) {
  const data = await readBackup(file);
  const client = await pool.connect();
  try {
    await client.query('begin');
    const now = await lastMigration(client);
    if (now !== data.migration) throw new Error(`The backup was made with ${data.migration}, this database is at ${now}. Use the program version of the backup first, then update.`);
    const tables = await tablesInOrder(client);
    const used = (await client.query(`select (select count(*) from customers) + (select count(*) from orders) + (select count(*) from products) as n`)).rows[0].n;
    if (Number(used)) throw new Error('This database already contains customers, orders or products. Restore only into a new, empty database.');
    for (const t of tables) await client.query(`alter table ${ident(t)} disable trigger user`);
    for (const t of [...tables].reverse()) await client.query(`delete from ${ident(t)}`); // the rows a new installation starts with
    const counts = {};
    for (const t of tables) {
      const rows = data.tables[t] || [];
      const cols = (await client.query(
        `select column_name as c from information_schema.columns where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER' order by ordinal_position`, [t],
      )).rows.map((r) => ident(r.c)).join(', ');
      for (let i = 0; i < rows.length; i += 500) {
        await client.query(
          `insert into ${ident(t)} (${cols}) overriding system value select ${cols} from jsonb_populate_recordset(null::${ident(t)}, $1::jsonb)`,
          [`[${rows.slice(i, i + 500).join(',')}]`],
        );
      }
      counts[t] = Number((await client.query(`select count(*) as n from ${ident(t)}`)).rows[0].n);
      if (counts[t] !== rows.length) throw new Error(`${t}: ${counts[t]} of ${rows.length} rows arrived`);
    }
    for (const t of tables) await client.query(`alter table ${ident(t)} enable trigger user`);
    // Counters continue after the highest restored number.
    const seqs = (await client.query(
      `select table_name as t, column_name as c, pg_get_serial_sequence(format('public.%I', table_name), column_name) as s
         from information_schema.columns where table_schema = 'public'`)).rows.filter((r) => r.s && tables.includes(r.t));
    for (const { t, c, s } of seqs) {
      await client.query(`select setval($1::regclass, greatest((select coalesce(max(${ident(c)}), 0) from ${ident(t)}), 1), exists (select 1 from ${ident(t)}))`, [s]);
    }
    await client.query('commit');
    return { created_at: data.created_at, counts };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
