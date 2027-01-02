import {
  $, HELLO, PAGE, PREVIEW, S, api, calm, card, choices, dot, failed, find, grid, heart, icon, keep, link, photo, price, rail, skeleton, stars, stock, store, ui, wa,
} from './core.js';
import { current as clipNow, start as startFeed, step as clipStep, toggle as clipToggle, toggleSound as clipSound } from './feed.js';
import {
  allBrands, allSizes, bagTotals, esc, filterProducts, gradeText, img, news, normSize, orderMessage, phone, pkr, priceText, productMessage, searchName, sectionParams,
  sectionProducts, sizeLabel, sizeText, still, videoMessage, waLink, wholesaleMessage,
} from './lib.js';
import { closeViewer, flyToBag, openViewer, photoOf, pop, spot, turn } from './motion.js';
import { keepSpin, openSpin } from './spin.js';
import { searched, track } from './track.js';
import { COLOURS, KINDS, coloursOf, forYou, kindOf, similar } from './traits.js';

const PROVINCES = ['Punjab', 'Sindh', 'Khyber Pakhtunkhwa', 'Balochistan', 'Islamabad Capital Territory', 'Gilgit-Baltistan', 'Azad Jammu and Kashmir'];
const RECENT = 12;
const COMPARE = 3;

// ---------------------------------------------------------------- shared pieces
/** The shop's channel on WhatsApp. Nothing when the owner removed it. */
const channelUrl = () => (/^https:\/\/(www\.)?whatsapp\.com\/channel\//.test(S.channel || '') ? S.channel : '');
const channelCard = () => (channelUrl() ? `<a class="channel" href="${esc(channelUrl())}" target="_blank" rel="noopener"><span class="mark"><img src="/shop/img/mark.webp" alt=""></span>
      <span class="grow"><b>REVIVE.PK channel</b><small>New arrivals and videos on WhatsApp</small></span><i class="pill on">Follow</i></a>` : '');
const poster = (v, w) => img(v.poster || find(v.sku)?.images[0], w);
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
  if (to === 'whatsapp') return wa(HELLO, esc(label), cls);
  const out = to.startsWith('https://');
  return out || to.startsWith('#/') ? `<a class="btn ${cls}" href="${esc(to)}" ${out ? 'target="_blank" rel="noopener"' : ''}>${esc(label)} ${cls.includes('solid') ? icon('arrow') : ''}</a>` : '';
};
const lines = (v) => esc(v).replace(/\n/g, '<br>');
const dims = (m) => (m.width && m.height ? `width="${Number(m.width)}" height="${Number(m.height)}"` : '');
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

/** What the shop can do besides selling, for the strip on the home page and the Discover page. */
const TOOLS = () => [
  ['ask', 'spark', 'Ask for a shoe', 'Say what you need in English, Urdu or Roman Urdu', true],
  ['photo', 'camera', 'Search with a photo', 'Find the pairs that look most like your picture', S.features.photo_search],
  ['match', 'match', 'Find my match', 'Five short questions, pairs that fit you', S.features.quiz !== false],
  ['battle', 'battle', 'Sneaker battle', 'Two pairs, one vote. New ones every day', S.features.battle],
  ['size', 'ruler', 'Size help', 'From your foot in cm, or a size you wear', true],
  ['outfit', 'shirt', 'Style an outfit', 'Which shoes go with your clothes', true],
  ['compare', 'compare', 'Compare pairs', S.compare.length ? `${S.compare.length} chosen` : 'Two or three pairs side by side', true],
].filter((t) => t[4]);
/** Small copies of pairs looked at before; the ones still in stock with their price of today. */
const recentPairs = (but) => S.recent.filter((r) => r.sku !== but).map((r) => find(r.sku)).filter(Boolean);
const wished = () => S.wish.map(find).filter(Boolean);

const sections = {
  trust: () => `<ul class="trust">
      <li>${icon('shield')}<span><b>A-Grade checked</b><small>Condition shown on every pair</small></span></li>
      <li>${icon('truck')}<span><b>Nationwide delivery</b><small>All over Pakistan</small></span></li>
      <li>${icon('cash')}<span><b>Cash on Delivery</b><small>Retail orders only</small></span></li>
      <li>${icon('box')}<span><b>Retail &amp; wholesale</b><small>Single pairs and bulk</small></span></li></ul>`,
  sizes: (s) => (S.products?.length ? `<section><h2 class="eyebrow">${esc(s.title || 'Shop by size')}</h2><div class="rail">${allSizes(S.products).map((x) => `<a class="chip" href="${esc(link({ size: x }))}">${esc(x)}</a>`).join('')}</div></section>` : ''),
  discover: (s) => `<section><div class="head"><h2>${esc(s.title || 'Find your pair')}</h2><a href="#/discover">View all ${icon('arrow')}</a></div>
      <div class="rail tiles">${TOOLS().slice(0, 5).map(([to, i, t]) => `<a class="tile" href="#/${to}">${icon(i)}<b>${t}</b></a>`).join('')}</div></section>`,
  kinds(s) {
    const n = new Map();
    for (const p of S.products || []) if (kindOf(p)) n.set(kindOf(p), [...(n.get(kindOf(p)) || []), p]);
    if (n.size < 2) return '';
    return `<section><h2 class="eyebrow">${esc(s.title || 'Shop by type')}</h2><div class="rail kinds">${Object.keys(KINDS).filter((k) => n.has(k)).map((k) => `<a class="kind" href="${link({ type: k })}">${photo(n.get(k)[0].images[0], 300, '', 'loading="lazy"')}<span><b>${KINDS[k]}</b><small>${n.get(k).length} ${n.get(k).length === 1 ? 'pair' : 'pairs'}</small></span></a>`).join('')}</div></section>`;
  },
  // These four need real numbers, or something the customer did. Without that they are not there.
  popular: (s) => rail(esc(s.title || 'Popular now'), S.popular.map(find).filter(Boolean).slice(0, 10), `<a href="${link({ sort: 'popular' })}">View all ${icon('arrow')}</a>`),
  foryou: (s) => rail(esc(s.title || 'For you'), forYou(S.products || [], { recent: recentPairs(), wish: wished(), size: S.prefs.size }, 10)),
  recent: (s) => rail(esc(s.title || 'Seen last'), recentPairs().slice(0, 10)),
  reviews: (s) => (S.reviews?.count ? `<section><a class="channel" href="#/reviews"><span class="grow"><b>${esc(s.title || 'Customer reviews')}</b><small>${S.reviews.average} of 5 from ${S.reviews.count} ${S.reviews.count === 1 ? 'buyer' : 'buyers'}</small></span>${stars(S.reviews.average)}</a></section>` : ''),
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
    const list = S.products ? filterProducts(S.products, f, S.popular) : [];
    const set = (k, v) => { const n = { ...f, [k]: v }; for (const x of Object.keys(n)) if (!n[x]) delete n[x]; return esc(link(n)); };
    /** A filter that can have several values: tapping one adds it or takes it away. */
    const swap = (k, v) => { const on = (f[k] || '').split(',').filter(Boolean); return set(k, (on.includes(v) ? on.filter((x) => x !== v) : [...on, v]).join(',')); };
    const has = (k, v) => (f[k] || '').split(',').includes(v);
    const tab = (v, t) => `<a class="pill ${(f.gender || '') === v ? 'on' : ''}" ${(f.gender || '') === v ? 'aria-current="true"' : ''} href="${set('gender', v)}">${t}</a>`;
    const chip = (k, v, t, cls = 'pill', extra = '') => `<a class="${cls} ${has(k, v) ? 'on' : ''}" ${has(k, v) ? 'aria-current="true"' : ''} href="${swap(k, v)}">${extra}${esc(t)}</a>`;
    const one = (k) => (k === 'size' ? f.size.split(',').map(sizeText).join(', ') : k === 'max' ? `Up to ${pkr(f.max)}` : k === 'min' ? `From ${pkr(f.min)}` : k === 'type' ? f.type.split(',').map((x) => KINDS[x]).join(', ')
      : k === 'color' ? f.color.split(',').map((x) => COLOURS[x]?.[0]).join(', ') : k === 'offer' ? 'Price lowered' : f[k]);
    const active = ['q', 'brand', 'type', 'color', 'size', 'min', 'max', 'offer'].filter((k) => f[k]);
    const all = S.products || [];
    const kinds = Object.keys(KINDS).filter((k) => all.some((p) => kindOf(p) === k));
    const colours = Object.keys(COLOURS).filter((c) => all.some((p) => coloursOf(p).includes(c)));
    const top = Math.max(0, ...all.map((p) => p.price || 0));
    const sorts = [['', 'Newest'], ...(S.popular.length ? [['popular', 'Popular']] : []), ['low', 'Low price'], ['high', 'High price']];
    return { tab: 'shop', html: `
    <form class="search" data-form="search" role="search">${icon('search')}<input name="q" type="search" value="${esc(f.q || '')}" placeholder="Search shoes, brand or size" aria-label="Search shoes" maxlength="80">${S.features.photo_search ? `<a class="icon" href="#/photo" aria-label="Search with a photo">${icon('camera')}</a>` : ''}</form>
    <h1 class="title">All shoes</h1><p class="muted">A-Grade Pre-Loved Footwear</p>
    <div class="rail">${tab('', 'All')}${tab('men', 'Men')}${tab('women', 'Women')}${tab('new', 'New arrivals')}</div>
    <div class="pair tools"><button class="btn line" data-act="filter" aria-expanded="${S.filterOpen}">${icon('tune')}Filters${active.length ? ` (${active.length})` : ''}</button>
      <label class="btn line">Sort: <select data-act="sort" aria-label="Sort shoes">${sorts.map(([v, t]) => `<option value="${v}" ${(f.sort || '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
    ${S.products ? `<div class="filters" ${S.filterOpen ? '' : 'hidden'}>
      ${kinds.length > 1 ? `<h2 class="eyebrow">Type</h2><div class="wrap">${kinds.map((k) => chip('type', k, KINDS[k])).join('')}</div>` : ''}
      ${colours.length > 1 ? `<h2 class="eyebrow">Colour</h2><div class="wrap">${colours.map((c) => chip('color', c, COLOURS[c][0], 'pill', dot(COLOURS[c][1]))).join('')}</div>` : ''}
      <h2 class="eyebrow">Price</h2><div class="wrap">${[6000, 8000, 10000, 15000].filter((n) => n < top).map((n) => `<a class="pill ${f.max === String(n) ? 'on' : ''}" href="${set('max', f.max === String(n) ? '' : String(n))}">Up to ${pkr(n)}</a>`).join('')}${all.some((p) => p.was > p.price) ? `<a class="pill ${f.offer ? 'on' : ''}" href="${set('offer', f.offer ? '' : '1')}">Price lowered</a>` : ''}</div>
      <h2 class="eyebrow">Brand</h2><div class="wrap">${allBrands(all).map((b) => chip('brand', b, b)).join('')}</div>
      <button class="btn solid wide" data-act="filterdone">${list.length ? `Show ${list.length} ${list.length === 1 ? 'pair' : 'pairs'}` : 'No pair fits'}</button></div>
    <p class="eyebrow">Size</p><div class="rail">${allSizes(all).map((x) => chip('size', x, x, 'chip')).join('')}</div>` : ''}
    ${active.length ? `<div class="wrap">${active.map((k) => `<a class="pill x" href="${set(k, '')}" aria-label="Remove ${esc(one(k))}">${esc(one(k))}${icon('close')}</a>`).join('')}
      <button class="pill x" data-act="savesearch">${icon('save')}${S.searches.some((x) => x.id === searchId(f)) ? 'Search saved' : 'Save this search'}</button></div>` : ''}
    ${stock(() => (list.length ? `<p class="count" role="status">${list.length} ${list.length === 1 ? 'pair' : 'pairs'}</p>${grid(list.slice(0, S.shown))}
      ${list.length > S.shown ? '<button class="btn line wide" data-act="more">Load more</button>' : ''}`
      : `<div class="empty"><h2>No pair found</h2><p>Try another size or brand. Save the search to see here when such a pair arrives, or ask us on WhatsApp.</p>${wa(HELLO, 'Ask on WhatsApp', 'solid')}</div>`), 6)}` };
  },

  p(sku) {
    if (!S.products) return { bar: 'Product', html: S.failed ? failed() : skeleton(2) };
    const p = find(sku);
    const last = S.recent.find((r) => r.sku === sku);
    if (!p) return { bar: 'Product', html: `<div class="empty"><h2>This pair is sold</h2><p>Every pre-loved pair is a single piece. See what is in stock now.</p><a class="btn solid" href="#/shop">See all shoes</a></div>${last ? rail('Similar pairs in stock', similar(last, S.products)) : ''}` };
    if (p.sizes.length === 1) S.size[sku] = p.sizes[0];
    const size = S.size[sku];
    const like = similar(p, S.products);
    const more = S.products.filter((x) => x.sku !== sku && !like.includes(x) && x.sizes.some((s) => p.sizes.includes(s))).slice(0, 8);
    const facts = [['Grade', p.condition], ['Condition', p.condition_notes], ['Colour', p.color], ['Material', p.material], ['Type', p.type], ['In stock', p.several ? 'More than one pair' : 'One pair'], ['Product ID', p.sku]].filter(([, v]) => v);
    const clip = p.video ? { url: p.video, poster: img(p.images[0], 1000) } : S.feed.find((v) => v.sku === sku);
    const slides = p.images.length + (clip ? 1 : 0);
    const inBag = S.bag.some((b) => b.sku === sku);
    const compared = S.compare.includes(sku);
    const tool = (act, i, t, on) => `<button data-act="${act}" data-sku="${esc(sku)}" ${on === undefined ? '' : `aria-pressed="${on}" class="${on ? 'on' : ''}"`}>${icon(i)}<span>${t}</span></button>`;
    return { bar: 'Product', heart: p, foot: true, html: `<div class="product">
    <div class="gallery" data-sku="${esc(sku)}"><div class="screen"><div class="slides" tabindex="0" aria-label="Photos of ${esc(p.name)}">${p.images.map((u, i) => photo(u, 1000, `${p.name}, photo ${i + 1}`, `data-act="zoom" data-i="${i}" ${i ? 'loading="lazy"' : 'fetchpriority="high"'}`)).join('')}
      ${clip ? `<video src="${esc(clip.url)}" controls playsinline preload="none" ${clip.poster ? `poster="${esc(still(clip.poster))}"` : ''}></video>` : ''}</div>
      ${slides > 1 ? `<span class="at" aria-hidden="true"><b>1</b> / ${slides}</span>` : ''}<button class="icon full" data-act="zoom" aria-label="Photos in full screen">${icon('zoom')}</button>
      ${p.spin ? `<button class="turns" data-act="spin" aria-label="Turn this pair around, 360 degree view">${icon('spin')}360° view</button>` : ''}</div>
      ${slides > 1 ? `<div class="thumbs">${p.images.map((u, i) => `<button data-act="slide" data-i="${i}" class="${i ? '' : 'on'}" aria-label="Photo ${i + 1}">${photo(u, 160, '', 'loading="lazy"')}</button>`).join('')}
      ${clip ? `<button data-act="slide" data-i="${p.images.length}" aria-label="Video">${icon('video')}</button>` : ''}</div>` : ''}
      <div class="extras">${tool('story', 'story', 'Story')}${tool('compare', 'compare', compared ? 'Comparing' : 'Compare', compared)}<a href="#/outfit?sku=${encodeURIComponent(sku)}">${icon('shirt')}<span>Style it</span></a>${tool('sharepair', 'share', 'Share')}</div></div>
    <div class="buy">${p.brand ? `<p class="eyebrow">${esc(p.brand)}</p>` : ''}<h1>${esc(p.name)}</h1><span class="tag">${esc(gradeText(p))} · Pre-Loved</span>
      <p class="price">${price(p)}</p>${p.was > p.price ? '<p class="muted small">The price of this pair was lowered.</p>' : ''}
      ${p.sizes.length ? `<div class="head tight"><h2 class="label" id="sz">Select size${p.sizes.every((s) => sizeText(s).startsWith('EUR')) ? ' (EUR)' : ''}</h2><a href="#/size${p.gender === 'women' ? '?gender=women' : ''}">${icon('ruler')}Size help</a></div><div class="wrap" role="group" aria-labelledby="sz">${p.sizes.map((s) => `<button class="chip ${s === size ? 'on' : ''}" aria-pressed="${s === size}" data-act="size" data-sku="${esc(sku)}" data-size="${esc(s)}">${esc(normSize(s))}</button>`).join('')}</div>${p.eur?.length ? `<p class="muted small about">About EUR ${esc(p.eur.join(', '))}</p>` : ''}`
        : '<p class="muted">Ask our team on WhatsApp for the size of this pair.</p>'}
      <div class="actions"><button class="btn line" data-act="order" data-sku="${esc(sku)}" ${S.terms.whatsapp ? '' : 'disabled'}>${icon('chat')}Order on WhatsApp</button>
        ${inBag ? '<a class="btn solid" href="#/bag">View bag</a>' : `<button class="btn solid" data-act="add" data-sku="${esc(sku)}">Add to bag</button>`}</div>
      <dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <ul class="plain"><li>${icon('cash')}Cash on Delivery</li><li>${icon('truck')}Delivery all over Pakistan</li><li>${icon('video')}Ask for a live video on WhatsApp</li>${S.reviews?.count ? `<li>${icon('star')}<a href="#/reviews">Customer reviews: ${S.reviews.average} of 5 (${S.reviews.count})</a></li>` : ''}</ul>
      ${p.description ? `<details open><summary>Description</summary><p>${esc(p.description)}</p></details>` : ''}
      <details><summary>Delivery and payment</summary><p>${payText()}</p></details></div></div>
    ${rail('Similar pairs', like)}${rail('More in your size', more)}${rail('Seen last', recentPairs(sku))}` };
  },

  videos(id, f) {
    if (!S.products) return { tab: 'videos', html: S.failed ? failed() : '<div class="feed wait" aria-busy="true" aria-label="Loading videos"></div>' };
    if (!S.feed.length) return { tab: 'videos', html: `<h1 class="title">Videos</h1><div class="empty"><h2>New videos are coming</h2><p>Follow our WhatsApp channel to see them first.</p></div>${channelCard()}` };
    const pairOf = (v) => v.sku && find(v.sku);
    const mine = S.clipKind === 'foryou' ? forYou(S.products, { recent: recentPairs(), wish: wished() }, 60).map((p) => p.sku) : [];
    const views = {
      hot: (v) => S.popular.includes(v.sku), stock: (v) => Boolean(pairOf(v)), foryou: (v) => mine.includes(v.sku),
      ...Object.fromEntries(Object.keys(KINDS).map((k) => [k, (v) => kindOf(pairOf(v) || {}) === k])),
    };
    const kinds = [['', 'All'], ['stock', 'In stock'], ['hot', 'Popular'], ...(S.recent.length || S.wish.length ? [['foryou', 'For you']] : []), ...Object.entries(KINDS)]
      .filter(([k]) => !k || k === 'foryou' || S.feed.some(views[k]));
    const shown = (!id && views[S.clipKind] && S.feed.filter(views[S.clipKind])) || [];
    const feed = S.clipKind === 'foryou' ? [...shown].sort((a, b) => mine.indexOf(a.sku) - mine.indexOf(b.sku)) : S.clipKind === 'hot' ? [...shown].sort((a, b) => S.popular.indexOf(a.sku) - S.popular.indexOf(b.sku)) : shown;
    const list = feed.length ? feed : S.feed;
    const on = feed.length ? S.clipKind : '';
    const follow = channelUrl() ? `<a class="pill" href="${esc(channelUrl())}" target="_blank" rel="noopener">Follow</a>` : '';
    return { tab: 'videos', feed: (S.resume && S.clipAt) || id || true, html: `<h1 class="away">Videos</h1>${kinds.length > 2 ? `<div class="rail clipkinds" role="group" aria-label="Which videos">${kinds.map(([k, t]) => `<button class="pill ${k === on ? 'on' : ''}" aria-pressed="${k === on}" data-act="clipkind" data-v="${k}">${t}</button>`).join('')}</div>` : ''}<div class="feed" tabindex="0" aria-label="Videos, swipe up for the next one">${list.map((v) => {
      const p = pairOf(v);
      const tall = !v.width || !v.height || v.height > v.width * 1.2;
      const ask = waLink(S.terms.whatsapp, videoMessage(v, p, videoUrl(v.id)));
      return `<article class="clip ${p ? 'sells' : ''}" data-id="${esc(v.id)}" aria-label="${esc(p?.name || v.caption.split('\n')[0] || 'REVIVE PK video')}">
        <video class="${tall ? 'tall' : ''}" data-src="${esc(v.url)}" ${poster(v, 720) ? `poster="${esc(poster(v, 720))}"` : ''} muted loop playsinline preload="none"></video>
        <button class="tap" data-act="clip" aria-label="Play or pause">${icon('play')}</button>
        <p class="bad" role="status">This video did not load. Tap to try again.</p>
        <div class="side"><button data-act="clipsound" aria-pressed="false" aria-label="Turn sound on">${icon('loud', 'on')}${icon('mute', 'off')}<span>Sound</span></button>
          ${p ? `<button data-act="wish" data-sku="${esc(p.sku)}" class="${S.wish.includes(p.sku) ? 'kept' : ''}" aria-pressed="${S.wish.includes(p.sku)}" aria-label="Save ${esc(p.name)}">${icon('heart')}<span>Save</span></button>` : ''}
          <button data-act="share" data-id="${esc(v.id)}">${icon('share')}<span>Share</span></button>
          ${ask ? `<a href="${esc(ask)}" target="_blank" rel="noopener">${icon('chat')}<span>Ask</span></a>` : ''}</div>
        <div class="under"><p class="who"><span class="mark"><img src="/shop/img/mark.webp" alt=""></span><b>REVIVE.PK</b>${follow}</p>
          ${v.caption ? `<button class="words" data-act="caption" aria-expanded="false">${lines(v.caption)}</button>` : ''}
          ${p ? `<a class="strip" href="#/p/${encodeURIComponent(p.sku)}">${photo(p.images[0], 160, '')}<span><b>${esc(p.name)}</b><small>${esc(sizeLabel(p.sizes))}</small></span><strong>${price(p)}</strong>${icon('arrow')}</a>
            <div class="grab2">${p.sizes.length > 1 ? p.sizes.slice(0, 5).map((x) => `<button class="chip ${S.size[p.sku] === x ? 'on' : ''}" aria-pressed="${S.size[p.sku] === x}" aria-label="Size ${esc(sizeText(x))}" data-act="clipsize" data-sku="${esc(p.sku)}" data-size="${esc(x)}">${esc(normSize(x))}</button>`).join('') : ''}
              <button class="btn solid" data-act="clipadd" data-sku="${esc(p.sku)}">${S.bag.some((b) => b.sku === p.sku) ? 'View bag' : 'Add to bag'}</button></div>`
            : v.sold ? `<a class="strip" href="#/shop"><span><b>This pair is sold</b><small>See the shoes in stock now</small></span>${icon('arrow')}</a>` : ''}</div>
        <span class="run"><i></i></span></article>`;
    }).join('')}<article class="clip end"><div><h2>You have seen all videos</h2><p class="muted">New ones come with every new stock.</p>${channelCard()}<a class="btn solid wide" href="#/shop">See all shoes ${icon('arrow')}</a></div></article></div>` };
  },

  bag() {
    const items = S.bag.map((b) => ({ ...b, live: find(b.sku), check: S.check[b.sku] }));
    if (!S.products && S.bag.length) return { bar: 'Your bag', html: S.failed ? failed() : skeleton(2) };
    if (!items.length) return { bar: 'Your bag', html: `<div class="empty"><h2>Your bag is empty</h2><p>Add a pair you like and it will wait for you here.</p><a class="btn solid" href="#/shop">See all shoes</a></div>${rail('Your saved pairs', wished())}` };
    const ok = items.filter((i) => i.live && !i.check?.gone).map((i) => ({ ...i.live, size: i.size, qty: i.qty || 1 }));
    const t = bagTotals(ok, S.terms);
    const f = S.form;
    const field = (k, label, attrs) => `<label class="field"><span>${label}</span><input name="${k}" value="${esc(f[k] || '')}" required ${attrs}><em id="e-${k}" role="alert"></em></label>`;
    const many = (i) => (i.live.several || (i.qty || 1) > 1 ? `<span class="qty" role="group" aria-label="How many of this pair"><button type="button" class="icon" data-act="qty" data-sku="${esc(i.sku)}" data-by="-1" aria-label="One less" ${(i.qty || 1) < 2 ? 'disabled' : ''}>${icon('minus')}</button><b>${i.qty || 1}</b><button type="button" class="icon" data-act="qty" data-sku="${esc(i.sku)}" data-by="1" aria-label="One more" ${(i.qty || 1) >= (i.check?.max || 5) ? 'disabled' : ''}>${icon('plus')}</button></span>` : '');
    return { bar: 'Your bag', html: `<form class="bag" data-form="order" novalidate><div>
    ${items.map((i) => { const there = i.live && !i.check?.gone; return `<article class="item ${there ? '' : 'gone'}">${i.live ? photo(i.live.images[0], 240, '') : '<span class="noimg"></span>'}<div><b>${esc(i.live?.name || i.name)}</b>
      <small>${there ? `${esc(gradeText(i.live))} · Pre-Loved` : 'Sold. Please remove this pair.'}</small>${i.size ? `<small>${esc(sizeText(i.size))}</small>` : ''}${there ? `<strong>${price(i.live)}</strong>${many(i)}` : ''}${there && i.check?.note ? `<small class="warn" role="alert">${esc(i.check.note)}</small>` : ''}</div>
      <button type="button" class="icon" data-act="remove" data-sku="${esc(i.sku)}" aria-label="Remove ${esc(i.live?.name || i.name)}">${icon('close')}</button></article>`; }).join('')}
    ${ok.length ? `<h2 class="eyebrow">Delivery details</h2>
    ${field('name', 'Full name', 'autocomplete="name" placeholder="Your full name"')}
    ${field('phone', 'WhatsApp number', 'type="tel" inputmode="tel" autocomplete="tel" placeholder="03XX XXXXXXX"')}
    ${field('address', 'Full address', 'autocomplete="street-address" placeholder="House, street, area"')}
    <div class="pair">${field('city', 'City', 'autocomplete="address-level2" placeholder="e.g. Quetta"')}
    <label class="field"><span>Province</span><select name="province" required><option value="">Select</option>${PROVINCES.map((p) => `<option ${f.province === p ? 'selected' : ''}>${p}</option>`).join('')}</select><em id="e-province" role="alert"></em></label></div></div>
    <div class="sum"><h2 class="eyebrow">Payment</h2><div class="paycard">${icon('cash')}<div><b>Cash on Delivery</b><p>${payText()}</p></div></div>
    <dl class="facts total"><div><dt>Delivery charge, paid in advance</dt><dd>${pkr(t.delivery)}</dd></div>
      <div class="big"><dt>Pay on delivery</dt><dd>${t.unpriced ? 'Confirmed on WhatsApp' : pkr(t.shoes)}</dd></div></dl>
    <button class="btn solid wide" ${S.terms.whatsapp && !S.busy ? '' : 'disabled'}>${icon('chat')}${S.busy ? 'Checking your pairs...' : 'Place order on WhatsApp'}</button>
    <p class="muted small">WhatsApp opens with your order written. Press send to finish. Nothing is reserved until our team confirms.</p></div>` : '</div>'}</form>` };
  },

  /** After WhatsApp opened. We cannot see whether the message was sent, so this page never says "ordered". */
  sent() {
    const o = S.sent;
    if (!o) return { bar: 'Your order', html: '<div class="empty"><h2>No order yet</h2><p>Your bag is waiting for you.</p><a class="btn solid" href="#/bag">Open the bag</a></div>' };
    const again = waLink(S.terms?.whatsapp, o.text);
    return { bar: 'Your order', html: `<div class="narrow"><span class="state">Not confirmed yet</span><h1 class="title">Press send in WhatsApp</h1>
      <p class="muted">Your order is written in the chat. It reaches us only when you press send there.</p>
      <ul class="lines">${o.items.map((i) => `<li><b>${esc(i.name)}</b><span>${[i.size && sizeText(i.size), i.qty > 1 && `${i.qty} pairs`, i.price == null ? 'Price on WhatsApp' : pkr(i.price * i.qty)].filter(Boolean).map(esc).join(', ')}</span></li>`).join('')}</ul>
      <ol class="steps"><li><div><b>You send the message</b><small>Until then we know nothing about your order.</small></div></li><li><div><b>We check the pair and answer</b><small>In the same chat.</small></div></li>
        <li><div><b>You pay the delivery charge</b><small>The account details come in the chat.</small></div></li><li><div><b>We confirm your order</b><small>From then on the pair is yours.</small></div></li></ol>
      ${again ? `<a class="btn solid wide" href="${esc(again)}" target="_blank" rel="noopener">${icon('chat')}Open WhatsApp again</a>` : ''}
      <button class="btn line wide" data-act="sentdone">I have sent it, empty my bag</button><a class="btn line wide" href="#/bag">Change something</a>
      ${S.features.login ? '<p class="muted small mid"><a href="#/me">Follow your orders with your WhatsApp number</a></p>' : ''}</div>` };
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
    const n = S.news;
    const gone = S.wish.filter((k) => !find(k));
    const app = window.ReviveApp?.watch;
    return { tab: 'wishlist', html: `<h1 class="title">Saved</h1>${stock(() => `
      ${n.cheaper.length ? `<div class="newsbox">${n.cheaper.map((x) => `<a href="#/p/${encodeURIComponent(x.sku)}">${icon('bell')}<span><b>${esc(x.name)}</b> is cheaper now: ${esc(pkr(x.price))} instead of ${esc(pkr(x.was))}</span></a>`).join('')}</div>` : ''}
      ${wished().length ? grid(wished()) : '<div class="empty"><h2>Nothing saved yet</h2><p>Tap the heart on a pair to keep it here.</p><a class="btn solid" href="#/shop">See all shoes</a></div>'}
      ${gone.length ? `<p class="note">${icon('help')}<span>${gone.length === 1 ? 'One saved pair is' : `${gone.length} saved pairs are`} sold: ${esc(gone.map((k) => S.saved[k]?.name || k).join(', '))}. <button class="asLink" data-act="dropsold">Remove</button></span></p>` : ''}
      <section><h2>Saved searches</h2>${S.searches.length ? `<ul class="lines tall">${S.searches.map((x) => { const fresh = n.searches.find((y) => y.id === x.id)?.skus.length || 0; return `<li><a href="${esc(link(x.params))}"><b>${esc(searchName(x.params))}</b><span>${fresh ? `${fresh} new` : `${filterProducts(S.products, x.params).length} in stock`}</span></a><button class="icon" data-act="dropsearch" data-id="${esc(x.id)}" aria-label="Delete this search">${icon('close')}</button></li>`; }).join('')}</ul>` : '<p class="muted">Set filters in the shop and tap "Save this search". New pairs that fit are shown here.</p>'}</section>
      ${app && S.features.alerts !== false ? `<section><div class="switchrow"><div><b>Messages on this phone</b><small>${alertsOn() || !store.get('alerts', false) ? 'At most one a day, and only about your saved pairs and searches.' : 'Your phone blocks messages from this app. Allow them in the settings of the phone.'}</small></div><button class="btn line" data-act="alerts" aria-pressed="${alertsOn()}">${alertsOn() ? 'On' : 'Turn on'}</button></div></section>` : ''}
      ${rail('Seen last', recentPairs())}`, 2)}` };
  },

  discover() {
    return { tab: 'discover', html: `<h1 class="title">Discover</h1><p class="muted">Ways to find your next pair</p>
      <div class="tools2">${TOOLS().map(([to, i, t, d]) => `<a href="#/${to}">${icon(i)}<span><b>${t}</b><small>${d}</small></span></a>`).join('')}</div>
      <h2 class="eyebrow">You and us</h2><div class="tools2">${[
        S.features.login && ['me', 'parcel', S.features.club ? 'My orders and REVIVE Club' : 'My orders', 'Log in with your WhatsApp number'],
        ['wishlist', 'heart', 'Saved', `${S.wish.length} ${S.wish.length === 1 ? 'pair' : 'pairs'}, ${S.searches.length} ${S.searches.length === 1 ? 'search' : 'searches'}`],
        S.features.reviews && ['reviews', 'star', 'Customer reviews', S.reviews?.count ? `${S.reviews.average} of 5 from ${S.reviews.count}` : 'From people who received a pair'],
        ['help', 'help', 'Help', 'How to order, delivery and payment']].filter(Boolean).map(([to, i, t, d]) => `<a href="#/${to}">${icon(i)}<span><b>${t}</b><small>${d}</small></span></a>`).join('')}</div>${channelCard()}` };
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

// ---------------------------------------------------------------- pages that are loaded when they are opened
const LATER = { ask: 'find', match: 'find', size: 'find', outfit: 'find', compare: 'find', photo: 'photo', battle: 'battle', me: 'me', join: 'me', reviews: 'me' };
const TITLES = { ask: 'Ask for a shoe', match: 'Find my match', size: 'Size help', outfit: 'Style an outfit', compare: 'Compare', photo: 'Search with a photo', battle: 'Sneaker battle', me: 'My orders', join: 'REVIVE Club', reviews: 'Customer reviews' };
const loaded = {};
const forms = {};
let sheet = null; // the styles of these pages
for (const [name, file] of Object.entries(LATER)) {
  pages[name] = (arg, params) => {
    if (loaded[file]?.pages) return { bar: TITLES[name], ...loaded[file].pages[name](arg, params) };
    if (loaded[file] === 'failed') return { bar: TITLES[name], html: failed('This page') };
    sheet ??= new Promise((done) => { const l = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/shop/pages.css', onload: done, onerror: done }); document.head.append(l); });
    loaded[file] ??= Promise.all([import(`./pages/${file}.js`), sheet]).then(([m]) => { loaded[file] = m; Object.assign(acts, m.acts); Object.assign(forms, m.forms); }, () => { loaded[file] = 'failed'; }).then(() => { if (LATER[route().name] === file) render(); });
    return { bar: TITLES[name], html: skeleton(2) };
  };
}

// ---------------------------------------------------------------- render
function route() {
  const [path, qs] = (location.hash.slice(2) || '').split('?');
  const [name, arg] = path.split('/');
  return { name: Object.hasOwn(pages, name) ? name : 'home', arg: arg ? decodeURIComponent(arg) : '', params: Object.fromEntries(new URLSearchParams(qs)) };
}
// With videos in the shop they get a tab of their own; Help is then found in Discover.
const TABS = () => [['home', 'Home', ''], ['shop', 'Shop', 'shop'], ...(S.clips ? [['videos', 'Videos', 'videos']] : []), ['discover', 'Discover', 'discover'], ['wholesale', 'Wholesale', 'wholesale'],
  ...(S.clips ? [] : [['help', 'Help', 'help']])];
const TAB_ICON = { home: 'home', shop: 'shop', videos: 'play', discover: 'grid', wholesale: 'box', help: 'help' };
const pairUrl = (sku) => `${location.origin}/shop/#/p/${encodeURIComponent(sku)}`;
const videoUrl = (id) => `${location.origin}/shop/#/videos/${encodeURIComponent(id)}`;

function render() {
  const { name, arg, params } = route();
  const v = pages[name](arg, params);
  const inBag = S.bag.reduce((n, b) => n + (b.qty || 1), 0);
  const fresh = S.news.cheaper.length + S.news.searches.length;
  const bagLink = `<a class="icon" href="#/bag" aria-label="Bag, ${inBag} ${inBag === 1 ? 'pair' : 'pairs'}">${icon('bag')}<span class="badge">${inBag}</span></a>`;
  const savedLink = `<a class="icon" href="#/wishlist" aria-label="Saved pairs${fresh ? ', something new' : ''}">${icon('heart')}${fresh ? '<span class="news"></span>' : ''}</a>`;
  $('#top').innerHTML = `<div class="in">
    ${v.bar ? `<button class="icon back" data-act="back" aria-label="Back">${icon('back')}</button><p class="bar">${v.bar}</p>` : ''}
    <a class="brand ${v.bar ? 'wideonly' : ''}" href="#/" aria-label="REVIVE PK home"><span class="mark"><img src="/shop/img/mark.webp" alt=""></span><span><b>REVIVE PK</b><small>Give Quality a Second Life</small></span></a>
    <nav class="links" aria-label="Shop">${[['Men', link({ gender: 'men' })], ['Women', link({ gender: 'women' })], ['New arrivals', link({ gender: 'new' })], ...(S.clips ? [['Videos', '#/videos']] : []), ['Discover', '#/discover'], ['Wholesale', '#/wholesale'], ['Help', '#/help']].map(([t, h]) => `<a href="${h}">${t}</a>`).join('')}</nav>
    <div class="right">${v.bar ? '' : `<a class="icon" href="#/shop" data-act="gosearch" aria-label="Search">${icon('search')}</a>${savedLink}`}${v.heart ? heart(v.heart) : ''}${bagLink}</div></div>`;
  // A redraw does not start the hero video again.
  const playing = $('.hero video');
  $('#main').innerHTML = (PREVIEW ? '<p class="preview" role="status">Preview. Customers do not see this until you press Save.</p>' : '') + v.html;
  const clip = $('.hero video');
  if (clip && playing?.getAttribute('src') === clip.getAttribute('src')) clip.replaceWith(playing);
  const shown = $('.hero video');
  if (shown && !calm) { shown.muted = true; shown.play().catch(() => {}); } // some browsers wait for a tap: the first picture stays
  hero3d();
  // Values that only the page's own data knows; the security policy allows no style attributes.
  document.querySelectorAll('[data-colour]').forEach((el) => { el.style.background = el.dataset.colour; });
  document.querySelectorAll('[data-part]').forEach((el) => { el.style.setProperty('--part', el.dataset.part); });
  document.body.className = [`page-${name}`, v.bar ? 'sub' : '', v.foot ? 'foot' : ''].join(' ');
  $('#tabs').innerHTML = TABS().map(([k, t, h]) => `<a href="#/${h}" class="${v.tab === k ? 'on' : ''}" ${v.tab === k ? 'aria-current="page"' : ''}>${icon(TAB_ICON[k])}<span>${t}</span></a>`).join('');
  const chat = waLink(S.terms?.whatsapp, HELLO);
  $('#float').innerHTML = !v.bar && !(name === 'shop' && S.filterOpen) && name !== 'help' && name !== 'videos' && name !== 'discover' && chat ? `<a href="${esc(chat)}" target="_blank" rel="noopener" aria-label="Chat on WhatsApp">${icon('chat')}</a>` : '';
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
  if (v.feed) startFeed($('.feed'), { first: v.feed === true ? '' : v.feed, calm, watched: (id) => { const sku = S.feed.find((x) => x.id === id)?.sku; if (sku && find(sku)) track('video', sku); } });
  v.ready?.();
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
    S.features = d.features || {};
    S.popular = d.popular || [];
    S.reviews = d.reviews || null;
    S.news = news(S.products, { wish: Object.fromEntries(S.wish.map((k) => [k, S.saved[k] || {}])), searches: S.searches });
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
const searchId = (params) => new URLSearchParams(Object.entries(params).filter(([k, v]) => v && k !== 'sort').sort()).toString();
async function share(what) {
  try {
    if (navigator.share) await navigator.share(what);
    else { await navigator.clipboard.writeText(what.url); toast('Link copied'); }
    return true;
  } catch (e) { if (e.name !== 'AbortError') toast('Sharing did not work'); return false; }
}
function putInBag(sku) {
  const p = find(sku);
  S.bag = [...S.bag.filter((b) => b.sku !== sku), { sku, size: S.size[sku] || null, name: p.name }];
  delete S.check[sku];
  keep('bag');
  track('bag', sku);
}
/** What the customer has seen of their saved pairs and searches is not news any more. */
function seenNews() {
  for (const k of S.wish) { const p = find(k); if (p) S.saved[k] = { name: p.name, price: p.price }; }
  keep('saved');
  watch();
}
/** Messages of the Android app: switched on here, and allowed by the phone. */
const alertsOn = () => store.get('alerts', false) && window.ReviveApp?.mayNotify?.() !== false;
addEventListener('appnotify', () => { if (window.ReviveApp?.mayNotify?.() === false) toast('Messages are blocked in the settings of your phone'); refresh(); });
/** Inside the Android app: what it should look for in the background. */
function watch() {
  if (!window.ReviveApp?.watch) return;
  const on = store.get('alerts', false) && S.features.alerts !== false;
  window.ReviveApp.watch(on ? JSON.stringify({ wish: Object.fromEntries(S.wish.filter((k) => S.saved[k]?.price).map((k) => [k, S.saved[k].price])), searches: S.searches.map((x) => ({ name: searchName(x.params), params: x.params, seen: x.seen })) }) : '');
}
Object.assign(ui, { refresh: () => refresh(), render: () => render(), toast: (t) => toast(t), go: (p) => go(p), openChat, share, putInBag, back: () => acts.back() });
const needSize = (p) => p.sizes.length > 1 && !S.size[p.sku];
const askSize = () => { toast('Select your size first'); $('#sz')?.scrollIntoView({ block: 'center' }); };
const go = (params) => { S.shown = PAGE; S.fresh = true; location.hash = link(params).slice(1); };

const acts = {
  back() { if (S.moved) history.back(); else location.hash = '#/shop'; },
  async retry() { S.failed = false; render(); await load(); render(); },
  more() { S.shown += PAGE; refresh(); },
  filter() { S.filterOpen = !S.filterOpen; refresh(); },
  filterdone() { S.filterOpen = false; refresh(); scrollTo({ top: 0, behavior: 'instant' }); },
  gosearch() { setTimeout(() => $('.search input')?.focus(), 60); },
  wish({ sku }) {
    const saved = !S.wish.includes(sku);
    S.wish = S.wish.includes(sku) ? S.wish.filter((s) => s !== sku) : [...S.wish, sku];
    const p = find(sku);
    if (saved && p) { S.saved[sku] = { name: p.name, price: p.price }; track('wish', sku); } else delete S.saved[sku];
    S.news.cheaper = S.news.cheaper.filter((x) => x.sku !== sku);
    keep('wish');
    keep('saved');
    watch();
    if ($('.clip')) { // a redraw would stop the video
      document.querySelectorAll('.side [data-act="wish"]').forEach((b) => { if (b.dataset.sku === sku) { b.classList.toggle('kept', saved); b.setAttribute('aria-pressed', saved); } });
      toast(saved ? 'Saved' : 'Removed');
      return;
    }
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
  async share({ id }) { if (await share({ title: 'REVIVE PK', url: videoUrl(id) })) { const sku = S.feed.find((v) => v.id === id)?.sku; if (sku) track('share', sku); } },
  async sharepair({ sku }) { const p = find(sku); if (await share({ title: p.name, text: `${p.name}, ${priceText(p)}`, url: pairUrl(sku) })) track('share', sku); },
  clipkind({ v }) { S.clipKind = v; S.clipAt = ''; S.resume = false; if (route().arg) { S.fresh = true; location.hash = '#/videos'; } else render(); },
  clipsize({ sku, size }, el) { S.size[sku] = size; el.parentElement.querySelectorAll('.chip').forEach((b) => { b.classList.toggle('on', b === el); b.setAttribute('aria-pressed', b === el); }); },
  clipadd({ sku }, el) {
    if (S.bag.some((b) => b.sku === sku)) { S.fresh = true; location.hash = '#/bag'; return; }
    const p = find(sku);
    if (p.sizes.length === 1) S.size[sku] = p.sizes[0];
    if (needSize(p)) { toast('Select your size first'); return; }
    putInBag(sku);
    el.textContent = 'View bag';
    const badge = $('#top .badge');
    badge.textContent = S.bag.reduce((n, b) => n + (b.qty || 1), 0);
    pop(badge);
    toast('Added to your bag');
  },
  async story({ sku }) {
    const p = find(sku);
    const clip = p.video ? { url: p.video } : S.feed.find((v) => v.sku === sku);
    const m = await import('./story.js').catch(() => toast('Check your internet and try again'));
    m?.openStory(p, clip);
    if (m) track('story', sku);
  },
  compare({ sku }) {
    const on = S.compare.includes(sku);
    if (!on && S.compare.length >= COMPARE) { toast(`You can compare ${COMPARE} pairs`); return; }
    S.compare = on ? S.compare.filter((x) => x !== sku) : [...S.compare, sku];
    keep('compare');
    if (!on) track('compare', sku);
    refresh();
    if (!on) toast(S.compare.length > 1 ? 'Open Discover, Compare pairs to see them' : 'Now choose a second pair');
  },
  savesearch() {
    const { params } = route();
    const id = searchId(params);
    if (S.searches.some((x) => x.id === id)) { location.hash = '#/wishlist'; return; }
    const { sort, ...clean } = params;
    S.searches = [{ id, params: clean, seen: filterProducts(S.products, clean).map((p) => p.sku) }, ...S.searches].slice(0, 12);
    keep('searches');
    track('alert');
    watch();
    refresh();
    toast('Saved. Find it under the heart');
  },
  dropsearch({ id }) { S.searches = S.searches.filter((x) => x.id !== id); S.news.searches = S.news.searches.filter((x) => x.id !== id); keep('searches'); watch(); refresh(); },
  dropsold() { S.wish = S.wish.filter(find); for (const k of Object.keys(S.saved)) if (!S.wish.includes(k)) delete S.saved[k]; keep('wish'); keep('saved'); refresh(); },
  alerts() {
    const on = !alertsOn();
    store.set('alerts', on);
    if (on) window.ReviveApp?.askToNotify?.();
    watch();
    refresh();
  },
  qty({ sku, by }) {
    S.bag = S.bag.map((b) => (b.sku === sku ? { ...b, qty: Math.min(Math.max(1, (b.qty || 1) + Number(by)), S.check[sku]?.max || 5) } : b));
    if (S.check[sku]) delete S.check[sku].note;
    keep('bag');
    refresh();
  },
  sentdone() { S.bag = S.bag.filter((b) => !S.sent?.items.some((i) => i.sku === b.sku)); S.sent = null; keep('bag'); keep('sent'); S.fresh = true; location.hash = '#/'; toast('Thank you. We answer in the chat.'); },
  slide({ i }) { const s = $('.slides'); s.scrollTo({ left: i * s.clientWidth }); },
  add({ sku }) {
    const p = find(sku);
    if (needSize(p)) return askSize();
    putInBag(sku);
    const from = spot(photoOf(sku));
    refresh();
    flyToBag(from);
    return toast('Added to your bag');
  },
  remove({ sku }) { S.bag = S.bag.filter((b) => b.sku !== sku); store.set('bag', S.bag); refresh(); },
  order({ sku }) { const p = find(sku); if (needSize(p)) return askSize(); track('order_sent', sku); return openChat(productMessage({ ...p, size: S.size[sku] })); },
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
  if (forms[form.dataset.form]) return forms[form.dataset.form](form, v);
  if (form.dataset.form === 'search') return search(v('q'));
  if (form.dataset.form === 'wholesale') {
    if (!check(form, [['name', 'Enter your name', (x) => x.length > 1], ['city', 'Enter your city', (x) => x.length > 1]])) return undefined;
    return openChat(wholesaleMessage({ pairs: S.pairs, name: v('name'), city: v('city') }));
  }
  if (S.bag.some((b) => !find(b.sku) || S.check[b.sku]?.gone)) return toast('Remove the sold pair first');
  if (!check(form, [['name', 'Enter your full name', (x) => x.length > 2], ['phone', 'Enter a number like 0312 3456789', phone],
    ['address', 'Enter house, street and area', (x) => x.length > 7], ['city', 'Enter your city', (x) => x.length > 1], ['province', 'Select your province', Boolean]])) return undefined;
  const to = { name: v('name'), phone: phone(v('phone')), address: v('address'), city: v('city'), province: v('province') };
  return placeOrder(to);
});
/** Words typed in the search field. "black running 42 under 8000" is not in any name: then it is read as a wish. */
async function search(q) {
  const params = { ...(route().name === 'shop' ? route().params : {}), q };
  const found = filterProducts(S.products || [], params).length;
  if (S.products && q) searched(q, found);
  if (found || !q || !S.products) return go(params);
  const m = await import('./smart.js').catch(() => null);
  const w = m?.understand(q, S.products);
  return go(w?.found ? m.paramsOf(w) : params);
}
/** The server looks once more at every pair, then WhatsApp opens. Without an answer the order goes out as it always did: the team checks it too. */
async function placeOrder(to) {
  const items = () => S.bag.map((b) => ({ ...find(b.sku), size: b.size, qty: b.qty || 1 }));
  S.busy = true;
  refresh();
  const r = await api('/order-check', { method: 'POST', timeout: 4000, body: { items: items().map(({ sku, size, price: shown, qty }) => ({ sku, size, price: shown, qty })) } }).catch(() => null);
  S.busy = false;
  if (r && !r.ok) {
    for (const i of r.items) {
      const p = find(i.sku);
      if (i.state === 'sold') S.check[i.sku] = { gone: true };
      if (i.state === 'size') S.check[i.sku] = { gone: true, note: 'This size is not there any more.' };
      if (i.state === 'less') S.check[i.sku] = { max: i.max, note: `Only ${i.max} of this pair left.` };
      if (i.state === 'price' && p) { S.check[i.sku] = { note: `The price changed from ${priceText(p)} to ${priceText(i)}.` }; p.price = i.price; p.was = null; }
    }
    S.bag = S.bag.map((b) => (S.check[b.sku]?.max ? { ...b, qty: Math.min(b.qty || 1, S.check[b.sku].max) } : b));
    keep('bag');
    refresh();
    scrollTo({ top: 0, behavior: calm ? 'instant' : 'smooth' });
    return toast('Something changed. Please look at your bag');
  }
  const list = items();
  const text = orderMessage(list, to, S.terms);
  S.sent = { at: Date.now(), text, items: list.map(({ sku, name, size, qty, price: p }) => ({ sku, name, size, qty, price: p })) };
  keep('sent');
  track('order');
  for (const i of list) track('order_sent', i.sku);
  S.fresh = true;
  location.hash = '#/sent';
  return openChat(text);
}
// A photo link that no longer works shows the logo instead of a broken picture.
document.addEventListener('error', (e) => {
  if (e.target.tagName === 'IMG' && !e.target.src.includes('/shop/img/')) { e.target.src = '/shop/img/logo.webp'; e.target.classList.add('missing'); }
}, true);

// ---------------------------------------------------------------- start
/** Once per page that was opened, after it is drawn. */
function opened() {
  const { name, arg, params } = route();
  if (!S.products) return;
  if (name === 'p' && find(arg)) {
    const p = find(arg);
    track('product', arg);
    S.recent = [{ sku: p.sku, name: p.name, brand: p.brand, type: p.type, color: p.color, gender: p.gender, price: p.price, sizes: p.sizes }, ...S.recent.filter((r) => r.sku !== arg)].slice(0, RECENT);
    keep('recent');
  }
  if (name === 'bag' && S.bag.length) track('checkout');
  if (name === 'wishlist') seenNews();
  if (name === 'shop') {
    // A saved search that is open has been seen.
    const mine = S.searches.find((x) => x.id === searchId(params));
    if (mine) { mine.seen = filterProducts(S.products, mine.params).map((p) => p.sku); S.news.searches = S.news.searches.filter((x) => x.id !== mine.id); keep('searches'); watch(); }
  }
}
const scrolls = new Map();
let here = location.hash;
history.scrollRestoration = 'manual';
addEventListener('scroll', () => scrolls.set(here, scrollY), { passive: true });
addEventListener('hashchange', () => {
  const y = S.fresh ? 0 : scrolls.get(location.hash) || 0;
  // Changing a filter stays where the filters are.
  const same = here.split('?')[0] === '#/shop' && location.hash.split('?')[0] === '#/shop';
  const was0 = scrollY;
  const [was, now] = [here, location.hash].map((h) => (h.startsWith('#/p/') ? decodeURIComponent(h.slice(4).split('?')[0]) : ''));
  closeViewer();
  if ($('.clip')) S.clipAt = clipNow();
  S.resume = !S.fresh; // coming back to the videos continues where the customer left
  S.fresh = false;
  S.moved = true;
  here = location.hash;
  $('#toast').className = '';
  if (same) { render(); opened(); return scrollTo({ top: S.filterOpen ? was0 : Math.min(was0, 320), behavior: 'instant' }); }
  // To or from the page of a pair: its photo travels along.
  return turn(() => {
    render();
    $('#main').classList.add('enter');
    $('#main').focus({ preventScroll: true });
    scrollTo({ top: y, behavior: 'instant' });
    opened();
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
  if (!/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName) && !['videos', 'photo', 'battle'].includes(route().name) && !$('dialog[open]')) refresh();
}
// Sold pairs disappear when the customer comes back to the app.
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - loadedAt >= 60000) renew(); });
render();
load().then(() => {
  render();
  $('#main').classList.add('enter');
  track('visit');
  if (/RevivePKApp/.test(navigator.userAgent)) track('app');
  opened();
  watch();
  window.reviveBoot?.ready();
  // After a quiet hour the CDN answers at once with the last list it has and makes a new one: that one is ready a moment later.
  if (Date.now() - S.at > 150000) setTimeout(renew, 9000, { cache: 'no-cache' });
});
