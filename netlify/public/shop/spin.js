// 360° view of a pair: the customer turns it with a finger, the mouse or the arrow keys. All steps of the turn are in one
// picture ({ url, frames, cols, width, height }), made in the dashboard from a video. It loads only when asked for.
const TURN_PER_WIDTH = 0.8; // a swipe across the whole view is a bit less than a full turn
const INTRO_MS = 2600;

let view = null;

const wrap = (at, n) => ((at % n) + n) % n;

export function openSpin(screen, sku, spin, { name, calm }) {
  closeSpin();
  const root = document.createElement('div');
  root.className = 'spin loading';
  root.innerHTML = `<canvas width="${Number(spin.width)}" height="${Number(spin.height)}" tabindex="0" role="slider" aria-valuemin="0" aria-valuemax="359"></canvas>
    <button class="again" type="button">This view did not load. Tap to try again.</button>
    <p class="hint" aria-hidden="true"><span class="wait">Loading 360° view</span><span class="how">Drag to turn</span></p>
    <button class="icon out" type="button" aria-label="Back to the photos"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>`;
  const canvas = root.querySelector('canvas');
  canvas.setAttribute('aria-label', `Turn ${name}`);
  const ctx = canvas.getContext('2d');
  const me = { sku, root, frame: 0, picture: null, gone: false };
  view = me;
  let at = 0; // in frames, with fractions
  let speed = 0; // frames per millisecond, after the finger has left
  let raf = 0;
  let shown = -1;

  const draw = () => {
    const i = Math.floor(wrap(at, spin.frames));
    if (!me.picture || i === shown) return;
    shown = i;
    ctx.drawImage(me.picture, (i % spin.cols) * spin.width, Math.floor(i / spin.cols) * spin.height, spin.width, spin.height, 0, 0, spin.width, spin.height);
    const deg = Math.round((i / spin.frames) * 360);
    canvas.setAttribute('aria-valuenow', deg);
    canvas.setAttribute('aria-valuetext', `${deg} degrees`);
  };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; speed = 0; };
  me.stop = stop;
  const used = () => { stop(); root.classList.add('used'); };

  /** One slow turn shows that this is not a photo. Any touch stops it. */
  const intro = () => {
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / INTRO_MS);
      at = spin.frames * (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2);
      draw();
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  };
  const glide = () => {
    let last = performance.now();
    const step = (now) => {
      const dt = Math.min(50, now - last);
      last = now;
      at += speed * dt;
      speed *= 0.995 ** dt;
      draw();
      if (Math.abs(speed) > 0.002) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  };

  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (!me.picture || drag || e.button) return;
    used();
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, t: e.timeStamp, v: 0 };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return;
    const by = ((e.clientX - drag.x) / canvas.clientWidth) * TURN_PER_WIDTH * spin.frames;
    const dt = Math.max(1, e.timeStamp - drag.t);
    drag.v = drag.v * 0.6 + (by / dt) * 0.4;
    drag.x = e.clientX;
    drag.t = e.timeStamp;
    at += by;
    draw();
  });
  const release = (e) => {
    if (drag?.id !== e.pointerId) return;
    // Held still before letting go: it stays where it is.
    if (e.type === 'pointerup' && !calm && e.timeStamp - drag.t < 60) { speed = drag.v; glide(); }
    drag = null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release); // the finger went up or down: the page scrolls
  canvas.addEventListener('keydown', (e) => {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!by || !me.picture) return;
    e.preventDefault();
    used();
    at = Math.floor(at) + by;
    draw();
  });

  const load = async () => {
    root.className = 'spin loading';
    const im = new Image();
    im.referrerPolicy = 'no-referrer';
    im.src = spin.url;
    try {
      await im.decode();
      // Decoded once and kept, so that turning never waits.
      const picture = await createImageBitmap(im).catch(() => im);
      if (me.gone) { picture.close?.(); return; }
      me.picture = picture;
      root.classList.remove('loading');
      draw();
      if (!calm) intro();
    } catch {
      if (!me.gone) root.className = 'spin failed';
    }
  };
  root.querySelector('.again').addEventListener('click', load);
  root.querySelector('.out').addEventListener('click', () => {
    closeSpin();
    screen.ownerDocument.querySelector('[data-act="spin"]')?.focus({ preventScroll: true });
  });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') root.querySelector('.out').click(); });
  screen.append(root);
  canvas.focus({ preventScroll: true });
  load();
}

export function closeSpin() {
  if (!view) return;
  view.gone = true;
  view.stop();
  view.picture?.close?.();
  view.root.remove();
  view = null;
}

/** After the page was drawn again: the view stays open on the same pair and ends on any other page. */
export function keepSpin(screen, sku) {
  if (!view) return;
  if (screen && sku === view.sku) screen.append(view.root);
  else closeSpin();
}
