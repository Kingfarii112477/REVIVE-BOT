/**
 * Opening screen: the logo appears with a short sound while the shoes load.
 * Runs before the page is drawn. Shown once per visit, not again on a refresh, and never longer than MAX.
 */
(() => {
  const MIN = 2000; // the logo animation, in ms
  const MAX = 3600; // slow internet: open the shop anyway, it shows its own loading state
  const HIT = 0.5; // second of the sound where the logo lights up
  const root = document.documentElement;

  // The font must not hold back the first picture.
  const font = document.createElement('link');
  font.rel = 'stylesheet';
  font.href = 'https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600;700;800&display=swap';
  document.head.append(font);

  const read = (box, k) => { try { return window[box].getItem(k); } catch { return null; } };
  let audio = null;
  const load = () => {
    audio ??= Object.assign(new Audio('/shop/sound/open.mp3'), { preload: 'auto', volume: 0.7 });
    return audio;
  };
  /** Help page switch: turning it on plays the sound once. */
  const sound = (on) => {
    load().pause();
    audio.currentTime = 0;
    if (on) audio.play().catch(() => {});
  };

  if (read('sessionStorage', 'revive.boot') || new URLSearchParams(location.search).has('preview')) {
    root.classList.add('booted');
    window.reviveBoot = { ready() {}, sound };
    return;
  }
  try { sessionStorage.setItem('revive.boot', '1'); } catch { /* private mode: shown again on a refresh */ }

  const wanted = read('localStorage', 'revive.sound') !== 'false' && !navigator.connection?.saveData;
  let began = 0;
  let earliest = Infinity;
  let loaded = false;
  let heard = false;
  let over = false;

  function finish() {
    if (over) return;
    over = true;
    removeEventListener('click', tap, true);
    root.classList.add('boot-out');
    setTimeout(() => { root.classList.add('booted'); document.getElementById('boot')?.remove(); }, 480);
  }
  const check = () => { if (loaded && performance.now() >= earliest) finish(); };
  /** Logo and sound start together. */
  function go() {
    if (began) return;
    began = performance.now();
    earliest = began + MIN;
    root.classList.add('boot-go');
    setTimeout(check, MIN + 10);
    setTimeout(finish, MAX);
  }
  /** Browsers may block sound until the first tap. A tap here plays it from the point where the logo lights up; a second tap skips. */
  function tap(e) {
    e.preventDefault();
    e.stopPropagation();
    if (heard || !wanted) { loaded = true; earliest = 0; finish(); return; }
    heard = true;
    audio.currentTime = HIT;
    audio.play().catch(() => {});
    earliest = Math.max(earliest, performance.now() + 900);
    setTimeout(check, earliest - performance.now() + 10);
  }
  function start() {
    addEventListener('click', tap, true);
    if (!wanted) { go(); return; }
    setTimeout(go, 500); // slow internet: do not wait for the sound
    load().play().then(() => {
      if (began && performance.now() - began > 250 && !heard) audio.pause(); // too late to match the logo
      else { heard = true; go(); }
    }, go);
  }
  window.reviveBoot = { ready() { loaded = true; check(); }, sound };
  if (document.hidden) document.addEventListener('visibilitychange', start, { once: true });
  else start();
})();
