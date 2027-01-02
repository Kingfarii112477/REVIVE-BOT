// Sneaker battle: two real pairs, one vote per phone. Numbers are shown after the vote, and only the real ones.
import { S, api, failed, find, icon, photo, skeleton, store, ui } from '../core.js';
import { esc, pkr } from '../lib.js';
import { track } from '../track.js';

let data = null; // the page of today
let broken = false;
let at = null;
const votes = store.get('votes', {}); // { battle id: { choice, a, b } }
const voter = () => { let v = store.get('voter', null); if (!v) { v = crypto.randomUUID?.() || `${Date.now()}${Math.random()}`; store.set('voter', v); } return v; };
const mine = () => data.battles.filter((b) => votes[b.id]).length;

async function load() {
  broken = false;
  try { data = await api('/battles'); } catch { broken = true; }
  if (data) {
    for (const id of Object.keys(votes)) if (![...data.battles, ...data.past].some((b) => String(b.id) === id)) delete votes[id];
    store.set('votes', votes);
    // Voted already: the numbers have moved since. The same vote again changes nothing and brings today's count.
    Promise.all(data.battles.filter((b) => votes[b.id]).map((b) => api('/battles/vote', { method: 'POST', body: { battle: b.id, choice: votes[b.id].choice, voter: voter() } }).then((r) => { votes[b.id] = r; }).catch(() => {})))
      .then((l) => { if (l.length && location.hash.startsWith('#/battle')) ui.refresh(); });
  }
  if (location.hash.startsWith('#/battle')) ui.refresh();
}
const share = (v, k) => { const n = v.a + v.b; return n ? v[k] / n : 0; };
const side = (b, k) => {
  const p = b[k];
  const v = votes[b.id];
  const live = find(p.sku);
  const body = `${photo(p.image, 600, '')}<b>${esc(p.name)}</b>${live?.price ? `<small>${esc(pkr(live.price))}</small>` : ''}`;
  return `<div class="duel ${v?.choice === k ? 'won' : ''}">${v ? body : `<button data-act="vote" data-id="${b.id}" data-v="${k}" aria-label="Vote for ${esc(p.name)}">${body}<span class="btn solid wide">Vote</span></button>`}
    ${v ? `<p class="sharebar"><span class="meter" data-part="${share(v, k).toFixed(3)}"><i></i></span><strong>${Math.round(share(v, k) * 100)}%</strong><small>${v[k]} ${v[k] === 1 ? 'vote' : 'votes'}${v.choice === k ? ', yours too' : ''}</small></p>` : ''}
    ${live ? `<a href="#/p/${encodeURIComponent(p.sku)}">See this pair</a>` : '<small>Sold</small>'}</div>`;
};
const old = (b) => { const n = b.votes_a + b.votes_b; const k = b.votes_a >= b.votes_b ? 'a' : 'b'; const even = b.votes_a === b.votes_b;
  return `<li><span>${photo(b[k].image, 120, '', 'loading="lazy"')}</span><div><b>${esc(b[k].name)}</b><small>${even ? 'a draw with' : `won ${Math.round(((k === 'a' ? b.votes_a : b.votes_b) / n) * 100)}% against`} ${esc(b[k === 'a' ? 'b' : 'a'].name)}</small></div><small>${n} ${n === 1 ? 'vote' : 'votes'}</small></li>`; };

export const pages = {
  battle() {
    if (!data && !broken) { if (!load.on) { load.on = true; load().finally(() => { load.on = false; }); } return { html: skeleton(2) }; }
    if (broken) return { html: failed('The battles').replace('data-act="retry"', 'data-act="battleagain"') };
    if (!data.battles.length) return { html: '<div class="empty"><h2>No battle today</h2><p>Battles start when there are enough pairs to compare.</p><a class="btn solid" href="#/shop">See all shoes</a></div>' };
    at ??= Math.max(0, data.battles.findIndex((b) => !votes[b.id]));
    const b = data.battles[at];
    const last = at === data.battles.length - 1;
    return { html: `<h1 class="title">Which one is better?</h1><p class="muted">Battle ${at + 1} of ${data.battles.length} today. ${votes[b.id] ? '' : 'You see the votes after your own.'}</p>
      <div class="duels">${side(b, 'a')}<span class="vs" aria-hidden="true">VS</span>${side(b, 'b')}</div>
      <div class="pair foot2"><button class="btn line" data-act="battlego" data-by="-1" ${at ? '' : 'disabled'}>Back</button>${last && votes[b.id] ? `<button class="btn solid" data-act="battleshare">${icon('share')}Invite a friend</button>` : `<button class="btn ${votes[b.id] ? 'solid' : 'line'}" data-act="battlego" data-by="1" ${last ? 'disabled' : ''}>${votes[b.id] ? 'Next battle' : 'Skip'}</button>`}</div>
      ${mine() === data.battles.length ? '<p class="note"><span>You voted in all battles of today. New ones come tomorrow.</span></p>' : ''}
      ${data.ranking.length ? `<section><h2>Customers' favourites</h2><p class="muted small">Share of votes in the last 90 days. Only pairs with 10 votes or more.</p><ol class="steps rank">${data.ranking.map((r) => `<li><div><b>${find(r.sku) ? `<a href="#/p/${encodeURIComponent(r.sku)}">${esc(r.name)}</a>` : esc(r.name)}</b><small>${r.share}% of ${r.total} votes${find(r.sku) ? '' : ', sold'}</small></div></li>`).join('')}</ol></section>` : ''}
      ${data.past.length ? `<section><h2>Last days</h2><ul class="olds">${data.past.slice(0, 12).map(old).join('')}</ul></section>` : ''}
      <p class="muted small">One vote per phone. Votes do not change prices or stock.</p>` };
  },
};
export const acts = {
  async vote({ id, v }) {
    if (votes[id]) return;
    try {
      votes[id] = await api('/battles/vote', { method: 'POST', body: { battle: id, choice: v, voter: voter() } });
      store.set('votes', votes);
      track('battle');
      ui.refresh();
    } catch (e) { ui.toast(e.message); }
  },
  battlego({ by }) { at = Math.min(Math.max(0, at + Number(by)), data.battles.length - 1); ui.refresh(); },
  battleagain() { data = null; broken = false; ui.render(); },
  battleshare() { ui.share({ title: 'REVIVE PK sneaker battle', text: 'Which pair is better? Vote here:', url: `${location.origin}/shop/#/battle` }); },
};
