// Describes the customer's photo in the background, so the page stays smooth. See look.js.
import { unpack } from './net.js';
import { describe, readSpace } from './look.js';

let ready = null;
const file = async (name) => { const r = await fetch(new URL(name, import.meta.url)); if (!r.ok) throw new Error(`${name}: ${r.status}`); return r.arrayBuffer(); };
/** Also used without a worker, on phones where a worker cannot start. */
export async function eye(pixels) {
  ready ??= Promise.all([file('eye-1.bin'), file('space-1.bin')]).then(([net, space]) => ({ net: unpack(net), space: readSpace(space) })).catch((e) => { ready = null; throw e; });
  const { net, space } = await ready;
  return describe(net, space, pixels);
}
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data }) => { try { self.postMessage({ look: await eye(data) }); } catch (e) { self.postMessage({ error: e.message }); } };
}
