// Customers who log in with WhatsApp: their own orders, the REVIVE Club, reviews. Everything here comes from the server.
import { $, S, ago, api, failed, icon, photo, skeleton, stars, store, ui, oldApp } from '../core.js';
import { esc, pkr, sizeText, waLink } from '../lib.js';

/** Only a note that somebody is logged in here. The login itself is a cookie that scripts cannot read. */
const on = () => store.get('in', false);
let me = null;
let orders = null;
let broken = '';
let login = null; // { request, text, minutes }
let busy = false;
let writing = null; // the item that is being reviewed
let rating = 0;
let snap = null; // the photo of a review, made smaller
let reviews = null;
const here = (...names) => names.some((n) => location.hash.startsWith(`#/${n}`));
const again = (...names) => { if (here(...names)) ui.refresh(); };

async function load() {
  broken = '';
  try {
    [me, { orders }] = await Promise.all([api('/me'), api('/orders')]);
  } catch (e) {
    if (e.status === 401) { store.drop('in'); me = null; orders = null; } else broken = e.message;
  }
  again('me', 'join');
}
/** Reviews this customer has reported: not shown on this phone any more. */
const hidden = () => store.get('reported', []);
async function loadReviews() {
  try { reviews = await api('/reviews'); } catch { reviews = 'failed'; }
  again('reviews');
}

// ---------------------------------------------------------------- log in
const friend = () => store.get('friend', null);
const loginBox = (title, text) => `<div class="narrow"><h1 class="title">${title}</h1><p class="muted">${text}</p>
  ${!login ? `<button class="btn solid wide" data-act="login" ${busy ? 'disabled' : ''}>${icon('chat')}${busy ? 'One moment...' : 'Log in with WhatsApp'}</button><p class="muted small">No password. Our chat sends you a code, and you type it here.</p>`
    : `<ol class="steps"><li><div><b>Send the message that is written for you</b><small>From the WhatsApp number you order with.</small><a class="btn solid" href="${esc(waLink(S.terms?.whatsapp, login.text))}" target="_blank" rel="noopener">${icon('chat')}Open WhatsApp</a></div></li>
      <li><div><b>Type the code you get back</b><form class="code" data-form="code"><input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" placeholder="6 digits" aria-label="Login code" required><button class="btn solid" ${busy ? 'disabled' : ''}>Log in</button></form>
        <small>The code works for ${login.minutes} minutes. Our team never asks you for it.</small></div></li></ol><button class="btn line wide" data-act="loginagain">Start again</button>`}</div>`;

// ---------------------------------------------------------------- orders
const TRACK = ['confirmed', 'preparing_dispatch', 'dispatched', 'delivered'];
const order = (o) => {
  const at = o.state === 'in_transit' ? 2 : TRACK.indexOf(o.state);
  return `<article class="order"><div class="head tight"><b>${esc(o.number)}</b><span class="state ${o.confirmed ? 'sure' : ''}">${esc(o.step)}</span></div>
    ${o.confirmed ? `<ol class="way" aria-label="Where your order is">${['Confirmed', 'Packed', 'On the way', 'Delivered'].map((t, i) => `<li class="${i <= at ? 'done' : ''}">${t}</li>`).join('')}</ol>` : ['cancelled', 'returned'].includes(o.state) ? '' : '<p class="muted small">This order is not confirmed yet. Our team confirms it in the chat.</p>'}
    <ul class="lines">${o.items.map((i) => `<li><b>${esc(i.name)}</b><span>${[i.size && sizeText(i.size), i.quantity > 1 && `${i.quantity} pairs`, pkr(i.total)].filter(Boolean).map(esc).join(', ')}</span>
      ${o.state === 'delivered' && S.features.reviews && i.sku ? (o.reviewed.includes(i.sku) ? '<small>Reviewed, thank you</small>' : `<button class="pill" data-act="write" data-sku="${esc(i.sku)}" data-name="${esc(i.name)}">${icon('star')}Write a review</button>`) : ''}</li>`).join('')}</ul>
    <dl class="facts">${o.advance != null ? `<div><dt>Delivery charge${o.advance_paid ? ', paid' : ', in advance'}</dt><dd>${pkr(o.advance)}</dd></div>` : ''}${o.on_delivery != null ? `<div><dt>Pay on delivery</dt><dd>${pkr(o.on_delivery)}</dd></div>` : ''}
      ${o.tracking ? `<div><dt>${esc(o.courier || 'Courier')}</dt><dd>${esc(o.tracking)}</dd></div>` : ''}<div><dt>Ordered</dt><dd>${ago(o.created_at)}</dd></div></dl>
    <button class="btn line wide" data-act="askorder" data-number="${esc(o.number)}">${icon('chat')}Ask about this order</button></article>`;
};
const reviewForm = () => `<form class="narrow" data-form="review" novalidate><h1 class="title">How is your pair?</h1><p class="muted">${esc(writing.name)}</p>
  <h2 class="label">Your rating</h2><div class="rate" role="radiogroup" aria-label="Your rating">${[1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" aria-checked="${n === rating}" aria-label="${n} of 5 stars" data-act="rate" data-v="${n}">${icon('star', n <= rating ? 'full' : '')}</button>`).join('')}</div>
  <label class="field"><span>Your review</span><textarea name="body" rows="4" maxlength="800" placeholder="How do they look, feel and fit?">${esc(writing.body || '')}</textarea></label>
  <label class="field"><span>Name to show</span><input name="display_name" maxlength="40" value="${esc(writing.as ?? me?.name?.split(' ')[0] ?? '')}"></label>
  ${oldApp() ? '' : `<label class="btn line wide file">${icon('camera')}${snap ? 'Photo added. Tap to change it' : 'Add a photo of you wearing them'}<input type="file" accept="image/*" data-snap></label>`}
  ${snap ? '<label class="tick"><input type="checkbox" name="photo_ok"><span>I allow REVIVE PK to show this photo with my review in the shop.</span></label>' : ''}
  <p class="muted small">Our team reads every review before it is shown. Good and bad ones are shown alike. By sending yours you accept the <a class="asLink" href="/privacy#review-rules" target="_blank" rel="noopener">rules for reviews</a>.</p>
  <div class="pair foot2"><button type="button" class="btn line" data-act="nowrite">Cancel</button><button class="btn solid" ${busy ? 'disabled' : ''}>${busy ? 'Sending...' : 'Send review'}</button></div></form>`;

// ---------------------------------------------------------------- club
const KIND = { purchase: 'Delivered order', referral: 'Invited friend', reversal: 'Taken back', expired: 'Ended', reward: 'Used', refund: 'Given back', team: 'From our team' };
const club = (c) => `<section class="club"><div class="level">${icon('crown')}<div><small>Your level</small><b>${esc(c.level)}</b></div><strong>${c.points.toLocaleString('en-US')}<small>${c.points === 1 ? 'point' : 'points'}</small></strong></div>
  ${c.next ? `<span class="meter" data-part="${Math.min(1, c.earned / (c.earned + c.next.missing)).toFixed(3)}"><i></i></span><p class="muted small">${c.next.missing.toLocaleString('en-US')} more points to ${esc(c.next.name)}</p>` : '<p class="muted small">This is the highest level.</p>'}
  ${c.ending ? `<p class="muted small">${c.ending.points} points end on ${ago(c.ending.at)}.</p>` : ''}
  ${c.codes.filter((x) => x.status === 'open' && !x.ended).map((x) => `<div class="voucher"><div><b>${esc(x.title)}</b><small>Send this code with your next order. Until ${ago(x.expires_at)}</small></div><button class="pill" data-act="copy" data-v="${esc(x.code)}" aria-label="Copy code ${esc(x.code)}">${esc(x.code)}</button></div>`).join('')}
  <h2>Rewards</h2>${c.rewards.length ? `<ul class="lines tall">${c.rewards.map((r) => `<li><div><b>${esc(r.title)}</b><span>${r.points} points${r.detail ? `. ${esc(r.detail)}` : ''}</span></div><button class="btn ${c.points >= r.points ? 'solid' : 'line'}" data-act="redeem" data-id="${r.id}" data-title="${esc(r.title)}" data-points="${r.points}" ${c.points >= r.points && !busy ? '' : 'disabled'}>${c.points >= r.points ? 'Get it' : `${r.points - c.points} missing`}</button></li>`).join('')}</ul>` : '<p class="muted">New rewards are coming. Your points wait for you.</p>'}
  ${S.features.club?.referral ? `<h2>Invite a friend</h2><p class="muted">You get ${S.features.club.referral} points when a new customer you invited has received a first pair. ${c.friends ? `${c.friends} joined so far.` : ''}</p><button class="btn line wide" data-act="invite" data-code="${esc(c.referral_code)}">${icon('share')}Share my invitation</button>` : ''}
  <details><summary>How points work</summary><p>${rules()}</p></details>
  ${c.history.length ? `<details><summary>History</summary><ul class="lines">${c.history.map((h) => `<li><b>${esc(h.note || KIND[h.kind] || h.kind)}</b><span>${h.points > 0 ? '+' : ''}${h.points}, ${ago(h.at)}</span></li>`).join('')}</ul></details>` : ''}</section>`;
const rules = () => { const f = S.features.club; return f ? `${f.per_1000} points for every PKR 1,000 of shoes, when the order was delivered. Points stay for ${f.months} months. If a pair comes back, its points are taken back. Levels: ${f.levels.map((l) => `${l.name} from ${l.from}`).join(', ')}.` : ''; };

export const pages = {
  me() {
    const title = S.features.club ? 'My orders and Club' : 'My orders';
    if (!S.products) return { bar: title, html: skeleton(2) };
    if (!S.features.login) return { bar: title, html: '<div class="empty"><h2>Not available at the moment</h2><p>Ask about your order in our WhatsApp chat.</p></div>' };
    if (!on()) return { bar: title, html: `${loginBox('See your orders', S.features.club ? 'Follow your orders, collect points and write reviews.' : 'Follow your orders and write reviews for pairs you received.')}
      ${S.features.club ? `<section class="narrow"><h2>REVIVE Club</h2><p class="muted">${rules()}</p></section>` : ''}` };
    if (writing) return { bar: 'Write a review', html: reviewForm(), ready() { $('[data-snap]')?.addEventListener('change', (e) => shrink(e.target.files[0])); } };
    if (broken) return { bar: title, html: failed('Your orders').replace('data-act="retry"', 'data-act="reload"') };
    if (!me) { if (!load.on) { load.on = true; load().finally(() => { load.on = false; }); } return { bar: title, html: skeleton(2) }; }
    return { bar: title, html: `<div class="narrow"><h1 class="title">${me.name ? `Hello ${esc(me.name.split(' ')[0])}` : 'Hello'}</h1><p class="muted">${esc(me.phone)}</p>
      ${me.club ? club(me.club) : ''}<h2>Orders</h2>${orders.length ? orders.map(order).join('') : '<div class="empty"><h2>No orders yet</h2><p>Orders with this WhatsApp number are shown here, whichever of our chats you used.</p><a class="btn solid" href="#/shop">See all shoes</a></div>'}
      <div class="pair foot2"><button class="btn line" data-act="reload">Update</button><button class="btn line" data-act="logout">Log out</button></div>
      <details><summary>Delete my shop account</summary><p>This deletes your login, points, codes and reviews. Your orders and the WhatsApp chat stay with us; the <a href="/privacy">privacy policy</a> says how to have those deleted too.</p><button class="btn line wide" data-act="forget">${forget ? 'Yes, delete it now' : 'Delete my shop account'}</button></details></div>` };
  },
  join(code) {
    if (/^[A-Z2-9]{7}$/i.test(code) && !on()) store.set('friend', code.toUpperCase());
    if (!S.products) return { html: skeleton(2) };
    if (!S.features.club) return { html: '<div class="empty"><h2>The club is not open at the moment</h2><p>Have a look at the shoes.</p><a class="btn solid" href="#/shop">See all shoes</a></div>' };
    if (on()) return { html: '<div class="empty"><h2>You are in the club already</h2><a class="btn solid" href="#/me">See my points</a></div>' };
    return { html: `${loginBox('A friend invited you', 'Join the REVIVE Club with your WhatsApp number. You collect points with every pair that is delivered to you.')}<section class="narrow"><p class="muted">${rules()}</p></section>` };
  },
  reviews() {
    if (S.products && !S.features.reviews) return { html: '<div class="empty"><h2>Not available at the moment</h2></div>' };
    if (reviews === 'failed') return { html: failed('The reviews').replace('data-act="retry"', 'data-act="reviewsagain"') };
    if (!reviews) { if (!loadReviews.on) { loadReviews.on = true; loadReviews().finally(() => { loadReviews.on = false; }); } return { html: skeleton(2) }; }
    const { summary: n, reviews: all } = reviews;
    const list = all.filter((r) => !hidden().includes(Number(r.id)));
    return { html: `<div class="narrow"><h1 class="title">Customer reviews</h1>${n.count ? `<p class="average"><strong>${n.average}</strong>${stars(n.average)}<small>from ${n.count} ${n.count === 1 ? 'buyer' : 'buyers'}</small></p>` : ''}
      <p class="muted small">Only customers who received a pair from us can write here. Our team reads every review first and shows good and bad ones alike.</p>
      ${list.length ? list.map((r) => `<article class="review">${stars(r.rating)}<b>${esc(r.display_name)}</b>${r.verified ? `<small class="yes">${icon('check')}Bought here</small>` : ''}<p dir="auto">${esc(r.body)}</p>${r.photo_url ? photo(r.photo_url, 600, `Photo from ${r.display_name}`, 'loading="lazy"') : ''}
        <small>${esc(r.product_name)}${r.size ? `, ${esc(sizeText(r.size))}` : ''}. ${ago(r.created_at)}</small>${r.reply ? `<p class="reply"><b>REVIVE PK</b> ${esc(r.reply)}</p>` : ''}<button class="asLink" data-act="report" data-id="${r.id}">Report</button></article>`).join('')
        : `<div class="empty"><h2>No reviews yet</h2><p>${S.features.login ? 'Did you receive a pair from us? Be the first to write.' : 'They will be shown here.'}</p>${S.features.login ? '<a class="btn solid" href="#/me">Write a review</a>' : ''}</div>`}</div>` };
  },
};

let forget = false;
/** A phone photo has 4 to 12 MB. The shop needs far less, and the place where it was taken is not sent along. */
async function shrink(file) {
  const bitmap = file && await createImageBitmap(file).catch(() => null);
  if (!bitmap) { ui.toast('This photo cannot be opened. Try another one'); return; }
  const k = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(bitmap.width * k), height: Math.round(bitmap.height * k) });
  c.getContext('2d').drawImage(bitmap, 0, 0, c.width, c.height);
  snap = await new Promise((done) => { c.toBlob(done, 'image/jpeg', 0.85); });
  hold();
  ui.refresh();
}
/** What is typed in the form survives a redraw. */
const hold = () => { const f = $('[data-form="review"]'); if (f) { writing.body = f.elements.body.value; writing.as = f.elements.display_name.value; } };
const working = async (job) => { busy = true; ui.refresh(); try { return await job(); } catch (e) { ui.toast(e.message); return null; } finally { busy = false; ui.refresh(); } };

export const acts = {
  async login() { const r = await working(() => api('/login/start', { method: 'POST' })); if (r) { login = r; ui.refresh(); } },
  loginagain() { login = null; ui.refresh(); },
  async logout() { await api('/logout', { method: 'POST' }).catch(() => {}); store.drop('in'); me = null; orders = null; login = null; ui.render(); ui.toast('You are logged out'); },
  async forget() {
    if (!forget) { forget = true; $('[data-act="forget"]').textContent = 'Yes, delete it now'; return; }
    forget = false;
    try { await api('/me', { method: 'DELETE' }); } catch (e) { ui.toast(e.message); return; }
    for (const k of ['in', 'friend']) store.drop(k);
    me = null; orders = null; login = null;
    ui.render();
    ui.toast('Your shop account is deleted');
  },
  reload() { me = null; orders = null; broken = ''; ui.render(); },
  reviewsagain() { reviews = null; ui.render(); },
  askorder({ number }) { ui.openChat(`Assalam o Alaikum! Mere order ${number} ke baare mein poochna hai.`); },
  write({ sku, name }) { writing = { sku, name }; rating = 0; snap = null; ui.render(); scrollTo({ top: 0, behavior: 'instant' }); },
  nowrite() { writing = null; ui.render(); },
  rate({ v }) { hold(); rating = Number(v); ui.refresh(); },
  async redeem({ id, title, points }, el) {
    if (!el.dataset.sure) { el.dataset.sure = '1'; el.textContent = `Use ${points}?`; return; }
    const r = await working(() => api('/redeem', { method: 'POST', body: { reward: Number(id) } }));
    if (r) { ui.toast(`${title}: your code is ${r.code}`); await load(); }
  },
  async copy({ v }) { try { await navigator.clipboard.writeText(v); ui.toast('Code copied'); } catch { ui.toast(v); } },
  invite({ code }) { ui.share({ title: 'REVIVE PK', text: 'A-grade pre-loved shoes. Join with my invitation:', url: `${location.origin}/shop/#/join/${code}` }); },
  async report({ id }, el) { try { await api(`/reviews/${id}/report`, { method: 'POST' }); store.set('reported', [Number(id), ...hidden()].slice(0, 200)); ui.render(); ui.toast('Hidden on this phone. Our team will look at it'); } catch (e) { ui.toast(e.message); } },
};
export const forms = {
  async code(_, v) {
    const code = v('code').replace(/\D/g, '');
    if (code.length !== 6) { ui.toast('The code has 6 digits'); return; }
    const r = await working(() => api('/login/finish', { method: 'POST', body: { request: login.request, code, referral: friend() } }));
    if (!r) return;
    store.set('in', true);
    store.drop('friend');
    login = null;
    if (here('join')) location.hash = '#/me'; else ui.render();
    ui.toast('You are logged in');
  },
  async review(form, v) {
    hold();
    if (!rating) { ui.toast('Tap the stars first'); return; }
    if (v('body').length < 5) { ui.toast('Write a few words'); form.elements.body.focus(); return; }
    if (v('display_name').length < 2) { ui.toast('Write a name to show'); form.elements.display_name.focus(); return; }
    if (snap && !form.elements.photo_ok.checked) { ui.toast('Please allow us to show your photo first'); return; }
    const d = new FormData();
    for (const [k, x] of Object.entries({ sku: writing.sku, rating, body: v('body'), display_name: v('display_name'), photo_ok: Boolean(snap) })) d.set(k, x);
    if (snap) d.set('photo', snap, 'photo.jpg');
    const r = await working(() => api('/reviews', { method: 'POST', body: d, timeout: 60000 }));
    if (!r) return;
    for (const o of orders) if (o.items.some((i) => i.sku === writing.sku)) o.reviewed.push(writing.sku);
    writing = null;
    ui.render();
    ui.toast('Thank you. We show it after reading it');
  },
};
