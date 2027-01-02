// What every page of the shop shares: the state, the icons, and the pieces that are drawn on more than one page.
import { esc, gradeText, img, priceText, pkr, sizeLabel, waLink } from './lib.js';

export const $ = (s, el = document) => el.querySelector(s);
export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData;

// ---------------------------------------------------------------- state (bag, saved pairs and typed details stay on this phone)
export const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(`revive.${k}`)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`revive.${k}`, JSON.stringify(v)); } catch { /* private mode: kept for this visit only */ } },
  drop(k) { try { localStorage.removeItem(`revive.${k}`); } catch { /* as above */ } },
};
// The dashboard opens /shop/?preview to show a home page that is not saved yet. It is on this device only.
export const PREVIEW = new URLSearchParams(location.search).has('preview');
export const PAGE = 12;
export const S = {
  products: null, terms: null, home: store.get(PREVIEW ? 'preview' : 'home', null), failed: false, features: {}, popular: [], reviews: null,
  bag: store.get('bag', []), wish: store.get('wish', []), form: store.get('form', {}), size: {}, shown: PAGE, pairs: null, filterOpen: false,
  feed: [], channel: null, clips: store.get('clips', false), clipAt: '', clipKind: '', resume: false,
  recent: store.get('recent', []), // small copies of the pairs looked at last: a sold one can still lead to similar ones
  saved: store.get('saved', {}), // sku: { name, price } of saved pairs, as the customer last saw them
  searches: store.get('searches', []), compare: store.get('compare', []), prefs: store.get('prefs', {}), sent: store.get('sent', null),
  news: { cheaper: [], sold: [], searches: [] }, check: {},
};
/** Save a part of the state on this phone. */
export const keep = (k) => store.set(k, S[k]);
export const find = (sku) => S.products?.find((p) => p.sku === sku);
/** Filled by app.js: refresh, render, toast, go, openChat. */
export const ui = {};

/** One of the shop's own addresses. Throws an Error with the words for the customer in it. */
export async function api(path, { method = 'GET', body, timeout = 15000 } = {}) {
  const token = store.get('token', null);
  const form = body instanceof FormData;
  let r;
  try {
    r = await fetch(`/api/shop${path}`, { method, signal: after(timeout), body: form ? body : body && JSON.stringify(body),
      headers: { ...(body && !form ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  } catch {
    throw Object.assign(new Error('Check your internet and try again.'), { offline: true });
  }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(r.status < 500 && d?.error ? d.error : 'This did not work. Please try again.'), { status: r.status });
  return d;
}

// ---------------------------------------------------------------- icons
export const I = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  bag: '<path d="M5 8h14l1 13H4L5 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  heart: '<path d="M12 20.5C5 16 3 12.5 3 9a4.8 4.8 0 0 1 9-2.3A4.8 4.8 0 0 1 21 9c0 3.500-2 7-9 11.500Z"/>',
  home: '<path d="m3 11 9-8 9 8"/><path d="M5 9.500V21h5v-6h4v6h5V9.500"/>',
  shop: '<path d="M4 10v11h16V10"/><path d="M3 10 5 3h14l2 7a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0Z"/>',
  box: '<path d="M3 7.500 12 3l9 4.500v9L12 21l-9-4.500v-9Z"/><path d="m3 7.500 9 4.500 9-4.500M12 12v9"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.3-1 .8-1 1.700"/><path d="M12 17h.01"/>',
  arrow: '<path d="M4 12h16M14 6l6 6-6 6"/>',
  back: '<path d="M20 12H4M10 6l-6 6 6 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m5 13 4 4L19 7"/>',
  shield: '<path d="M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6l-7-3Z"/><path d="m9 12 2 2 4-4"/>',
  truck: '<path d="M2 6h12v11H2zM14 10h4l4 4v3h-8z"/><circle cx="6.500" cy="18.500" r="1.800"/><circle cx="17.500" cy="18.500" r="1.800"/>',
  cash: '<rect x="3" y="6" width="18" height="12" rx="1.500"/><circle cx="12" cy="12" r="2.500"/><path d="M6.500 12h.01M17.500 12h.01"/>',
  tune: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  video: '<rect x="3" y="6" width="12" height="12" rx="1.500"/><path d="m15 11 6-3v8l-6-3"/>',
  play: '<path d="M7 4.500v15l12.500-7.500L7 4.500Z"/>',
  loud: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500H4Z"/><path d="M15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>',
  mute: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500H4Z"/><path d="m16 9.500 5 5M21 9.500l-5 5"/>',
  share: '<path d="M12 15V3.500M7.500 8 12 3.500 16.500 8"/><path d="M5 12.500V20h14v-7.500"/>',
  zoom: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  spin: '<path d="M21 11.500c0 2.500-4 4.500-9 4.500s-9-2-9-4.500S7 7 12 7c2.500 0 4.700.5 6.300 1.300"/><path d="m18.800 4.500-.4 4-4-.3"/>',
  bell: '<path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 2h-15l1.500-2Z"/><path d="M10 21h4"/>',
  star: '<path d="m12 3.500 2.600 5.500 6 .8-4.400 4.200 1.100 6-5.300-2.900L6.700 20l1.100-6L3.400 9.800l6-.8L12 3.500Z"/>',
  camera: '<path d="M4 8h3.500L9 5.500h6L16.500 8H20v11H4V8Z"/><circle cx="12" cy="13" r="3.500"/>',
  spark: '<path d="M11 4c.8 4.500 2.500 6.200 7 7-4.500.8-6.200 2.500-7 7-.8-4.500-2.500-6.200-7-7 4.500-.8 6.200-2.500 7-7Z"/><path d="M19 3v4M17 5h4"/>',
  match: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="7" cy="18" r="2"/>',
  battle: '<path d="M7.500 4 4 7l9 10M16.500 4 20 7l-9 10"/><path d="m5 20 3.500-3.500M19 20l-3.500-3.500"/>',
  ruler: '<path d="m3 16 13-13 5 5L8 21l-5-5Z"/><path d="m7 12 2 2M10 9l2 2M13 6l2 2"/>',
  shirt: '<path d="m8 4-5 3 2 4 2-1v10h10V10l2 1 2-4-5-3a4 4 0 0 1-8 0Z"/>',
  compare: '<path d="M4 5h6v14H4zM14 5h6v14h-6z"/><path d="M12 3v18"/>',
  crown: '<path d="m4 8 4 4 4-7 4 7 4-4-1.500 10h-13L4 8Z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.500 20.500c1-4 4-5.500 7.500-5.500s6.500 1.500 7.500 5.500"/>',
  parcel: '<path d="M4 8.500 12 4l8 4.500v7L12 20l-8-4.500v-7Z"/><path d="m4 8.500 8 4.500 8-4.500M8 6.300l8 4.500"/>',
  story: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M3 6v12M21 6v12"/>',
  save: '<path d="M6 4h12v16l-6-4.500L6 20V4Z"/>',
  grid: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
  minus: '<path d="M6 12h12"/>', plus: '<path d="M6 12h12M12 6v12"/>',
  chat: '<path d="M4 20.500 5.300 16A8.500 8.500 0 1 1 8.500 19L4 20.500Z"/><path d="M9 9c0 3.500 2.500 6 6 6l.8-1.800-2-1-1 .8a5 5 0 0 1-1.800-1.800l.8-1-1-2L9 9Z"/>',
};
export const icon = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;

// ---------------------------------------------------------------- shared pieces
export const photo = (url, w, alt, extra = '') => `<img src="${esc(img(url, w))}" alt="${esc(alt)}" referrerpolicy="no-referrer" ${extra}>`;
export const heart = (p) => {
  const on = S.wish.includes(p.sku);
  return `<button class="heart ${on ? 'on' : ''}" data-act="wish" data-sku="${esc(p.sku)}" aria-pressed="${on}" aria-label="Save ${esc(p.name)}">${icon('heart')}</button>`;
};
/** The price, with the earlier one when it was really higher (the server checks that). */
export const price = (p) => (p.was > p.price ? `<s>${esc(pkr(p.was))}</s> <span class="now">${esc(priceText(p))}</span>` : esc(priceText(p)));
export const card = (p) => `<article class="card" data-sku="${esc(p.sku)}">
  <a class="cover" href="#/p/${encodeURIComponent(p.sku)}" aria-label="${esc(p.name)}, ${esc(priceText(p))}">
    <span class="pic${p.studio ? ' studio' : ''}">${photo(p.images[0], 500, '', 'loading="lazy"')}${p.spin ? `<i class="turns">${icon('spin')}360°</i>` : ''}${p.was > p.price ? '<i class="flag">Price lowered</i>' : ''}</span>
    <span class="info"><b>${esc(p.name)}</b><small>${esc(gradeText(p))} · Pre-Loved</small><small>${esc(sizeLabel(p.sizes))}</small>
    <span class="row"><strong>${price(p)}</strong><i class="go">${icon('arrow')}</i></span></span>
  </a>${heart(p)}</article>`;
export const grid = (list) => `<div class="grid">${list.map(card).join('')}</div>`;
export const rail = (title, list, more = '') => (list.length ? `<section><div class="head"><h2>${title}</h2>${more}</div><div class="rail cards">${list.map(card).join('')}</div></section>` : '');
export const skeleton = (n = 4) => `<div class="grid" aria-busy="true" aria-label="Loading shoes">${'<div class="card ghost"><span class="pic"></span><span class="info"><b></b><small></small><strong></strong></span></div>'.repeat(n)}</div>`;
export const link = (params) => `#/shop?${new URLSearchParams(params)}`;
export const wa = (text, label, cls) => {
  const url = waLink(S.terms?.whatsapp, text);
  return url ? `<a class="btn ${cls}" href="${esc(url)}" target="_blank" rel="noopener">${icon('chat')}${label}</a>`
    : `<button class="btn ${cls}" disabled>${icon('chat')}${S.terms ? 'WhatsApp not available' : label}</button>`;
};
export const HELLO = 'Assalam o Alaikum! Mujhe shoes chahiye.';
export const failed = (what = 'Shoes') => `<div class="empty"><h2>${what} could not load</h2><p>Check your internet and try again.</p><button class="btn solid" data-act="retry">Try again</button></div>`;
/** Something that needs the list of shoes: a placeholder while it loads. */
export const stock = (html, n) => (S.failed ? failed() : S.products ? html() : skeleton(n));
/** A row of choices: one (or, with `many`, several) can be on. */
export const choices = (act, list, on, { cls = 'pill', label = '' } = {}) => `<div class="wrap" role="group" ${label ? `aria-label="${esc(label)}"` : ''}>${list.map(([v, t, extra = '']) => {
  const is = Array.isArray(on) ? on.includes(v) : on === v;
  return `<button type="button" class="${cls} ${is ? 'on' : ''}" aria-pressed="${is}" data-act="${act}" data-v="${esc(v)}">${extra}${t}</button>`;
}).join('')}</div>`;
/** A dot in a colour. The colour itself is set by app.js after drawing: the security policy allows no style attributes. */
export const dot = (hex) => `<i class="dot" data-colour="${esc(hex)}"></i>`;
export const stars = (n) => `<span class="stars" role="img" aria-label="${n} of 5 stars">${[1, 2, 3, 4, 5].map((i) => icon('star', i <= Math.round(n) ? 'full' : '')).join('')}</span>`;
export const ago = (at) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
/** The first versions of the Android app cannot open the camera or the phone's pictures. */
export const oldApp = () => Boolean(window.ReviveApp) && !window.ReviveApp.watch;
/** A request that gives up after a while. Phones from before 2022 do not have the short way. */
export function after(ms) {
  if (AbortSignal.timeout) return AbortSignal.timeout(ms);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), ms);
  return stop.signal;
}
