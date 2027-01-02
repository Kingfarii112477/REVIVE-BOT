// Movement on the product page: the photo grows out of its card, flies into the bag, and opens full screen with zoom.
// Styles are set through the style object, never through style attributes: the security policy of the shop forbids those.
export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = 'cubic-bezier(.16, 1, .3, 1)';

const inView = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
/** The photo of this pair on the screen: the big one of its page, or the one on its card. */
export function photoOf(sku) {
  const big = [...document.querySelectorAll('.gallery')].find((g) => g.dataset.sku === sku);
  const from = big ? [...big.querySelectorAll('.slides img')] : [...document.querySelectorAll('.card')].filter((c) => c.dataset.sku === sku).map((c) => c.querySelector('.pic img'));
  // On a page that is being swiped, the photo in the middle.
  return from.filter(Boolean).filter(inView).sort((a, b) => Math.abs(a.getBoundingClientRect().left) - Math.abs(b.getBoundingClientRect().left))[0] || null;
}

/** Draw the next page with `change`. When it is about one pair, its photo moves from its old place to the new one. */
export function turn(change, sku) {
  const old = sku && !calm && document.startViewTransition ? photoOf(sku) : null;
  if (!old) { change(); return; }
  let next = null;
  old.style.viewTransitionName = 'pair';
  const t = document.startViewTransition(() => {
    old.style.viewTransitionName = '';
    change();
    next = photoOf(sku);
    if (next) next.style.viewTransitionName = 'pair';
  });
  t.ready.catch(() => {}); // skipped, for example because the customer already tapped on
  t.finished.catch(() => {}).then(() => { if (next) next.style.viewTransitionName = ''; });
}

/** `from`: where the photo was before the page was redrawn. */
export function flyToBag(from) {
  const bag = document.querySelector('#top [href="#/bag"]');
  if (calm || !from || !bag) return;
  const to = bag.getBoundingClientRect();
  const ghost = new Image();
  ghost.src = from.src;
  ghost.className = 'fly';
  ghost.alt = '';
  ghost.referrerPolicy = 'no-referrer';
  Object.assign(ghost.style, { left: `${from.x}px`, top: `${from.y}px`, width: `${from.size}px`, height: `${from.size}px` });
  document.body.append(ghost);
  const x = to.left + to.width / 2 - (from.x + from.size / 2);
  const y = to.top + to.height / 2 - (from.y + from.size / 2);
  ghost.animate([
    { transform: 'none', opacity: 1, borderRadius: '12px' },
    { transform: `translate(${x * 0.35}px, ${y * 0.75}px) scale(.42)`, opacity: 1, borderRadius: '50%', offset: 0.55 },
    { transform: `translate(${x}px, ${y}px) scale(.06)`, opacity: 0.2, borderRadius: '50%' },
  ], { duration: 620, easing: 'cubic-bezier(.4, 0, .3, 1)' }).finished.catch(() => {}).then(() => {
    ghost.remove();
    pop(bag.querySelector('.badge'));
  });
}
export const spot = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { src: el.currentSrc || el.src, x: r.left, y: r.top, size: r.width }; };
export const pop = (el) => { if (el && !calm) el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 300, easing: EASE }); };

/** Anything in full screen. The back button of the phone closes it; `done` runs when it is gone. */
let viewer = null;
let gone = null;
export function layer(box, done) {
  if (viewer) return false;
  viewer = box;
  gone = done;
  document.body.append(box);
  box.showModal();
  history.pushState({ viewer: true }, '');
  box.addEventListener('cancel', (e) => { e.preventDefault(); history.back(); });
  return true;
}
/** Full-screen photos. A tap zooms in on that spot; the back button of the phone closes it. */
export function openViewer(pictures, at) { // pictures: ready <img> tags
  const box = document.createElement('dialog');
  box.className = 'viewer';
  box.setAttribute('aria-label', 'Photos');
  box.innerHTML = `<div class="vslides">${pictures.map((h) => `<div class="vpic">${h}</div>`).join('')}</div>
    <button class="icon" aria-label="Close photos"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button><p>Tap a photo to zoom</p>`;
  if (!layer(box)) return;
  const row = box.querySelector('.vslides');
  row.scrollTo({ left: at * row.clientWidth, behavior: 'instant' });
  box.addEventListener('click', (e) => {
    const pic = e.target.closest('.vpic');
    if (!pic) { history.back(); return; }
    const im = pic.querySelector('img');
    const before = im.getBoundingClientRect();
    const fx = Math.min(1, Math.max(0, (e.clientX - before.left) / before.width));
    const fy = Math.min(1, Math.max(0, (e.clientY - before.top) / before.height));
    pic.classList.toggle('zoom');
    const after = im.getBoundingClientRect();
    pic.scrollTo({ left: fx * after.width - pic.clientWidth / 2, top: fy * after.height - pic.clientHeight / 2, behavior: 'instant' });
    im.style.transformOrigin = `${fx * 100}% ${fy * 100}%`;
    if (!calm) im.animate([{ transform: `scale(${before.width / after.width})` }, { transform: 'none' }], { duration: 200, easing: EASE });
    box.classList.add('used');
  });
}
/** Returns the photo that was open last, so the page can show the same one; null when no photos were open. */
export function closeViewer() {
  if (!viewer) return null;
  const row = viewer.querySelector('.vslides');
  const at = row && Math.round(row.scrollLeft / row.clientWidth);
  viewer.close();
  viewer.remove();
  viewer = null;
  gone?.();
  gone = null;
  return at;
}
