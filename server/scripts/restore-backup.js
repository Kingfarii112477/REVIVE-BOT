// Usage (with DATABASE_URL and the JWT_SECRET the backup was made with):
//   npm run migrate && npm run restore -w server -- /path/to/revive-backup-….rvbk
import fs from 'node:fs';
import path from 'node:path';
import { pool } from '../src/db/pool.js';
import { restoreBackup } from '../src/services/backup.js';

const file = process.argv[2];
if (!file) {
  console.error('Give the backup file: npm run restore -w server -- /path/to/file.rvbk');
  process.exit(1);
}
try {
  const { created_at: at, counts } = await restoreBackup(fs.readFileSync(path.resolve(process.env.INIT_CWD || '.', file)));
  console.log(`Restored the backup of ${at}:`);
  for (const [t, n] of Object.entries(counts)) if (n) console.log(`  ${t}: ${n}`);
} catch (err) {
  console.error(`Nothing was changed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
