// The video page: one video per screen, swipe up for the next. Only the video on screen plays; only the next one is prepared,
// so a customer on mobile data pays for what they watch.
let sound = false; // phones refuse sound before the first tap; once it is on, it stays on for this visit
let feed = null;

const clips = () => [...feed.root.querySelectorAll('.clip')];
const video = (clip) => clip?.querySelector('video');

function prepare(clip, how) {
  const v = video(clip);
  if (!v) return;
  v.preload = how;
  if (!v.getAttribute('src')) v.src = v.dataset.src;
}
function release(clip) {
  const v = video(clip);
  if (!v?.getAttribute('src')) return;
  v.removeAttribute('src');
  v.load(); // gives the memory back
  clip.classList.remove('playing', 'broken');
}
async function play(clip) {
  const v = video(clip);
  if (!v) return;
  prepare(clip, 'auto');
  clip.classList.remove('stopped');
  v.muted = !sound;
  try {
    await v.play();
  } catch (e) {
    if (e.name !== 'NotAllowedError') return; // moved on, or the file did not load (see "error" below)
    if (v.muted) { clip.classList.add('stopped'); return; }
    setSound(false); // this phone wants a new tap for sound: rather silent than not at all
    v.play().catch(() => clip.classList.add('stopped'));
  }
}
function setSound(on) {
  sound = on;
  feed.root.classList.toggle('loud', on);
  feed.root.querySelectorAll('[data-act="clipsound"]').forEach((b) => { b.setAttribute('aria-pressed', on); b.setAttribute('aria-label', on ? 'Turn sound off' : 'Turn sound on'); });
  const v = video(feed.now);
  if (v) v.muted = !on;
}
function show(clip) {
  if (feed.now === clip) return;
  video(feed.now)?.pause();
  feed.now = clip;
  const list = clips();
  const at = list.indexOf(clip);
  list.forEach((c, i) => { if (Math.abs(i - at) > 1) release(c); });
  if (feed.calm) { prepare(clip, 'none'); clip.classList.add('stopped'); return; }
  play(clip);
  // The next one starts loading when this one is running, not before.
  video(clip)?.addEventListener('playing', () => { if (feed.now === clip) prepare(list[at + 1], 'metadata'); }, { once: true });
}

/** `first`: the video to open with (a shared link). `calm`: nothing plays by itself. `watched`: told once about a video that ran for three seconds. */
export function start(root, { first, calm, watched }) {
  feed = { root, calm, now: null };
  setSound(sound);
  for (const c of clips()) {
    const v = video(c);
    if (!v) continue;
    const bar = c.querySelector('.run i');
    v.addEventListener('playing', () => { c.classList.add('playing'); c.classList.remove('stopped', 'broken'); });
    v.addEventListener('pause', () => c.classList.remove('playing'));
    v.addEventListener('timeupdate', () => { if (!c.seen && v.currentTime >= 3) { c.seen = true; watched?.(c.dataset.id); } bar.style.transform = `scaleX(${v.duration ? v.currentTime / v.duration : 0})`; });
    v.addEventListener('error', () => { if (v.getAttribute('src')) c.classList.add('broken'); });
  }
  const seen = new IntersectionObserver((list) => {
    const on = list.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
    if (on && root.isConnected) show(on.target);
  }, { root, threshold: 0.6 });
  clips().forEach((c) => seen.observe(c));
  const wanted = first && clips().find((c) => c.dataset.id === first);
  if (wanted) root.scrollTo({ top: wanted.offsetTop, behavior: 'instant' });
}

/** Id of the video on screen, or ''. */
export const current = () => feed?.now?.dataset.id || '';
export function toggle() {
  const v = video(feed.now);
  if (!v) return;
  if (feed.now.classList.contains('broken')) { release(feed.now); play(feed.now); return; }
  if (v.paused) play(feed.now);
  else { v.pause(); feed.now.classList.add('stopped'); }
}
export const toggleSound = () => { setSound(!sound); if (sound && video(feed.now)?.paused) play(feed.now); };
export function step(by) {
  const list = clips();
  list[list.indexOf(feed.now) + by]?.scrollIntoView({ behavior: feed.calm ? 'instant' : 'smooth' });
}
document.addEventListener('visibilitychange', () => {
  if (!feed?.root.isConnected || !feed.now) return;
  if (document.hidden) video(feed.now)?.pause();
  else if (!feed.now.classList.contains('stopped')) play(feed.now);
});
