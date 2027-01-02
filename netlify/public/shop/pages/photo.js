// Search with a photo. The photo never leaves the phone: the phone describes it in numbers (../eye) and compares them with the
// numbers of our own photos. The order is real, "how alike in percent" is not a thing we can know, so no percentage is shown.
import { $, S, calm, find, grid, icon, oldApp, skeleton, ui } from '../core.js';
import { SIDE } from '../eye/net.js';
import { closest, readLooks } from '../eye/look.js';
import { track } from '../track.js';

const MAX_MB = 20;
const SURE = 0.42; // below this, pictures without any shoe score as well
const VIEW = 900;
let picture = null; // canvas with the customer's photo
let box = null; // the part to look at, in pixels of the canvas
let found = null;
let busy = '';
let wrong = '';

let worker = null;
let looks = null;
async function describe(pixels) {
  const own = async () => (await import('../eye/worker.js')).eye(pixels);
  if (worker === false || typeof Worker === 'undefined') return own();
  worker ??= new Worker('/shop/eye/worker.js', { type: 'module' });
  return new Promise((done, fail) => {
    worker.onmessage = ({ data }) => (data.look ? done(data.look) : fail(new Error(data.error)));
    worker.onerror = () => { worker = false; own().then(done, fail); }; // an old phone: the page does it itself
    worker.postMessage(pixels);
  });
}
async function open(file) {
  found = null;
  wrong = '';
  picture = null;
  if (!file) return;
  if (!file.type.startsWith('image/')) wrong = 'That is not a picture. Choose a photo or a screenshot.';
  else if (file.size > MAX_MB * 1024 * 1024) wrong = `This picture is larger than ${MAX_MB} MB. Choose a smaller one.`;
  else {
    const bitmap = await createImageBitmap(file).catch(() => null);
    if (!bitmap || bitmap.width < 64 || bitmap.height < 64) wrong = bitmap ? 'This picture is too small to see a shoe.' : 'This picture cannot be opened. Try a JPG or PNG, or take a screenshot of it.';
    else {
      const k = Math.min(1, VIEW / Math.max(bitmap.width, bitmap.height));
      picture = Object.assign(document.createElement('canvas'), { width: Math.round(bitmap.width * k), height: Math.round(bitmap.height * k) });
      picture.getContext('2d').drawImage(bitmap, 0, 0, picture.width, picture.height);
      box = null;
    }
    bitmap?.close();
  }
  ui.render();
}
async function search() {
  const part = box || { x: 0, y: 0, w: picture.width, h: picture.height };
  const small = Object.assign(document.createElement('canvas'), { width: SIDE, height: SIDE });
  const c = small.getContext('2d', { willReadFrequently: true });
  c.imageSmoothingQuality = 'high';
  c.fillStyle = '#fff'; // behind a picture with a see-through background
  c.fillRect(0, 0, SIDE, SIDE);
  // The whole part is pressed into a square: this is how our own photos were described too.
  c.drawImage(picture, part.x, part.y, part.w, part.h, 0, 0, SIDE, SIDE);
  const pixels = c.getImageData(0, 0, SIDE, SIDE).data;
  busy = looks ? 'Looking for similar pairs' : 'Getting ready. The first time this loads about 1 MB';
  wrong = '';
  ui.refresh();
  track('photo');
  try {
    const [mine] = await Promise.all([describe(pixels), looks || fetch('/api/shop/looks', { signal: AbortSignal.timeout(30000) }).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).then((b) => { looks = readLooks(b); })]);
    const list = closest(mine, looks).filter((x) => find(x.sku));
    found = { list: list.slice(0, 8).map((x) => x.sku), sure: (list[0]?.score ?? 0) >= SURE };
  } catch {
    wrong = 'The search did not work. Check your internet and try again.';
  }
  busy = '';
  if (location.hash.startsWith('#/photo')) { ui.refresh(); $('.hits')?.scrollIntoView({ behavior: calm ? 'instant' : 'smooth', block: 'start' }); }
}

/** Draws the photo with the chosen part, and lets a finger draw a new one. */
function stage() {
  const view = $('.shot canvas');
  if (!view) return;
  const c = view.getContext('2d');
  view.width = picture.width;
  view.height = picture.height;
  const line = Math.max(2, picture.width / 200);
  const draw = () => {
    c.drawImage(picture, 0, 0);
    if (!box) return;
    c.fillStyle = '#000a';
    c.fillRect(0, 0, view.width, view.height);
    c.drawImage(picture, box.x, box.y, box.w, box.h, box.x, box.y, box.w, box.h);
    c.lineWidth = line;
    c.strokeStyle = '#fff';
    c.strokeRect(box.x, box.y, box.w, box.h);
  };
  draw();
  const at = (e) => { const r = view.getBoundingClientRect(); return [Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1) * view.width, Math.min(Math.max((e.clientY - r.top) / r.height, 0), 1) * view.height]; };
  let from = null;
  view.addEventListener('pointerdown', (e) => { from = at(e); view.setPointerCapture(e.pointerId); });
  view.addEventListener('pointermove', (e) => {
    if (!from) return;
    const [x, y] = at(e);
    box = { x: Math.min(x, from[0]), y: Math.min(y, from[1]), w: Math.abs(x - from[0]), h: Math.abs(y - from[1]) };
    draw();
  });
  const end = () => {
    if (!from) return;
    from = null;
    if (box && (box.w < view.width / 8 || box.h < view.height / 8)) box = null; // a tap, not a frame
    found = null;
    ui.refresh();
  };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
}

const pick = (label, cls, extra = '') => `<label class="btn ${cls} file">${label}<input type="file" accept="image/*" ${extra} data-photo></label>`;
export const pages = {
  photo() {
    if (!S.features.photo_search && S.products) return { html: '<div class="empty"><h2>Not available at the moment</h2><p>You can search by words, colour and size in the shop.</p><a class="btn solid" href="#/shop">See all shoes</a></div>' };
    return { ready() { stage(); document.querySelectorAll('[data-photo]').forEach((i) => i.addEventListener('change', () => open(i.files[0]))); }, html: !S.products ? skeleton(2) : `
      ${picture ? `<div class="shot"><canvas aria-label="Your photo"></canvas></div><p class="muted small">${box ? 'We look only at the part in the frame.' : 'More in the picture than one shoe? Draw a frame around it with your finger.'}</p>
        ${box ? '<button class="pill" data-act="whole">Use the whole picture</button>' : ''}
        ${busy ? `<p class="working" role="status"><span class="meter move"><i></i></span>${busy}</p>` : `<div class="pair foot2">${pick('Other photo', 'line')}<button class="btn solid" data-act="look">${icon('search')}Find similar</button></div>`}`
      : `<div class="narrow mid"><span class="bigicon">${icon('camera')}</span><h1 class="title">Seen a shoe you like?</h1><p class="muted">Use a photo or a screenshot. We show the pairs in stock that look most like it.</p>
        ${oldApp() ? '<p class="note"><span>This version of the app cannot open photos yet. Please update it.</span></p><a class="btn solid wide" href="/app/">Update the app</a>'
          : pick(`${icon('camera')}Take a photo`, 'solid wide', 'capture="environment"') + pick('Choose a picture', 'line wide')}
        <p class="note">${icon('shield')}<span>Your photo stays on this phone. It is not sent to us or to anyone else.</span></p></div>`}
      ${wrong ? `<p class="warn" role="alert">${wrong}</p>` : ''}
      ${found ? `<section class="hits"><h2>${found.sure ? 'Closest in shape and colour' : 'Nothing really close'}</h2><p class="muted">${!found.list.length ? 'Our photo list is still being prepared. Please search by words for now.' : found.sure ? 'The most similar first. Please compare the photos yourself: similar does not mean the same model.' : 'These are the nearest we have. A clear photo of one shoe from the side works best.'}</p>
        ${found.list.length ? grid(found.list.map(find).filter(Boolean)) : '<a class="btn solid wide" href="#/ask">Describe the shoe instead</a>'}</section>` : ''}` };
  },
};
export const acts = {
  look: () => search(),
  whole() { box = null; found = null; ui.refresh(); },
};
