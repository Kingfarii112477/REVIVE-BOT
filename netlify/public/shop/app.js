import { current as clipNow, start as startFeed, step as clipStep, toggle as clipToggle, toggleSound as clipSound } from './feed.js';
import {
  allBrands, allSizes, bagTotals, esc, filterProducts, img, normSize, orderMessage, phone, pkr, priceText, productMessage, sectionParams, sectionProducts,
  sizeLabel, sizeText, still, videoMessage, waLink, wholesaleMessage,
} from './lib.js';
import { closeViewer, flyToBag, openViewer, photoOf, pop, spot, turn } from './motion.js';
import { keepSpin, openSpin } from './spin.js';

const $ = (s, el = document) => el.querySelector(s);
const PAGE = 12;
const PROVINCES = ['Punjab', 'Sindh', 'Khyber Pakhtunkhwa', 'Balochistan', 'Islamabad Capital Territory', 'Gilgit-Baltistan', 'Azad Jammu and Kashmir'];

// ---------------------------------------------------------------- state (bag, wishlist and typed details stay on this phone)
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(`revive.${k}`)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`revive.${k}`, JSON.stringify(v)); } catch { /* private mode: kept for this visit only */ } },
};
// The dashboard opens /shop/?preview to show a home page that is not saved yet. It is on this device only.
const PREVIEW = new URLSearchParams(location.search).has('preview');
const S = { products: null, terms: null, home: store.get(PREVIEW ? 'preview' : 'home', null), failed: false, bag: store.get('bag', []), wish: store.get('wish', []), form: store.get('form', {}),
  size: {}, shown: PAGE, pairs: null, filterOpen: false, feed: [], channel: null, clips: store.get('clips', false), clipAt: '', resume: false };
const find = (sku) => S.products?.find((p) => p.sku === sku);

// ---------------------------------------------------------------- icons
const I = {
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
  chat: '<path d="M4 20.500 5.300 16A8.500 8.500 0 1 1 8.500 19L4 20.500Z"/><path d="M9 9c0 3.500 2.500 6 6 6l.8-1.800-2-1-1 .8a5 5 0 0 1-1.800-1.800l.8-1-1-2L9 9Z"/>',
};
const icon = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;

// ---------------------------------------------------------------- shared pieces
const photo = (url, w, alt, extra = '') => `<img src="${esc(img(url, w))}" alt="${esc(alt)}" referrerpolicy="no-referrer" ${extra}>`;
const heart = (p) => {
  const on = S.wish.includes(p.sku);
  return `<button class="heart ${on ? 'on' : ''}" data-act="wish" data-sku="${esc(p.sku)}" aria-pressed="${on}" aria-label="Save ${esc(p.name)}">${icon('heart')}</button>`;
};
const card = (p) => `<article class="card" data-sku="${esc(p.sku)}">
  <a class="cover" href="#/p/${encodeURIComponent(p.sku)}" aria-label="${esc(p.name)}, ${esc(priceText(p))}">
    <span class="pic${p.studio ? ' studio' : ''}">${photo(p.images[0], 500, '', 'loading="lazy"')}${p.spin ? `<i class="turns">${icon('spin')}360°</i>` : ''}</span>
    <span class="info"><b>${esc(p.name)}</b><small>${esc(p.condition || 'Pre-Loved')} · Pre-Loved</small><small>${esc(sizeLabel(p.sizes))}</small>
    <span class="row"><strong>${esc(priceText(p))}</strong><i class="go">${icon('arrow')}</i></span></span>
  </a>${heart(p)}</article>`;
const grid = (list) => `<div class="grid">${list.map(card).join('')}</div>`;
const skeleton = (n = 4) => `<div class="grid" aria-busy="true" aria-label="Loading shoes">${'<div class="card ghost"><span class="pic"></span><span class="info"><b></b><small></small><strong></strong></span></div>'.repeat(n)}</div>`;
/** The shop's channel on WhatsApp. Nothing when the owner removed it. */
const channelUrl = () => (/^https:\/\/(www\.)?whatsapp\.com\/channel\//.test(S.channel || '') ? S.channel : '');
const channelCard = () => (channelUrl() ? `<a class="channel" href="${esc(channelUrl())}" target="_blank" rel="noopener"><span class="mark"><img src="/shop/img/mark.webp" alt=""></span>
      <span class="grow"><b>REVIVE.PK channel</b><small>New arrivals and videos on WhatsApp</small></span><i class="pill on">Follow</i></a>` : '');
const poster = (v, w) => img(v.poster || find(v.sku)?.images[0], w);
const link = (params) => `#/shop?${new URLSearchParams(params)}`;
const wa = (text, label, cls) => {
  const url = waLink(S.terms?.whatsapp, text);
  return url ? `<a class="btn ${cls}" href="${esc(url)}" target="_blank" rel="noopener">${icon('chat')}${label}</a>`
    : `<button class="btn ${cls}" disabled>${icon('chat')}${S.terms ? 'WhatsApp not available' : label}</button>`;
};
const failed = () => `<div class="empty"><h2>Shoes could not load</h2><p>Check your internet and try again.</p><button class="btn solid" data-act="retry">Try again</button></div>`;
const stock = (html, n) => (S.failed ? failed() : S.products ? html() : skeleton(n));

// ---------------------------------------------------------------- pages
const wholesaleBanner = () => {
  const w = S.terms?.wholesale;
  return `<section class="bulk"><img src="/shop/img/wholesale.webp" width="908" height="768" alt="Stacked REVIVE PK shoe boxes" loading="lazy">
    <div><p class="eyebrow">Bulk deals</p><h2>Wholesale available</h2>
    <ul class="ticks">${[w ? `${w.min_pairs} to ${w.max_pairs} pairs` : 'Bulk lots', 'Stock for resellers and shops', 'Delivery all over Pakistan']
      .map((x) => `<li>${icon('check')}${x}</li>`).join('')}</ul>
    <a class="btn solid wide" href="#/wholesale">See wholesale ${icon('arrow')}</a></div></section>`;
};

/** Where a button of the home page leads: a page of the shop, the WhatsApp chat or a website. */
const cta = (label, to, cls) => {
  if (!label || !to) return '';
  if (to === 'whatsapp') return wa('Assalam o Alaikum! Mujhe shoes chahiye.', esc(label), cls);
  const out = to.startsWith('https://');
  return out || to.startsWith('#/') ? `<a class="btn ${cls}" href="${esc(to)}" ${out ? 'target="_blank" rel="noopener"' : ''}>${esc(label)} ${cls.includes('solid') ? icon('arrow') : ''}</a>` : '';
};
const lines = (v) => esc(v).replace(/\n/g, '<br>');
const dims = (m) => (m.width && m.height ? `width="${Number(m.width)}" height="${Number(m.height)}"` : '');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData;
// Without a picture of the owner's own: the 3D shoe (shoe.js). The photo is only for phones that cannot show it.
const PHOTO = '<img src="/shop/img/hero.webp" width="928" height="768" alt="Black running shoe above a round stage under a spotlight">';
const line = (d, w, h) => `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path d="${d}"/></svg>`;
const STAGE = `<div class="stage"><div class="grab" tabindex="0" role="application" aria-label="Black running shoe in 3D. Drag it, or use the arrow keys, to turn it"></div>
      <div class="hint"><p>${line('M9 11a21 21 0 0 1 30 0M9 5v6h6M39 5v6h-6M21 27V16a2 2 0 0 1 4 0v6l6.5 1.3a3 3 0 0 1 2.4 3.4L33 32a4 4 0 0 1-4 3.5h-4.5a5 5 0 0 1-3.9-1.9L16 28.5a1.9 1.9 0 0 1 2.9-2.4L21 27.5', 48, 38)}<span>Drag to explore</span></p><button type="button" class="move" hidden>${line('M9 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM12 18h2M4 9l-1.5 3L4 15M22 9l1.5 3-1.5 3', 26, 24)}Move your phone to explore</button></div></div>`;
let stage = null; // one stage for the whole visit: it moves into each new drawing of the home page
function hero3d() {
  const place = $('.hero .stage');
  if (!place) { if (!S.home && route().name === 'home') import('./shoe.js').catch(() => {}); return; } // fetched while the shop loads
  if (stage) { place.replaceWith(stage); return; }
  stage = place;
  const flat = () => { if (!stage.querySelector('img')) stage.insertAdjacentHTML('afterbegin', PHOTO); stage.classList.add('flat'); };
  const late = setTimeout(flat, 7000); // very slow internet: the photo first, the 3D shoe when it arrives
  import('./shoe.js').then((m) => m.start(stage, flat)).then((shoe) => {
    clearTimeout(late);
    stage.classList.remove('flat');
    // The light goes on when the opening screen leaves.
    const root = document.documentElement;
    const lit = () => /boot(ed|-out)/.test(root.className) && (shoe.begin(), true);
    if (!lit()) { const wait = new MutationObserver(() => lit() && wait.disconnect()); wait.observe(root, { attributeFilter: ['class'] }); }
  }).catch(() => { clearTimeout(late); flat(); });
}
/** Hero video: silent loop. With "reduce motion" or data saver on, the customer starts it. */
const heroMedia = (m) => {
  if (!m) return STAGE;
  if (m.type === 'video') return `<video class="own" src="${esc(m.url)}" ${m.poster ? `poster="${esc(still(m.poster))}"` : ''} ${dims(m)} muted loop playsinline ${calm ? 'controls preload="none"' : 'autoplay preload="auto"'} aria-label="REVIVE PK video"></video>`;
  return `<img class="own" src="${esc(img(m.url, 1200))}" ${dims(m)} alt="" fetchpriority="high">`;
};

const sections = {
  trust: () => `<ul class="trust">
      <li>${icon('shield')}<span><b>A-Grade checked</b><small>Condition shown on every pair</small></span></li>
      <li>${icon('truck')}<span><b>Nationwide delivery</b><small>All over Pakistan</small></span></li>
      <li>${icon('cash')}<span><b>Cash on Delivery</b><small>Retail orders only</small></span></li>
      <li>${icon('box')}<span><b>Retail &amp; wholesale</b><small>Single pairs and bulk</small></span></li></ul>`,
  sizes: (s) => (S.products?.length ? `<section><h2 class="eyebrow">${esc(s.title || 'Shop by size')}</h2><div class="rail">${allSizes(S.products).map((x) => `<a class="chip" href="${esc(link({ size: x }))}">${esc(x)}</a>`).join('')}</div></section>` : ''),
  brands: (s) => (S.products?.length ? `<section><h2 class="eyebrow">${esc(s.title || 'Shop by brand')}</h2><div class="rail">${allBrands(S.products).slice(0, 12).map((b) => `<a class="pill" href="${esc(link({ brand: b }))}">${esc(b)}</a>`).join('')}</div></section>` : ''),
  arrivals: (s) => `<section><div class="head"><h2>${esc(s.title || 'New arrivals')}</h2><a href="${link({ gender: 'new' })}">View all ${icon('arrow')}</a></div>
      ${stock(() => (S.products.length ? grid(S.products.slice(0, s.limit || 8)) : '<p class="empty">New stock is coming soon.</p>'))}</section>`,
  videos(s) {
    const list = (S.feed || []).slice(0, 10);
    if (!list.length) return channelCard() && `<section>${channelCard()}</section>`;
    return `<section><div class="head"><h2>${esc(s.title || 'Videos')}</h2><a href="#/videos">View all ${icon('arrow')}</a></div>
      <div class="rail reels">${list.map((v) => {
        const p = v.sku && find(v.sku);
        const words = p?.name || v.caption.split('\n')[0];
        return `<a class="reel" href="#/videos/${encodeURIComponent(v.id)}" aria-label="Video${words ? `: ${esc(words)}` : ''}">${poster(v, 400) ? photo(poster(v, 400), 400, '', 'loading="lazy"') : ''}<i>${icon('play')}</i>${words ? `<span>${p ? `<b>${esc(priceText(p))}</b>` : ''}${esc(words)}</span>` : ''}</a>`;
      }).join('')}</div>${channelCard()}</section>`;
  },
  wholesale: () => wholesaleBanner(),
  products(s) {
    const list = S.products ? sectionProducts(S.products, s) : [];
    if (!list.length) return ''; // everything in it is sold
    const more = sectionParams(s);
    return `<section><div class="head"><h2>${esc(s.title)}</h2>${more ? `<a href="${esc(link(more))}">View all ${icon('arrow')}</a>` : ''}</div>${grid(list)}</section>`;
  },
  banner(s) {
    const m = s.media;
    const words = s.title || s.text || (s.button && s.link);
    if (!m && !words) return '';
    return `<section class="promo ${m && words ? '' : 'one'}">${!m ? '' : m.type === 'video'
      ? `<video src="${esc(m.url)}" ${m.poster ? `poster="${esc(still(m.poster))}"` : ''} ${dims(m)} controls playsinline preload="none"></video>`
      : `<img src="${esc(img(m.url, 1200))}" ${dims(m)} alt="${esc(words ? '' : 'REVIVE PK')}" loading="lazy">`}
      ${words ? `<div>${s.title ? `<h2>${esc(s.title)}</h2>` : ''}${s.text ? `<p class="muted">${lines(s.text)}</p>` : ''}${cta(s.button, s.link, 'solid wide')}</div>` : ''}</section>`;
  },
  text: (s) => `<section class="words">${s.title ? `<h2>${esc(s.title)}</h2>` : ''}<p class="muted">${lines(s.text)}</p></section>`,
};
const heroGhost = '<section class="hero ghost" aria-busy="true" aria-label="Loading"><div><b></b><strong></strong><small></small></div><span class="pic"></span></section>';
const hero = (h) => {
  const [first, ...rest] = h.title.split('\n');
  const buttons = [cta(h.button, h.link, 'solid'), cta(h.button2, h.link2, 'line')].filter(Boolean);
  return `<section class="hero"><div>${h.eyebrow ? `<p class="eyebrow lead">${esc(h.eyebrow)}</p>` : ''}<h1>${esc(first)}${rest.map((l) => ` <span>${esc(l)}</span>`).join('')}</h1>
      ${h.text ? `<p class="muted">${esc(h.text)}</p>` : ''}
      ${buttons.length ? `<div class="${buttons.length > 1 ? 'pair' : 'solo'}">${buttons.join('')}</div>` : ''}</div>${heroMedia(h.media)}</section>`;
};

const pages = {
  home() {
    return { tab: 'home', html: `
    <form class="search" data-form="search" role="search">${icon('search')}<input name="q" type="search" placeholder="Search shoes, brand or size" aria-label="Search shoes"></form>
    ${S.home ? `${hero(S.home.hero)}
    ${S.home.sections.map((x) => (Object.hasOwn(sections, x.type) ? sections[x.type](x) : '')).join('\n')}` : S.failed ? failed() : heroGhost}` };
  },

  shop(_, f) {
    const list = S.products ? filterProducts(S.products, f) : [];
    const set = (k, v) => { const n = { ...f, [k]: v }; for (const x of Object.keys(n)) if (!n[x]) delete n[x]; return esc(link(n)); };
    const tab = (v, t) => `<a class="pill ${(f.gender || '') === v ? 'on' : ''}" ${(f.gender || '') === v ? 'aria-current="true"' : ''} href="${set('gender', v)}">${t}</a>`;
    const active = ['q', 'brand', 'size', 'max'].filter((k) => f[k]);
    const label = (k) => (k === 'size' ? sizeText(f[k]) : k === 'max' ? `Up to ${pkr(f[k])}` : f[k]);
    return { tab: 'shop', html: `
    <form class="search" data-form="search" role="search">${icon('search')}<input name="q" type="search" value="${esc(f.q || '')}" placeholder="Search shoes, brand or size" aria-label="Search shoes"></form>
    <h1 class="title">All shoes</h1><p class="muted">A-Grade Pre-Loved Footwear</p>
    <div class="rail">${tab('', 'All')}${tab('men', 'Men')}${tab('women', 'Women')}${tab('new', 'New arrivals')}</div>
    <div class="pair tools"><button class="btn line" data-act="filter" aria-expanded="${S.filterOpen}">${icon('tune')}Brand</button>
      <label class="btn line">Sort: <select data-act="sort" aria-label="Sort shoes">${[['', 'Newest'], ['low', 'Low price'], ['high', 'High price']]
        .map(([v, t]) => `<option value="${v}" ${(f.sort || '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
    ${S.products ? `<div class="wrap" ${S.filterOpen ? '' : 'hidden'}>${allBrands(S.products).map((b) => `<a class="pill ${f.brand === b ? 'on' : ''}" href="${set('brand', f.brand === b ? '' : b)}">${esc(b)}</a>`).join('')}</div>
    <p class="eyebrow">Size</p><div class="rail">${allSizes(S.products).map((s) => {
      const on = f.size && normSize(f.size) === s;
      return `<a class="chip ${on ? 'on' : ''}" ${on ? 'aria-current="true"' : ''} href="${set('size', on ? '' : s)}">${esc(s)}</a>`;
    }).join('')}</div>` : ''}
    ${active.length ? `<div class="wrap">${active.map((k) => `<a class="pill x" href="${set(k, '')}" aria-label="Remove ${esc(label(k))}">${esc(label(k))}${icon('close')}</a>`).join('')}</div>` : ''}
    ${stock(() => (list.length ? `<p class="count">${list.length} ${list.length === 1 ? 'pair' : 'pairs'}</p>${grid(list.slice(0, S.shown))}
      ${list.length > S.shown ? '<button class="btn line wide" data-act="more">Load more</button>' : ''}`
      : `<div class="empty"><h2>No pair found</h2><p>Try another size or brand, or ask us on WhatsApp.</p>${wa('Assalam o Alaikum! Mujhe shoes chahiye.', 'Ask on WhatsApp', 'solid')}</div>`), 6)}` };
  },

  p(sku) {
    if (!S.products) return { bar: 'Product', html: S.failed ? failed() : skeleton(2) };
    const p = find(sku);
    if (!p) return { bar: 'Product', html: '<div class="empty"><h2>This pair is sold</h2><p>Every pre-loved pair is a single piece. See what is in stock now.</p><a class="btn solid" href="#/shop">See all shoes</a></div>' };
    if (p.sizes.length === 1) S.size[sku] = p.sizes[0];
    const size = S.size[sku];
    const more = S.products.filter((x) => x.sku !== sku && x.sizes.some((s) => p.sizes.includes(s))).slice(0, 8);
    const facts = [['Grade', p.condition], ['Condition', p.condition_notes], ['Colour', p.color], ['Material', p.material], ['Type', p.type], ['Product ID', p.sku]].filter(([, v]) => v);
    const clip = p.video ? { url: p.video, poster: img(p.images[0], 1000) } : S.feed.find((v) => v.sku === sku);
    const slides = p.images.length + (clip ? 1 : 0);
    const inBag = S.bag.some((b) => b.sku === sku);
    return { bar: 'Product', heart: p, foot: true, html: `<div class="product">
    <div class="gallery" data-sku="${esc(sku)}"><div class="screen"><div class="slides" tabindex="0" aria-label="Photos of ${esc(p.name)}">${p.images.map((u, i) => photo(u, 1000, `${p.name}, photo ${i + 1}`, `data-act="zoom" data-i="${i}" ${i ? 'loading="lazy"' : 'fetchpriority="high"'}`)).join('')}
      ${clip ? `<video src="${esc(clip.url)}" controls playsinline preload="none" ${clip.poster ? `poster="${esc(still(clip.poster))}"` : ''}></video>` : ''}</div>
      ${slides > 1 ? `<span class="at" aria-hidden="true"><b>1</b> / ${slides}</span>` : ''}<button class="icon full" data-act="zoom" aria-label="Photos in full screen">${icon('zoom')}</button>
      ${p.spin ? `<button class="turns" data-act="spin" aria-label="Turn this pair around, 360 degree view">${icon('spin')}360° view</button>` : ''}</div>
      ${slides > 1 ? `<div class="thumbs">${p.images.map((u, i) => `<button data-act="slide" data-i="${i}" class="${i ? '' : 'on'}" aria-label="Photo ${i + 1}">${photo(u, 160, '', 'loading="lazy"')}</button>`).join('')}
      ${clip ? `<button data-act="slide" data-i="${p.images.length}" aria-label="Video">${icon('video')}</button>` : ''}</div>` : ''}</div>
    <div class="buy">${p.brand ? `<p class="eyebrow">${esc(p.brand)}</p>` : ''}<h1>${esc(p.name)}</h1><span class="tag">${esc(p.condition || 'A-grade')} · Pre-Loved</span>
      <p class="price">${esc(priceText(p))}</p>
      ${p.sizes.length ? `<h2 class="label" id="sz">Select size${p.sizes.every((s) => sizeText(s).startsWith('EUR')) ? ' (EUR)' : ''}</h2><div class="wrap" role="group" aria-labelledby="sz">${p.sizes.map((s) => `<button class="chip ${s === size ? 'on' : ''}" aria-pressed="${s === size}" data-act="size" data-sku="${esc(sku)}" data-size="${esc(s)}">${esc(normSize(s))}</button>`).join('')}</div>`
        : '<p class="muted">Ask our team on WhatsApp for the size of this pair.</p>'}
      <div class="actions"><button class="btn line" data-act="order" data-sku="${esc(sku)}" ${S.terms.whatsapp ? '' : 'disabled'}>${icon('chat')}Order on WhatsApp</button>
        ${inBag ? '<a class="btn solid" href="#/bag">View bag</a>' : `<button class="btn solid" data-act="add" data-sku="${esc(sku)}">Add to bag</button>`}</div>
      <dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <ul class="plain"><li>${icon('cash')}Cash on Delivery</li><li>${icon('truck')}Delivery all over Pakistan</li><li>${icon('video')}Ask for a live video on WhatsApp</li></ul>
      ${p.description ? `<details open><summary>Description</summary><p>${esc(p.description)}</p></details>` : ''}
      <details><summary>Delivery and payment</summary><p>${payText()}</p></details></div></div>
    ${more.length ? `<section><div class="head"><h2>More in your size</h2></div><div class="rail cards">${more.map(card).join('')}</div></section>` : ''}` };
  },

  videos(id) {
    if (!S.products) return { tab: 'videos', html: S.failed ? failed() : '<div class="feed wait" aria-busy="true" aria-label="Loading videos"></div>' };
    if (!S.feed.length) return { tab: 'videos', html: `<h1 class="title">Videos</h1><div class="empty"><h2>New videos are coming</h2><p>Follow our WhatsApp channel to see them first.</p></div>${channelCard()}` };
    const follow = channelUrl() ? `<a class="pill" href="${esc(channelUrl())}" target="_blank" rel="noopener">Follow</a>` : '';
    return { tab: 'videos', feed: (S.resume && S.clipAt) || id || true, html: `<h1 class="away">Videos</h1><div class="feed" tabindex="0" aria-label="Videos, swipe up for the next one">${S.feed.map((v) => {
      const p = v.sku && find(v.sku);
      const tall = !v.width || !v.height || v.height > v.width * 1.2;
      const ask = waLink(S.terms.whatsapp, videoMessage(v, p, videoUrl(v.id)));
      return `<article class="clip" data-id="${esc(v.id)}" aria-label="${esc(p?.name || v.caption.split('\n')[0] || 'REVIVE PK video')}">
        <video class="${tall ? 'tall' : ''}" data-src="${esc(v.url)}" ${poster(v, 720) ? `poster="${esc(poster(v, 720))}"` : ''} muted loop playsinline preload="none"></video>
        <button class="tap" data-act="clip" aria-label="Play or pause">${icon('play')}</button>
        <p class="bad" role="status">This video did not load. Tap to try again.</p>
        <div class="side"><button data-act="clipsound" aria-pressed="false" aria-label="Turn sound on">${icon('loud', 'on')}${icon('mute', 'off')}<span>Sound</span></button>
          <button data-act="share" data-id="${esc(v.id)}">${icon('share')}<span>Share</span></button>
          ${ask ? `<a href="${esc(ask)}" target="_blank" rel="noopener">${icon('chat')}<span>Ask</span></a>` : ''}</div>
        <div class="under"><p class="who"><span class="mark"><img src="/shop/img/mark.webp" alt=""></span><b>REVIVE.PK</b>${follow}</p>
          ${v.caption ? `<button class="words" data-act="caption" aria-expanded="false">${lines(v.caption)}</button>` : ''}
          ${p ? `<a class="strip" href="#/p/${encodeURIComponent(p.sku)}">${photo(p.images[0], 160, '')}<span><b>${esc(p.name)}</b><small>${esc(sizeLabel(p.sizes))}</small></span><strong>${esc(priceText(p))}</strong>${icon('arrow')}</a>`
            : v.sold ? `<a class="strip" href="#/shop"><span><b>This pair is sold</b><small>See the shoes in stock now</small></span>${icon('arrow')}</a>` : ''}</div>
        <span class="run"><i></i></span></article>`;
    }).join('')}<article class="clip end"><div><h2>You have seen all videos</h2><p class="muted">New ones come with every new stock.</p>${channelCard()}<a class="btn solid wide" href="#/shop">See all shoes ${icon('arrow')}</a></div></article></div>` };
  },

  bag() {
    const items = S.bag.map((b) => ({ ...b, live: find(b.sku) }));
    if (!S.products && S.bag.length) return { bar: 'Your bag', html: S.failed ? failed() : skeleton(2) };
    if (!items.length) return { bar: 'Your bag', html: '<div class="empty"><h2>Your bag is empty</h2><p>Add a pair you like and it will wait for you here.</p><a class="btn solid" href="#/shop">See all shoes</a></div>' };
    const ok = items.filter((i) => i.live).map((i) => ({ ...i.live, size: i.size }));
    const t = bagTotals(ok, S.terms);
    const f = S.form;
    const field = (k, label, attrs) => `<label class="field"><span>${label}</span><input name="${k}" value="${esc(f[k] || '')}" required ${attrs}><em id="e-${k}" role="alert"></em></label>`;
    return { bar: 'Your bag', html: `<form class="bag" data-form="order" novalidate><div>
    ${items.map((i) => `<article class="item ${i.live ? '' : 'gone'}">${i.live ? photo(i.live.images[0], 240, '') : '<span class="noimg"></span>'}<div><b>${esc(i.live?.name || i.name)}</b>
      <small>${i.live ? `${esc(i.live.condition || 'A-grade')} · Pre-Loved` : 'Sold. Please remove this pair.'}</small>${i.size ? `<small>${esc(sizeText(i.size))}</small>` : ''}${i.live ? `<strong>${esc(priceText(i.live))}</strong>` : ''}</div>
      <button type="button" class="icon" data-act="remove" data-sku="${esc(i.sku)}" aria-label="Remove ${esc(i.live?.name || i.name)}">${icon('close')}</button></article>`).join('')}
    ${ok.length ? `<h2 class="eyebrow">Delivery details</h2>
    ${field('name', 'Full name', 'autocomplete="name" placeholder="Your full name"')}
    ${field('phone', 'WhatsApp number', 'type="tel" inputmode="tel" autocomplete="tel" placeholder="03XX XXXXXXX"')}
    ${field('address', 'Full address', 'autocomplete="street-address" placeholder="House, street, area"')}
    <div class="pair">${field('city', 'City', 'autocomplete="address-level2" placeholder="e.g. Quetta"')}
    <label class="field"><span>Province</span><select name="province" required><option value="">Select</option>${PROVINCES.map((p) => `<option ${f.province === p ? 'selected' : ''}>${p}</option>`).join('')}</select><em id="e-province" role="alert"></em></label></div></div>
    <div class="sum"><h2 class="eyebrow">Payment</h2><div class="paycard">${icon('cash')}<div><b>Cash on Delivery</b><p>${payText()}</p></div></div>
    <dl class="facts total"><div><dt>Delivery charge, paid in advance</dt><dd>${pkr(t.delivery)}</dd></div>
      <div class="big"><dt>Pay on delivery</dt><dd>${t.unpriced ? 'Confirmed on WhatsApp' : pkr(t.shoes)}</dd></div></dl>
    <button class="btn solid wide" ${S.terms.whatsapp ? '' : 'disabled'}>${icon('chat')}Place order on WhatsApp</button>
    <p class="muted small">WhatsApp opens with your order written. Press send to finish. Nothing is reserved until our team confirms.</p></div>` : '</div>'}</form>` };
  },

  wholesale() {
    const w = S.terms?.wholesale;
    if (!w) return { tab: 'wholesale', html: S.failed ? failed() : `<h1 class="title">Wholesale</h1>${skeleton(2)}` };
    const choices = [50, 100, 200, 300, 500].filter((n) => n >= w.min_pairs && n <= w.max_pairs);
    if (!S.pairs) S.pairs = choices.includes(100) ? 100 : choices[0] || w.min_pairs;
    const steps = [
      ['Token', `Send ${w.tokens.map(pkr).join(', ')} or another amount we agree on.`],
      ['Selection', 'Our team selects your pairs from the lot.'],
      ['Video', 'You get a video of exactly those pairs on WhatsApp.'],
      ['Approval', 'Nothing is final without your approval. If you do not like the pairs, the full token is refunded.'],
      ['Bilty', 'We pack the pairs and book them with TCS. You get the receipt and tracking ID.'],
      ['Remaining payment', 'Due once you have the bilty details. Your token is deducted from it.'],
    ];
    return { tab: 'wholesale', html: `<section class="whole"><div><p class="eyebrow">Bulk deals</p><h1 class="title">Wholesale available</h1><p class="muted">Imported A-grade pre-loved shoes for resellers and shops</p>
      <img class="boxes" src="/shop/img/wholesale.webp" width="908" height="768" alt="Stacked REVIVE PK shoe boxes">
      <div class="offer">${w.price ? `<p><b>${pkr(w.price)}</b> per pair</p>` : '<p><b>Best rate</b> on WhatsApp</p>'}<small>${w.min_pairs} to ${w.max_pairs} pairs</small></div>
      <p class="note">${icon('cash')}<span><b>No Cash on Delivery on wholesale.</b> You pay a refundable token first, and the rest once you have the bilty details.</span></p>
      ${w.lot_info ? `<h2 class="label">What is in the lot</h2><p class="muted">${esc(w.lot_info)}</p>` : ''}</div>
    <div><h2 class="label">How it works</h2><ol class="steps">${steps.map(([a, b]) => `<li><div><b>${a}</b><small>${esc(b)}</small></div></li>`).join('')}</ol>
      <form class="quote" data-form="wholesale" novalidate><h2>Get a quote</h2><p class="label" id="pr">Number of pairs</p>
      <div class="wrap" role="group" aria-labelledby="pr">${choices.map((n) => `<button type="button" class="chip ${n === S.pairs ? 'on' : ''}" aria-pressed="${n === S.pairs}" data-act="pairs" data-n="${n}">${n}</button>`).join('')}</div>
      ${w.price ? `<p class="calc">${S.pairs} pairs × ${pkr(w.price)} = <b>${pkr(S.pairs * w.price)}</b></p>` : ''}
      <label class="field"><span>Your name</span><input name="name" value="${esc(S.form.name || '')}" autocomplete="name" required><em id="e-name" role="alert"></em></label>
      <label class="field"><span>City</span><input name="city" value="${esc(S.form.city || '')}" autocomplete="address-level2" required><em id="e-city" role="alert"></em></label>
      <button class="btn solid wide" ${S.terms.whatsapp ? '' : 'disabled'}>${icon('chat')}Get wholesale quote</button></form></div></section>` };
  },

  wishlist() {
    const list = (S.products || []).filter((p) => S.wish.includes(p.sku));
    return { tab: 'wishlist', html: `<h1 class="title">Wishlist</h1>${stock(() => (list.length ? grid(list)
      : '<div class="empty"><h2>Nothing saved yet</h2><p>Tap the heart on a pair to keep it here.</p><a class="btn solid" href="#/shop">See all shoes</a></div>'), 2)}` };
  },

  help() {
    return { tab: 'help', html: `<img class="logo" src="/shop/img/logo.webp" width="192" height="192" alt="REVIVE logo"><h1 class="title mid">How to order</h1>
    <ol class="steps"><li><div><b>Choose your pair</b><small>Pick your size and look at all the photos.</small></div></li>
      <li><div><b>Send the order on WhatsApp</b><small>The message is written for you. Just press send.</small></div></li>
      <li><div><b>Pay the delivery charge</b><small>${S.terms ? `${pkr(S.terms.delivery_charge)} per pair, in advance. Account details come on WhatsApp.` : 'Paid in advance. Account details come on WhatsApp.'}</small></div></li>
      <li><div><b>Pay for the shoes on delivery</b><small>In cash, when the parcel arrives.</small></div></li></ol>
    <p class="note">${icon('box')}<span>Wholesale has no Cash on Delivery. <a href="#/wholesale">See how wholesale works</a></span></p>
    ${wa('Assalam o Alaikum! Mujhe ek baat poochni hai.', 'Chat on WhatsApp', 'solid wide')}
    ${channelCard()}
    <button class="btn line wide sound" data-act="sound" aria-pressed="${store.get('sound', true)}">Opening sound: ${store.get('sound', true) ? 'on' : 'off'}</button>
    <p class="muted small mid"><a href="/privacy">Privacy policy</a></p>` };
  },
};
const payText = () => {
  const t = S.terms;
  return `The delivery charge${t?.delivery_charge ? ` of ${pkr(t.delivery_charge)} per pair` : ''} is paid in advance${t?.payment_method ? ` by ${esc(t.payment_method)}` : ''}. You pay for the shoes in cash when the parcel arrives.`;
};

// ---------------------------------------------------------------- render
function route() {
  const [path, qs] = (location.hash.slice(2) || '').split('?');
  const [name, arg] = path.split('/');
  return { name: Object.hasOwn(pages, name) ? name : 'home', arg: arg ? decodeURIComponent(arg) : '', params: Object.fromEntries(new URLSearchParams(qs)) };
}
// With videos in the shop they get a tab of their own; Help then moves to the top bar.
const TABS = () => [['home', 'Home', ''], ['shop', 'Shop', 'shop'], ...(S.clips ? [['videos', 'Videos', 'videos']] : []), ['wholesale', 'Wholesale', 'wholesale'], ['wishlist', 'Wishlist', 'wishlist'],
  ...(S.clips ? [] : [['help', 'Help', 'help']])];
const TAB_ICON = { home: 'home', shop: 'shop', videos: 'play', wholesale: 'box', wishlist: 'heart', help: 'help' };
const videoUrl = (id) => `${location.origin}/shop/#/videos/${encodeURIComponent(id)}`;

function render() {
  const { name, arg, params } = route();
  const v = pages[name](arg, params);
  const bagLink = `<a class="icon" href="#/bag" aria-label="Bag, ${S.bag.length} ${S.bag.length === 1 ? 'pair' : 'pairs'}">${icon('bag')}<span class="badge">${S.bag.length}</span></a>`;
  $('#top').innerHTML = `<div class="in">
    ${v.bar ? `<button class="icon back" data-act="back" aria-label="Back">${icon('back')}</button><p class="bar">${v.bar}</p>` : ''}
    <a class="brand ${v.bar ? 'wideonly' : ''}" href="#/" aria-label="REVIVE PK home"><span class="mark"><img src="/shop/img/mark.webp" alt=""></span><span><b>REVIVE PK</b><small>Give Quality a Second Life</small></span></a>
    <nav class="links" aria-label="Shop">${[['Men', link({ gender: 'men' })], ['Women', link({ gender: 'women' })], ['New arrivals', link({ gender: 'new' })], ...(S.clips ? [['Videos', '#/videos']] : []), ['Wholesale', '#/wholesale'], ['Help', '#/help']].map(([t, h]) => `<a href="${h}">${t}</a>`).join('')}</nav>
    <div class="right">${v.bar ? '' : `<a class="icon" href="#/shop" data-act="gosearch" aria-label="Search">${icon('search')}</a>${S.clips ? `<a class="icon helplink" href="#/help" aria-label="Help">${icon('help')}</a>` : ''}`}${v.heart ? heart(v.heart) : ''}<a class="icon wideonly" href="#/wishlist" aria-label="Wishlist">${icon('heart')}</a>${bagLink}</div></div>`;
  // A redraw does not start the hero video again.
  const playing = $('.hero video');
  $('#main').innerHTML = (PREVIEW ? '<p class="preview" role="status">Preview. Customers do not see this until you press Save.</p>' : '') + v.html;
  const clip = $('.hero video');
  if (clip && playing?.getAttribute('src') === clip.getAttribute('src')) clip.replaceWith(playing);
  const shown = $('.hero video');
  if (shown && !calm) { shown.muted = true; shown.play().catch(() => {}); } // some browsers wait for a tap: the first picture stays
  hero3d();
  document.body.className = [`page-${name}`, v.bar ? 'sub' : '', v.foot ? 'foot' : ''].join(' ');
  $('#tabs').innerHTML = TABS().map(([k, t, h]) => `<a href="#/${h}" class="${v.tab === k ? 'on' : ''}" ${v.tab === k ? 'aria-current="page"' : ''}>${icon(TAB_ICON[k])}<span>${t}</span></a>`).join('');
  const chat = waLink(S.terms?.whatsapp, 'Assalam o Alaikum! Mujhe shoes chahiye.');
  $('#float').innerHTML = !v.bar && name !== 'help' && name !== 'videos' && chat ? `<a href="${esc(chat)}" target="_blank" rel="noopener" aria-label="Chat on WhatsApp">${icon('chat')}</a>` : '';
  const p = name === 'p' && find(arg);
  document.title = p ? `${p.name} | REVIVE PK` : 'REVIVE PK | A-Grade Pre-Loved Footwear';
  // The chosen size or category is never hidden at the end of its row.
  document.querySelectorAll('.rail .on').forEach((el) => { const r = el.closest('.rail'); r.scrollLeft = el.offsetLeft - (r.clientWidth - el.offsetWidth) / 2; });
  const slides = $('.slides');
  slides?.addEventListener('scroll', () => {
    const at = Math.round(slides.scrollLeft / slides.clientWidth);
    if (slides.at === at) return;
    slides.at = at;
    document.querySelectorAll('.thumbs button').forEach((b, i) => {
      b.classList.toggle('on', i === at);
      if (i === at) b.parentElement.scrollTo({ left: b.offsetLeft - (b.parentElement.clientWidth - b.offsetWidth) / 2 });
    });
    const n = $('.screen .at b');
    if (n) n.textContent = at + 1;
  }, { passive: true });
  // The small photo of the card is already on the phone: it stands in until the big one has arrived.
  const big = $('.slides img');
  if (p && big && !big.complete) {
    big.style.backgroundImage = `url("${img(p.images[0], 500)}")`;
    for (const e of ['load', 'error']) big.addEventListener(e, () => { big.style.backgroundImage = ''; }, { once: true });
  }
  keepSpin($('.screen'), p?.sku);
  if (v.feed) startFeed($('.feed'), { first: v.feed === true ? '' : v.feed, calm });
}
/** Redraw without moving the page or the photo the customer is looking at. */
function refresh() {
  $('#main').classList.remove('enter');
  const y = scrollY;
  const x = $('.slides')?.scrollLeft || 0;
  const rails = [...document.querySelectorAll('.rail')].map((r) => r.scrollLeft);
  render();
  if ($('.slides')) $('.slides').scrollTo({ left: x, behavior: 'instant' });
  document.querySelectorAll('.rail').forEach((r, i) => { r.scrollLeft = rails[i] || 0; });
  scrollTo({ top: y, behavior: 'instant' });
}
let toastTimer;
function toast(t) {
  $('#toast').textContent = t;
  $('#toast').className = 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').className = ''; }, 2400);
}

async function load(opts) {
  S.failed = false;
  try {
    const r = await fetch('/api/shop/catalog?v=2', opts); // the same address as the preload in index.html
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    S.products = d.products;
    S.terms = d.terms;
    S.feed = d.feed || [];
    S.channel = d.channel;
    S.at = Date.parse(d.at) || Date.now();
    S.clips = S.feed.length > 0;
    store.set('clips', S.clips); // the next visit starts with the right tabs
    if (!PREVIEW && d.home) { S.home = d.home; store.set('home', d.home); } // kept, so the next visit starts with the right hero
  } catch {
    // Keep showing what is already on screen when a later refresh fails.
    if (!S.products) S.failed = true;
  }
}

// ---------------------------------------------------------------- actions
const openChat = (text) => { const url = waLink(S.terms.whatsapp, text); if (!window.open(url, '_blank')) location.href = url; };
const needSize = (p) => p.sizes.length > 1 && !S.size[p.sku];
const askSize = () => { toast('Select your size first'); $('#sz')?.scrollIntoView({ block: 'center' }); };
const go = (params) => { S.shown = PAGE; S.fresh = true; location.hash = link(params).slice(1); };

const acts = {
  back() { if (S.moved) history.back(); else location.hash = '#/shop'; },
  async retry() { S.failed = false; render(); await load(); render(); },
  more() { S.shown += PAGE; refresh(); },
  filter() { S.filterOpen = !S.filterOpen; refresh(); },
  gosearch() { setTimeout(() => $('.search input')?.focus(), 60); },
  wish({ sku }) {
    const saved = !S.wish.includes(sku);
    S.wish = S.wish.includes(sku) ? S.wish.filter((s) => s !== sku) : [...S.wish, sku];
    store.set('wish', S.wish);
    refresh();
    if (saved) [...document.querySelectorAll('.heart')].filter((h) => h.dataset.sku === sku).forEach((h) => pop(h.firstElementChild));
  },
  size({ sku, size }) { S.size[sku] = size; refresh(); },
  zoom({ i }) {
    const p = find(route().arg);
    if (!p) return;
    openViewer(p.images.map((u, n) => photo(u, 1600, `${p.name}, photo ${n + 1}`, n === Number(i) ? '' : 'loading="lazy"')), Math.min(Number(i ?? $('.slides').at ?? 0), p.images.length - 1));
  },
  spin() { const p = find(route().arg); if (p?.spin) openSpin($('.screen'), p.sku, p.spin, { name: p.name, calm }); },
  clip: () => clipToggle(),
  clipsound: () => clipSound(),
  caption(_, el) { el.setAttribute('aria-expanded', el.classList.toggle('open')); },
  async share({ id }) {
    const url = videoUrl(id);
    try {
      if (navigator.share) await navigator.share({ title: 'REVIVE PK', url });
      else { await navigator.clipboard.writeText(url); toast('Link copied'); }
    } catch (e) { if (e.name !== 'AbortError') toast('Sharing did not work'); }
  },
  slide({ i }) { const s = $('.slides'); s.scrollTo({ left: i * s.clientWidth }); },
  add({ sku }) {
    const p = find(sku);
    if (needSize(p)) return askSize();
    S.bag = [...S.bag.filter((b) => b.sku !== sku), { sku, size: S.size[sku] || null, name: p.name }];
    store.set('bag', S.bag);
    const from = spot(photoOf(sku));
    refresh();
    flyToBag(from);
    return toast('Added to your bag');
  },
  remove({ sku }) { S.bag = S.bag.filter((b) => b.sku !== sku); store.set('bag', S.bag); refresh(); },
  order({ sku }) { const p = find(sku); return needSize(p) ? askSize() : openChat(productMessage({ ...p, size: S.size[sku] })); },
  pairs({ n }) { S.pairs = Number(n); refresh(); },
  sound() {
    const on = !store.get('sound', true);
    store.set('sound', on);
    refresh();
    window.reviveBoot?.sound(on);
  },
};
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && el.tagName !== 'SELECT') acts[el.dataset.act]?.(el.dataset, el);
  if (e.target.closest('a[href^="#/"]')) { S.fresh = true; S.shown = PAGE; }
});
document.addEventListener('change', (e) => { if (e.target.dataset.act === 'sort') go({ ...route().params, sort: e.target.value }); });
document.addEventListener('input', (e) => {
  if (!e.target.closest('[data-form="order"],[data-form="wholesale"]')) return;
  S.form[e.target.name] = e.target.value;
  store.set('form', S.form);
  const err = $(`#e-${e.target.name}`);
  if (err) err.textContent = '';
});
/** Show what is missing next to each field; focus the first one. */
function check(form, rules) {
  let first;
  for (const [k, msg, ok] of rules) {
    const bad = !ok(form.elements[k].value.trim());
    $(`#e-${k}`).textContent = bad ? msg : '';
    form.elements[k].setAttribute('aria-invalid', bad);
    if (bad) first ??= form.elements[k];
  }
  first?.focus();
  return !first;
}
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const v = (k) => form.elements[k].value.trim();
  if (form.dataset.form === 'search') return go({ ...(route().name === 'shop' ? route().params : {}), q: v('q') });
  if (form.dataset.form === 'wholesale') {
    if (!check(form, [['name', 'Enter your name', (x) => x.length > 1], ['city', 'Enter your city', (x) => x.length > 1]])) return undefined;
    return openChat(wholesaleMessage({ pairs: S.pairs, name: v('name'), city: v('city') }));
  }
  if (S.bag.some((b) => !find(b.sku))) return toast('Remove the sold pair first');
  if (!check(form, [['name', 'Enter your full name', (x) => x.length > 2], ['phone', 'Enter a number like 0312 3456789', phone],
    ['address', 'Enter house, street and area', (x) => x.length > 7], ['city', 'Enter your city', (x) => x.length > 1], ['province', 'Select your province', Boolean]])) return undefined;
  const items = S.bag.map((b) => ({ ...find(b.sku), size: b.size }));
  return openChat(orderMessage(items, { name: v('name'), phone: phone(v('phone')), address: v('address'), city: v('city'), province: v('province') }, S.terms));
});
// A photo link that no longer works shows the logo instead of a broken picture.
document.addEventListener('error', (e) => {
  if (e.target.tagName === 'IMG' && !e.target.src.includes('/shop/img/')) { e.target.src = '/shop/img/logo.webp'; e.target.classList.add('missing'); }
}, true);

// ---------------------------------------------------------------- start
const scrolls = new Map();
let here = location.hash;
history.scrollRestoration = 'manual';
addEventListener('scroll', () => scrolls.set(here, scrollY), { passive: true });
addEventListener('hashchange', () => {
  const y = S.fresh ? 0 : scrolls.get(location.hash) || 0;
  // Changing a filter stays where the filters are.
  const same = here.split('?')[0] === '#/shop' && location.hash.split('?')[0] === '#/shop';
  const keep = scrollY;
  const [was, now] = [here, location.hash].map((h) => (h.startsWith('#/p/') ? decodeURIComponent(h.slice(4).split('?')[0]) : ''));
  closeViewer();
  if ($('.clip')) S.clipAt = clipNow();
  S.resume = !S.fresh; // coming back to the videos continues where the customer left
  S.fresh = false;
  S.moved = true;
  here = location.hash;
  $('#toast').className = '';
  if (same) { render(); return scrollTo({ top: Math.min(keep, 320), behavior: 'instant' }); }
  // To or from the page of a pair: its photo travels along.
  return turn(() => {
    render();
    $('#main').classList.add('enter');
    $('#main').focus({ preventScroll: true });
    scrollTo({ top: y, behavior: 'instant' });
  }, now || was);
});
// Back button of the phone with the photos open: only the photos close, on the page the same photo is showing.
addEventListener('popstate', () => {
  const at = closeViewer();
  const s = $('.slides');
  if (at !== null && s) s.scrollTo({ left: at * s.clientWidth, behavior: 'instant' });
});
document.addEventListener('keydown', (e) => {
  if (route().name !== 'videos' || !$('.clip') || e.target.closest('a, button, input')) return;
  const key = { ArrowDown: () => clipStep(1), ArrowUp: () => clipStep(-1), ' ': clipToggle, m: clipSound }[e.key];
  if (key) { e.preventDefault(); key(); }
});
// The preview follows the dashboard: pressing Preview again updates the tab that is open.
if (PREVIEW) addEventListener('storage', (e) => { if (e.key === 'revive.preview') { S.home = store.get('preview', null); refresh(); } });
/** Fetch the shoes again and show them, unless the customer is typing, watching a video or has photos in full screen. */
let loadedAt = Date.now();
async function renew(opts) {
  loadedAt = Date.now();
  await load(opts);
  if (!/^(INPUT|SELECT)$/.test(document.activeElement?.tagName) && route().name !== 'videos' && !$('.viewer')) refresh();
}
// Sold pairs disappear when the customer comes back to the app.
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - loadedAt >= 60000) renew(); });
render();
load().then(() => {
  render();
  $('#main').classList.add('enter');
  window.reviveBoot?.ready();
  // After a quiet hour the CDN answers at once with the last list it has and makes a new one: that one is ready a moment later.
  if (Date.now() - S.at > 150000) setTimeout(renew, 9000, { cache: 'no-cache' });
});
