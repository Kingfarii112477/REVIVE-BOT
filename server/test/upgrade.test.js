// Upgrade of an existing database (the state before the five-account version) and backup / restore.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

const dir = path.resolve(import.meta.dirname, '../../db/migrations');
const url = process.env.TEST_DATABASE_URL || 'postgres://postgres@localhost:5433/revive_test';
const admin = new pg.Client({ connectionString: url });
const dbUrl = (name) => { const u = new URL(url); u.pathname = `/${name}`; return u.toString(); };
const OLD = `rv_upgrade_${process.pid}`;
const NEW = `rv_restore_${process.pid}`;
let mods;

before(async () => {
  await admin.connect();
  for (const d of [OLD, NEW]) await admin.query(`create database ${d}`);
  process.env.DATABASE_URL = dbUrl(OLD);
  process.env.DATABASE_SSL = 'false';
  process.env.JWT_SECRET = 'upgrade-test-secret-0123456789abcdef';
  mods = { ...(await import('../src/db/migrate.js')), ...(await import('../src/db/pool.js')), ...(await import('../src/services/backup.js')) };
});
after(async () => {
  await mods.pool.end().catch(() => {});
  for (const d of [OLD, NEW]) await admin.query(`drop database if exists ${d} with (force)`);
  await admin.end();
});

describe('existing installation', () => {
  test('migration 008 keeps every record and puts it into account 1', async () => {
    const before008 = fs.mkdtempSync(path.join(os.tmpdir(), 'rv-mig-'));
    for (const f of fs.readdirSync(dir).filter((x) => x < '008')) fs.copyFileSync(path.join(dir, f), path.join(before008, f));
    await mods.migrate({ dir: before008, log: () => {} });
    fs.rmSync(before008, { recursive: true });
    const q = (s, p) => mods.pool.query(s, p);
    await q(`insert into admin_users (email, password_hash, name, role) values ('o@test.pk','x','Owner','owner'), ('a@test.pk','x','Agent','agent')`);
    await q(`insert into products (sku, name, price, quantity) values ('OLD-1','Old shoe',5000,3), ('OLD-2','Empty',4000,0)`);
    await q(`insert into customers (wa_id, name) select '92300000' || lpad(i::text, 4, '0'), 'C' || i from generate_series(1, 1200) i`);
    await q(`insert into conversations (customer_id) select id from customers`);
    await q(`insert into messages (conversation_id, customer_id, direction, sender, type, body) select id, customer_id, 'inbound', 'customer', 'text', 'سلام "quote" \\ ' || id from conversations`);
    await q(`insert into orders (order_number, customer_id, conversation_id, customer_name, phone, address, city, payment_method, subtotal, total, status, stock_deducted)
             select 'RV-OLD-1', c.customer_id, c.id, 'C1', '0300', 'Street', 'Lahore', 'cod', 5000, 5000.50, 'confirmed', true from conversations c order by id limit 1`);
    const count = async () => (await q(`select (select count(*) from customers) c, (select count(*) from conversations) v, (select count(*) from messages) m, (select count(*) from orders) o, (select sum(quantity) from products) s`)).rows[0];
    const was = await count();

    await mods.migrate({ dir, log: () => {} });
    assert.deepEqual(await count(), was);
    for (const t of ['customers', 'conversations', 'orders']) assert.equal(Number((await q(`select count(*) n from ${t} where account_id is distinct from 1`)).rows[0].n), 0, t);
    assert.deepEqual((await q(`select sku, change, quantity_after, reason from inventory_movements order by sku`)).rows, [{ sku: 'OLD-1', change: 3, quantity_after: 3, reason: 'opening' }]);
    assert.deepEqual((await q('select role, account_ids from admin_users order by id')).rows, [{ role: 'owner', account_ids: null }, { role: 'agent', account_ids: null }]);
    assert.equal(Number((await q('select count(*) n from whatsapp_accounts')).rows[0].n), 5);
    await mods.migrate({ dir, log: () => {} }); // a second start changes nothing
    assert.deepEqual(await count(), was);
  });

  test('a backup restores into a new database completely, and never over existing data', async () => {
    const { file, counts } = await mods.createBackup();
    assert.equal(counts.customers, 1200);
    assert.equal(file.includes('Old shoe'), false, 'encrypted');
    await assert.rejects(mods.restoreBackup(file), /already contains/);
    const damaged = Buffer.from(file);
    damaged[damaged.length - 5] ^= 1;
    await assert.rejects(mods.readBackup(damaged), /damaged/);

    // The real command line script, against the second database.
    const f = path.join(os.tmpdir(), `rv-${process.pid}.rvbk`);
    fs.writeFileSync(f, file);
    const { execFileSync } = await import('node:child_process');
    const env = { ...process.env, DATABASE_URL: dbUrl(NEW) };
    const cwd = path.resolve(import.meta.dirname, '..');
    execFileSync('node', ['src/db/migrate.js'], { cwd, env });
    const out = execFileSync('node', ['scripts/restore-backup.js', f], { cwd, env }).toString();
    fs.rmSync(f);
    assert.match(out, /customers: 1200/);

    const fresh = new pg.Client({ connectionString: dbUrl(NEW) });
    await fresh.connect();
    try {
      for (const t of Object.keys(counts)) {
        const sum = `select count(*)::int n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from ${t} x`;
        assert.deepEqual((await fresh.query(sum)).rows, (await mods.pool.query(sum)).rows, `${t} is identical`);
      }
      const c = (await fresh.query(`insert into customers (account_id, wa_id) values (2, '923000000001') returning id`)).rows[0];
      assert.ok(Number(c.id) > 1200, 'new records continue after the old numbers');
      await fresh.query('update products set quantity = quantity - 1 where sku = $1', ['OLD-1']);
      assert.equal(Number((await fresh.query('select count(*) n from inventory_movements')).rows[0].n), 2, 'the stock log works again');
    } finally {
      await fresh.end();
    }
  });
});
