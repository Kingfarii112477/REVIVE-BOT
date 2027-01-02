// A pair as a story: full screen, tap or swipe on, all facts from the inventory. Nothing moves by itself with "reduce motion".
import { S, calm, icon, photo, price } from './core.js';
import { esc, gradeText, img, sizeLabel } from './lib.js';
import { closeViewer, layer } from './motion.js';

const SECONDS = 4.5;
/** What to say on which photo. Only what the inventory knows. */
function scenes(p) {
  const list = [
    { t: p.name, d: `${gradeText(p)}, pre-loved` },
    p.condition_notes && { t: 'Condition', d: p.condition_notes },
    (p.color || p.material) && { t: [p.color, p.material].filter(Boolean).join(', '), d: p.type || '' },
    { t: sizeLabel(p.sizes), d: [p.eur?.length && `About EUR ${p.eur.join(', ')}`, p.several ? 'More than one pair in stock' : 'One pair'].filter(Boolean).join('. ') },
  ].filter(Boolean);
  // At least one scene per photo, so the customer sees every angle.
  while (list.length < Math.min(p.images.length, 8)) list.splice(-1, 0, { t: '', d: '' });
  return list;
}

export function openStory(p, clip) {
  const list = scenes(p);
  const n = list.length + (clip ? 1 : 0) + 1;
  const box = document.createElement('dialog');
  box.className = 'story';
  box.tabIndex = -1;
  box.setAttribute('aria-label', `Story of ${p.name}`);
  box.innerHTML = `<div class="bars" aria-hidden="true">${'<span><i></i></span>'.repeat(n)}</div>
    ${list.map((s, i) => `<section>${photo(p.images[i % p.images.length], 1200, `${p.name}, photo ${(i % p.images.length) + 1}`, i > 1 ? 'loading="lazy"' : '')}<div>${s.t ? `<h2>${esc(s.t)}</h2>` : ''}${s.d ? `<p>${esc(s.d)}</p>` : ''}</div></section>`).join('')}
    ${clip ? `<section class="film"><video src="${esc(clip.url)}" playsinline muted preload="none"></video></section>` : ''}
    <section class="last">${photo(p.images[0], 1200, '')}<div><h2>${esc(p.name)}</h2><p class="price">${price(p)}</p><p>${esc(sizeLabel(p.sizes))}</p>
      <button class="btn solid wide" data-do="bag">${S.bag.some((b) => b.sku === p.sku) ? 'View bag' : 'Add to bag'}</button><button class="btn line wide" data-do="close">Back to the details</button></div></section>
    <button class="to back" data-do="back" aria-label="Before"></button><button class="to next" data-do="next" aria-label="Next"></button>
    <button class="icon" data-do="close" aria-label="Close the story">${icon('close')}</button><p class="away" role="status"></p>`;
  const parts = [...box.querySelectorAll('section')];
  // A tiny copy of the photo, stretched over the whole screen, is a soft background in the same colours.
  parts.forEach((s, i) => { s.style.backgroundImage = `linear-gradient(#0009, #0009), url("${img(p.images[i < list.length ? i % p.images.length : 0], 24)}")`; });
  const bars = [...box.querySelectorAll('.bars i')];
  let at = -1;
  let run = null;
  const show = (i) => {
    if (i < 0) return;
    if (i >= n) { history.back(); return; }
    at = i;
    run?.cancel();
    run = null;
    parts.forEach((s, k) => s.classList.toggle('on', k === i));
    bars.forEach((b, k) => { b.style.transform = `scaleX(${k < i || (k === i && calm) ? 1 : 0})`; });
    box.classList.toggle('end', i === n - 1);
    box.querySelector('[role="status"]').textContent = `${i + 1} of ${n}`;
    const film = parts[i].querySelector('video');
    box.querySelectorAll('video').forEach((v) => { if (v !== film) v.pause(); });
    if (film) {
      film.controls = Boolean(calm);
      film.ontimeupdate = () => { if (film.duration) bars[i].style.transform = `scaleX(${film.currentTime / film.duration})`; };
      film.onended = () => show(at + 1);
      film.onerror = () => show(at + 1);
      if (!calm) film.play().catch(() => { film.controls = true; });
      return;
    }
    if (calm || i === n - 1) { bars[i].style.transform = 'scaleX(1)'; return; }
    run = bars[i].animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: SECONDS * 1000, fill: 'forwards' });
    run.onfinish = () => show(at + 1);
    parts[i].querySelector('img').animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }], { duration: SECONDS * 1000 + 400, easing: 'ease-out', fill: 'forwards' });
  };
  box.addEventListener('click', (e) => {
    const what = e.target.closest('[data-do]')?.dataset.do;
    if (what === 'next') show(at + 1);
    if (what === 'back') show(at - 1);
    if (what === 'close') history.back();
    if (what === 'bag') {
      closeViewer();
      history.back(); // the step that the story added
      setTimeout(() => { if (S.bag.some((b) => b.sku === p.sku)) location.hash = '#/bag'; else document.querySelector('.buy [data-act="add"]')?.click(); }, 60);
    }
  });
  // A finger that stays on the picture stops the time.
  box.addEventListener('pointerdown', () => run?.pause());
  for (const e of ['pointerup', 'pointercancel']) box.addEventListener(e, () => { if (run?.playState === 'paused') run.play(); });
  box.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') show(at + 1); if (e.key === 'ArrowLeft') show(at - 1); });
  layer(box, () => { run?.cancel(); box.querySelectorAll('video').forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); }); });
  box.focus({ preventScroll: true }); // the story itself, not its first button
  show(0);
}
