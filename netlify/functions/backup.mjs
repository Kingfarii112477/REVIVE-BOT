// Daily database backup into Netlify Blobs (private to this Netlify site). The file is already encrypted when it
// leaves the server. The last 14 days are kept. Fetch one: npx netlify blobs:get backups <name> -O file.rvbk
import { getStore } from '@netlify/blobs';

const KEEP = 14;

export default async () => {
  const base = process.env.URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) {
    console.error('backup: URL or CRON_SECRET is not set');
    return;
  }
  const res = await fetch(`${base}/api/cron/backup`, { method: 'POST', headers: { 'x-cron-secret': secret } });
  if (!res.ok) {
    console.error(`backup: ${res.status} ${await res.text()}`);
    return;
  }
  const file = await res.arrayBuffer();
  const store = getStore('backups');
  const name = `${new Date().toISOString().slice(0, 10)}.rvbk`;
  await store.set(name, file);
  const check = await store.get(name, { type: 'arrayBuffer', consistency: 'strong' });
  if (check?.byteLength !== file.byteLength) {
    console.error(`backup: ${name} was not stored completely`);
    return;
  }
  const { blobs } = await store.list();
  const old = blobs.map((b) => b.key).sort().slice(0, -KEEP);
  await Promise.all(old.map((k) => store.delete(k)));
  // Lets the dashboard show when the last backup was stored.
  await fetch(`${base}/api/cron/backup-stored`, { method: 'POST', headers: { 'x-cron-secret': secret, 'content-type': 'application/json' }, body: JSON.stringify({ name, bytes: file.byteLength }) });
  console.log(`backup: stored ${name}, ${file.byteLength} bytes, removed ${old.length} old`);
};

export const config = { schedule: '17 21 * * *' };
