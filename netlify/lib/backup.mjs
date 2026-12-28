// Daily database backup into Netlify Blobs (private to this Netlify site). The file is encrypted before it is stored.
// The last 14 days are kept. Fetch one: npx netlify blobs:get backups <name> -O file.rvbk
import { getStore } from '@netlify/blobs';
import { audit } from '../../server/src/services/audit.js';
import { createBackup } from '../../server/src/services/backup.js';

const KEEP = 14;

export async function storeBackup() {
  const { file } = await createBackup();
  const store = getStore('backups');
  const name = `${new Date().toISOString().slice(0, 10)}.rvbk`;
  // Exactly this file's bytes: a small Buffer can be a window into a larger block of memory.
  await store.set(name, file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
  const check = await store.get(name, { type: 'arrayBuffer', consistency: 'strong' });
  if (check?.byteLength !== file.byteLength) throw new Error(`backup: ${name} was not stored completely`);
  const { blobs } = await store.list();
  const old = blobs.map((b) => b.key).sort().slice(0, -KEEP);
  await Promise.all(old.map((k) => store.delete(k)));
  // Lets the dashboard show when the last backup was stored.
  await audit(null, 'backup_stored', { target: name, detail: { bytes: file.byteLength } });
  console.log(`backup: stored ${name}, ${file.byteLength} bytes, removed ${old.length} old`);
}
