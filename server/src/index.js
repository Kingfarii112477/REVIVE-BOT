import { assertRequiredConfig, config, integrationStatus } from './config.js';
import { createApp } from './app.js';
import { migrate } from './db/migrate.js';
import { pool } from './db/pool.js';
import { startScheduler } from './jobs/scheduler.js';
import { logger } from './lib/logger.js';
import { seedAdmin } from './middleware/auth.js';

async function main() {
  for (const warning of assertRequiredConfig()) logger.warn(warning);
  await migrate();
  await seedAdmin();
  const app = createApp();
  const server = app.listen(config.port, (err) => {
    if (err) throw err;
    logger.info(`REVIVE PK server listening on :${config.port}`, { integrations: integrationStatus() });
    console.log(`Dashboard: ${config.appBaseUrl}  ·  Webhook: ${config.appBaseUrl}/webhook/whatsapp`);
  });
  startScheduler();
  const shutdown = () => {
    server.close(() => pool.end().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

process.on('unhandledRejection', (err) => logger.error('process.unhandledRejection', err));

main().catch((err) => {
  console.error(`[fatal] ${err.message}`);
  process.exit(1);
});
