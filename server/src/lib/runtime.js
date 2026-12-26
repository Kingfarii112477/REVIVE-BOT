/**
 * Hosting hooks. On a long-running host (Render, Docker, VPS) background work just runs in this process.
 * On Netlify Functions a copy of the app stops shortly after it has answered, so the entry files register:
 *  - keep alive: short work that goes on after the response (context.waitUntil, up to a minute in total),
 *  - a job sender: longer work (AI answers, campaigns) goes to the background function, which has 15 minutes.
 */
let keepAliveHook = null;
let sendJob = null;

export function setKeepAlive(fn) {
  keepAliveHook = fn;
}

export function setJobSender(fn) {
  sendJob = fn;
}

export function keepAlive(promise) {
  if (!keepAliveHook) return promise;
  try {
    keepAliveHook(promise);
  } catch {
    // Outside a request context; nothing to extend.
  }
  return promise;
}

/**
 * Work that may outlast a request. here() does it in this process; with a job sender the background function
 * does the same work (see netlify/functions/worker.mjs). If the job cannot be handed over, it is done here:
 * every job is safe to start twice (messages are stored once, recipients and chats are claimed in the database).
 */
export function inBackground(name, data, here) {
  if (!sendJob) return keepAlive(here());
  return keepAlive(sendJob(name, data).catch((err) => {
    console.warn(`[warn] job "${name}" runs in place: ${err.message}`);
    return here();
  }));
}
