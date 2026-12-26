/** Shared start of the functions that use the app's code. Import ./env.mjs before this file. */
import fs from 'node:fs';
import path from 'node:path';
import { assertRequiredConfig } from '../../server/src/config.js';
import { migrate } from '../../server/src/db/migrate.js';
import { dropStaleConnections } from '../../server/src/db/pool.js';
import { logger } from '../../server/src/lib/logger.js';
import { setJobSender, setKeepAlive } from '../../server/src/lib/runtime.js';
import { sendJob } from './jobs.mjs';

// Included by netlify.toml; where it ends up depends on how Netlify packs the function.
const migrations = () => [process.env.LAMBDA_TASK_ROOT, process.cwd(), path.resolve(import.meta.dirname || '.', '../..')]
  .filter(Boolean).map((root) => path.join(root, 'db/migrations')).find((dir) => fs.existsSync(dir));

let ready = null;

/** Settings and database, once per copy of the function. A failed start is tried again with the next request. */
export function start() {
  ready ??= (async () => {
    for (const warning of assertRequiredConfig()) logger.warn(warning);
    const dir = migrations();
    if (!dir) throw new Error('db/migrations is missing from the function bundle (netlify.toml: included_files)');
    await migrate({ dir, log: (m) => /applying/.test(m) && console.log(m) });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}

/** Turns a request handler into a Netlify function. One copy handles one request at a time. */
export function httpFunction(handle, { onStart } = {}) {
  let prepared = false;
  return async (req, context) => {
    setKeepAlive((promise) => context.waitUntil(promise));
    setJobSender((name, data) => sendJob(new URL(req.url).origin, name, data));
    try {
      await dropStaleConnections();
      await start();
      if (!prepared) await onStart?.();
      prepared = true;
    } catch (err) {
      console.error('[error] function.start', err);
      return Response.json({ error: 'The app could not start. See the function log.' }, { status: 503 }); // Meta delivers again later
    }
    return handle(req, context);
  };
}
