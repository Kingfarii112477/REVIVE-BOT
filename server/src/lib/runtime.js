/**
 * Hosting hooks. On a long-running host (Render, Docker, VPS) background work
 * just runs. On Netlify Server an instance can stop once no request is open, so
 * the entry file registers context.waitUntil here and work started after a
 * response (the debounced AI reply) keeps the instance alive until it settles.
 */
let keepAliveHook = null;

export function setKeepAlive(fn) {
  keepAliveHook = fn;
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
