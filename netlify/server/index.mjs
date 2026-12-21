// Netlify Server entry: runs the same Express app as `npm start`, adapted to
// Netlify's lifecycle (scale to zero, waitUntil, graceful shutdown).
import path from 'node:path';
import { getContext, onShutdown } from '@netlify/server';
import { createApp } from '../../server/src/app.js';
import { assertRequiredConfig, config, integrationStatus } from '../../server/src/config.js';
import { migrate } from '../../server/src/db/migrate.js';
import { pool } from '../../server/src/db/pool.js';
import { logger } from '../../server/src/lib/logger.js';
import { setKeepAlive } from '../../server/src/lib/runtime.js';
import { seedAdmin } from '../../server/src/middleware/auth.js';

const root = path.resolve(import.meta.dirname, '../..');

for (const warning of assertRequiredConfig()) logger.warn(warning);
await migrate({ dir: path.join(root, 'db/migrations') });
await seedAdmin();

// Keep the instance alive for work that continues after the response (debounced AI replies).
setKeepAlive((promise) => getContext().waitUntil(promise));

const app = createApp({ webDist: path.join(root, 'web/dist') });
app.listen(Number(process.env.PORT) || 3000, () => {
  logger.info('REVIVE PK server started on Netlify', { integrations: integrationStatus(), baseUrl: config.appBaseUrl });
});

onShutdown(async ({ drained }) => {
  await drained;
  await pool.end();
});
