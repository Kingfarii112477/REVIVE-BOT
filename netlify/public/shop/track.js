// Counts what is looked at, for the owner's numbers: "this pair was opened 12 times today". No name, no device number, no cookie.
// Sent in one small piece when the customer leaves the page, and at most every half minute.
import { S } from './core.js';

let events = [];
let searches = [];
const once = new Set();
/** sku: for events about a pair. A pair counts once per visit and kind of event. */
export function track(e, sku) {
  const key = `${e} ${sku || ''}`;
  if (once.has(key) && e !== 'order_sent') return;
  once.add(key);
  events.push(sku ? { e, sku } : { e });
}
export function searched(term, found) {
  const t = term.trim();
  if (t.length < 2 || once.has(`q ${t}`)) return;
  once.add(`q ${t}`);
  searches.push({ term: t, found });
}
export function send() {
  if (!S.features.statistics || (!events.length && !searches.length)) return;
  const body = JSON.stringify({ events: events.slice(0, 120), searches: searches.slice(0, 20) });
  events = [];
  searches = [];
  if (!navigator.sendBeacon?.('/api/shop/events', body)) fetch('/api/shop/events', { method: 'POST', body, keepalive: true }).catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (document.hidden) send(); });
addEventListener('pagehide', send);
setInterval(send, 30000);
