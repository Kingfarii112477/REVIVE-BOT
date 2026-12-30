import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeftRight, Download, ExternalLink, ImagePlus, RotateCw, Sparkles } from 'lucide-react';
import { api } from '../lib/api.js';
import { fitOneUpload } from '../lib/media.js';
import { AI_FIXES, askForPicture } from '../lib/studio/aiPicture.js';
import { sameSize } from '../lib/studio/arrange.js';
import { createEngine } from '../lib/studio/engine.js';
import { FLOW_URL, takeFlowPicture } from '../lib/studio/flow.js';
import { movePhoto, photoKey } from '../lib/studio/groups.js';
import { LOGO, withLogo } from '../lib/studio/logo.js';
import { kindOf, whichJoin } from '../lib/studio/pair.js';
import { LOST, takeIn } from '../lib/studio/take.js';
import { fileNames, flowPrompt, sevenViews, setView, viewOf, VIEWS } from '../lib/studio/views.js';
import { zip } from '../lib/studio/zip.js';
import { Badge, Modal, PageHead, Switch, useToast } from '../components/ui.jsx';

const MAX = 100;
const CHECK = 8; // photos in one close look of the AI
const TAKE = 3; // photos taken in at the same time
const PROBLEM = {
  cut: 'Shoe cut off at the edge', cut_off: 'Shoe cut off at the edge', far: 'Too far away or too small', unclear: 'Part of the shoe may be missing',
  dark: 'Too dark', hand: 'A hand is visible', one_shoe: 'Only one shoe', blurry: 'Blurry', not_a_shoe: 'Not a shoe',
};
const FIX = {
  turn: 'May be the wrong way up: tap the photo, then Turn',
  laces: 'Loose laces', tongue: 'Tongue folded in', dirt: 'Loose dirt: wipe it off', tag: 'Take the tag off', paper: 'Take the paper out', hand: 'A hand is visible', position: 'A shoe has fallen over',
};
const DONE_BY_AI = { laces: 'laces tied', tongue: 'tongue put right', tag: 'tag removed', paper: 'paper removed', hand: 'hand removed', flow: 'picture made in Google Flow' };
const LEVEL = ['side', 'front', 'back']; // seen straight on; a pair at an angle is not crooked
const ONE_SIZE = ['pair', 'side', 'front', 'back', 'top', 'sole'];
const ANGLE = { pair: 'Pair', front: 'Front', side: 'Side', back: 'Back', top: 'Top', sole: 'Sole', inside: 'Inside', detail: 'Close-up', label: 'Label', box: 'Box', other: 'Photo' };
const VIEW_OPTIONS = [...VIEWS.map((v) => [v.key, v.name]), ['sides', 'Left and right side'], ['pair', 'Pair at an angle'], ['side', 'Side, direction unclear'], ['inside', 'Inside'], ['label', 'Label'], ['box', 'Box'], ['other', 'Other']];
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Full loading of this page closes it off from other sites, which lets the browser use all processor cores (about 3 times faster). */
function useFastMode() {
  useEffect(() => {
    if (window.crossOriginIsolated || sessionStorage.getItem('studio-fast')) return;
    sessionStorage.setItem('studio-fast', '1');
    window.location.reload();
  }, []);
}

const problemsOf = (photo) => [...new Set([
  ...(photo.fix || []).map((f) => (['laces', 'hand'].includes(f.what) || f.where === 'both' ? FIX[f.what] : `${FIX[f.what]} (${f.where} shoe)`)),
  ...(photo.problems || []).map((p) => PROBLEM[p]).filter(Boolean),
])];
const isLost = (photo) => photo.state === 'failed' && photo.error === LOST;
const madeInFlow = (photo) => !!photo.byAI?.includes('flow');
const forAI = (photo) => (photo.state === 'done' && !madeInFlow(photo) ? [...new Set([...(photo.fix || []).map((f) => f.what), ...(photo.problems || [])])].filter((w) => AI_FIXES.includes(w)) : []);
/** What is forgotten when a photo is replaced by a new one. */
const FRESH = { state: 'waiting', own: false, before: null, readable: null, error: null, shape: null, arrange: null, of: null, angle: null, checked: false, fix: [], problems: [], ai: null, byAI: null };

export default function Studio() {
  useFastMode();
  const toast = useToast();
  const [photos, setPhotos] = useState([]); // { id, file, own: the file is our copy, no longer that of the phone, readable: the same photo as JPEG when the browser cannot open the file, before, state: waiting|working|done|failed, after, thumb, problems, error,
  //   shape, size, at, area: where the shoes are; arrange: how they are placed; of: the two photos a joined one was made from: [{ photo, toes }]; checked, angle, fix: the close look; ai: { state: working|ready|failed, what, picture, url, flow, differences }, byAI: what it put right }
  const [groups, setGroups] = useState(null); // { products: [{ id, photos, sure, state, name, error }], left }
  const [autoDraft, setAutoDraft] = useState(true);
  const [joining, setJoining] = useState(() => localStorage.getItem('studio-join') !== 'off');
  const [logo, setLogo] = useState(() => localStorage.getItem('studio-logo') !== 'off');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(null);
  const [sorting, setSorting] = useState('');
  const [running, setRunning] = useState(false);
  const [pace, setPace] = useState(null);
  const [open, setOpen] = useState(null);
  const [over, setOver] = useState(false);
  const [credits, setCredits] = useState(null);
  const [noCheck, setNoCheck] = useState('');
  const engine = useRef(null);
  const checking = useRef(false);
  const list = useRef(photos);
  list.current = photos;
  const sorted = useRef(groups);
  sorted.current = groups;
  const nextId = useRef(0);
  const making = useRef(false);
  const taking = useRef(new Set());

  const change = useCallback((id, patch) => setPhotos((all) => all.map((p) => (p.id === id ? { ...p, ...patch } : p))), []);
  const setProduct = (id, patch) => setGroups((g) => ({ ...g, products: g.products.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));

  const done = photos.filter((p) => p.state === 'done');
  const failed = photos.filter((p) => p.state === 'failed');
  const working = photos.some((p) => p.state === 'waiting' || p.state === 'working');
  const unchecked = !noCheck && done.some((p) => !p.checked);
  const editing = photos.some((p) => p.ai?.state === 'working');
  const fixing = photos.some((p) => p.ai?.state === 'working' && !p.ai.flow);
  const busy = working || running || editing || !!groups?.products.some((p) => p.state === 'working');

  // All chosen photos are taken in at once, long before their turn: the phone lets the page read them only for a while.
  useEffect(() => {
    for (const p of photos.filter((x) => x.state === 'waiting' && !x.own && !taking.current.has(x.file)).slice(0, TAKE - taking.current.size)) {
      const { id, file } = p;
      taking.current.add(file);
      const then = (patch) => {
        taking.current.delete(file);
        setPhotos((all) => all.map((x) => (x.id === id && x.file === file ? { ...x, ...patch } : x))); // a new list each time, so that the next photo is taken in
      };
      takeIn(file).then((own) => then({ file: own, own: true, before: URL.createObjectURL(own) }), (e) => then({ state: 'failed', error: e.message }));
    }
  }, [photos]);

  // One photo at a time. A photo whose shoes were found before is only placed anew.
  useEffect(() => {
    if (photos.some((p) => p.state === 'working')) return;
    const next = photos.find((p) => p.state === 'waiting' && p.own);
    if (!next) return;
    engine.current ??= createEngine(setLoading);
    let started = null;
    change(next.id, { state: 'working', error: null });
    const job = next.of ? { pair: { kind: kindOf(next.angle), ...next.arrange, two: next.of.map(({ photo: x }) => ({ file: x.readable || x.file, shape: x.shape, size: x.size, turn: x.arrange?.turn || 0 })) } }
      : { file: next.readable || next.file, shape: next.shape, arrange: next.arrange };
    engine.current.run({ id: next.id, ...job }, () => { started = performance.now(); }).then((d) => {
      if (started && !next.shape && !next.of) setPace((v) => { const s = (performance.now() - started) / 1000; return v ? v * 0.7 + s * 0.3 : s; });
      change(next.id, {
        state: 'done', after: d.picture, afterUrl: URL.createObjectURL(d.picture), thumb: d.thumb, thumbUrl: URL.createObjectURL(d.thumb), sheet: d.sheet, again: d.again, at: d.at, area: d.area,
        ...(!next.shape && !next.of && { shape: d.shape, size: d.size, problems: d.problems }),
        ...(d.readable && { readable: d.readable, before: URL.createObjectURL(d.readable) }),
      });
    }, (e) => {
      if (next.of) { takeApart(next); toast(e.message, 'err'); return; }
      change(next.id, { state: 'failed', error: e.message });
      // Without the model no photo can work: stop here instead of failing one after the other.
      if (e.fatal) setPhotos((all) => all.map((p) => (p.state === 'waiting' ? { ...p, state: 'failed', error: e.message } : p)));
    });
  }, [photos, change]);
  useEffect(() => () => engine.current?.stop(), []);

  // The AI looks closely at a few photos at a time, while the others are still being made.
  useEffect(() => {
    if (checking.current || noCheck) return;
    const next = photos.filter((p) => p.state === 'done' && !p.checked).slice(0, CHECK);
    if (!next.length || (next.length < CHECK && working)) return;
    checking.current = true;
    const form = new FormData();
    next.forEach((p) => { form.append('files', p.thumb, `${p.id}.jpg`); form.append('sheets', p.sheet, `${p.id}.jpg`); form.append('again', p.again, `${p.id}.jpg`); });
    api.upload('/ai/studio/check', form).then((r) => {
      checking.current = false;
      next.forEach((p, i) => {
        const { angle, turn, fix } = r.photos[i];
        const arrange = { turn, level: LEVEL.includes(angle), gap: true, scale: 1 };
        // A photo replaced in the meantime has another picture and is looked at again.
        setPhotos((all) => all.map((x) => (x.id === p.id && x.thumb === p.thumb ? { ...x, checked: true, angle, fix, arrange, ...((turn || arrange.level) && { state: 'waiting' }) } : x)));
      });
    }, (e) => {
      checking.current = false;
      setNoCheck(e.status === 429 ? 'The AI limit is used up for now, so the photos were not checked for loose laces, tags or a wrong side up. Look at them yourself.' : `The photos could not be checked: ${e.message}`);
    });
  }, [photos, working, noCheck]);

  // Keep the screen on, and warn before the page is closed, while photos are being made.
  useEffect(() => {
    if (!busy) return undefined;
    let lock;
    const hold = () => navigator.wakeLock?.request('screen').then((l) => { lock = l; }, () => {});
    const again = () => document.visibilityState === 'visible' && hold();
    const warn = (e) => e.preventDefault();
    hold();
    document.addEventListener('visibilitychange', again);
    window.addEventListener('beforeunload', warn);
    return () => { lock?.release(); document.removeEventListener('visibilitychange', again); window.removeEventListener('beforeunload', warn); };
  }, [busy]);

  const add = (files) => {
    const chosen = [...(files || [])];
    const room = MAX - photos.length;
    if (chosen.length > room) toast(`${MAX} photos at a time: the last ${chosen.length - room} were left out. Do them in the next round.`, 'err');
    setPhotos((all) => [...all, ...chosen.slice(0, room).map((file) => ({ id: nextId.current++, ...FRESH, file }))]);
  };
  const replace = (id, file) => { if (file) change(id, { ...FRESH, file }); };
  /** Photos the phone did not hand over make room for the same ones chosen once more. */
  const chooseAgain = (files) => {
    const chosen = [...(files || [])]; // the field is emptied before the list is made
    if (!chosen.length) return;
    setPhotos((all) => [...all.filter((p) => !isLost(p)), ...chosen.slice(0, MAX - all.filter((p) => !isLost(p)).length).map((file) => ({ id: nextId.current++, ...FRESH, file }))]);
  };
  const clear = () => {
    photos.flatMap((p) => [p, ...(p.of || []).map((x) => x.photo)]).forEach((p) => [p.before, p.afterUrl, p.thumbUrl].forEach((u) => u && URL.revokeObjectURL(u)));
    setPhotos([]);
    setGroups(null);
    setPace(null);
    setNoCheck('');
  };

  /** The finished photo as it leaves this page. */
  const final = (picture) => (logo ? withLogo(picture) : picture);
  const chooseLogo = (on) => { setLogo(on); localStorage.setItem('studio-logo', on ? 'on' : 'off'); };

  const chooseJoining = (on) => { setJoining(on); localStorage.setItem('studio-join', on ? 'on' : 'off'); };
  const updateList = (to) => { list.current = to(list.current); setPhotos(to); };

  /** Left and right shoe from two photos become one photo in the place of the first; both are kept for taking it apart. sure: the owner chose them. */
  const join = (a, b, { angle, toes = ['unknown', 'unknown'], sure = false }) => {
    const id = nextId.current++;
    const fix = [...new Set([...(a.fix || []), ...(b.fix || [])].map((f) => f.what))].map((what) => ({ what, where: 'both' }));
    const problems = [...new Set([...(a.problems || []), ...(b.problems || [])])].filter((x) => x !== 'one_shoe');
    const made = { id, ...FRESH, file: a.file, own: true, before: a.before, of: [{ photo: a, toes: toes[0] }, { photo: b, toes: toes[1] }], arrange: { swap: false, over: false, sure }, angle, checked: true, fix, problems };
    updateList((all) => all.flatMap((p) => (p.id === a.id ? [made] : p.id === b.id ? [] : [p])));
    return made;
  };
  /** The joined photo takes the place of its two photos in the pair. */
  const joinedView = (made, x) => {
    const [t0, t1] = made.of.map((y) => y.toes);
    const sides = kindOf(x.angle) === 'side';
    return { ...x, index: made.id, shoes: 'two', problem: 'none', angle: sides ? 'side' : x.angle, toes: !sides || [t0, t1].includes('unknown') ? 'unknown' : t0 === t1 ? t0 : 'both' };
  };
  const joinGroup = (g) => {
    let { photos: views } = g;
    const byId = (id) => list.current.find((p) => p.id === id);
    for (const [i, j] of whichJoin(views.filter((x) => !byId(x.index).byAI && byId(x.index).shape))) {
      const [x, y] = [i, j].map((n) => views.find((v) => v.index === n));
      const made = join(byId(i), byId(j), { angle: x.angle, toes: [x.toes, y.toes] });
      views = views.flatMap((v) => (v === x ? [joinedView(made, x)] : v === y ? [] : [v]));
    }
    return { ...g, photos: views };
  };
  const joinByHand = (a, other) => {
    const b = photos.find((p) => p.id === other);
    const [x, y] = [a.id, b.id].map((id) => groups?.products.flatMap((g) => g.photos).find((v) => v.index === id));
    const made = join(a, b, { angle: x?.angle || a.angle, toes: [x?.toes || 'unknown', y?.toes || 'unknown'], sure: true });
    if (x) setGroups((all) => ({ ...all, products: all.products.map((g) => ({ ...g, photos: g.photos.flatMap((v) => (v.index === a.id ? [joinedView(made, x)] : v.index === b.id ? [] : [v])) })) }));
    setOpen(made.id);
  };
  const takeApart = (made) => {
    const two = made.of.map((x) => x.photo);
    updateList((all) => all.flatMap((p) => (p.id === made.id ? two : [p])));
    const views = (v) => made.of.map(({ photo: p, toes }) => ({ ...v, index: p.id, toes, shoes: 'one' }));
    const to = (all) => all && { left: all.left.flatMap((i) => (i === made.id ? two.map((p) => p.id) : [i])), products: all.products.map((g) => ({ ...g, photos: g.photos.flatMap((v) => (v.index === made.id ? views(v) : [v])) })) };
    sorted.current = to(sorted.current);
    setGroups(to);
    setOpen((o) => (o === made.id ? null : o));
  };
  /** Other single photos of the same view that could be the second shoe. */
  const partners = (p) => {
    const all = groups?.products.find((g) => g.photos.some((x) => x.index === p.id))?.photos;
    const angle = (id) => all?.find((x) => x.index === id)?.angle ?? photos.find((x) => x.id === id).angle;
    if (p.of || p.byAI || p.ai || !p.shape || !kindOf(angle(p.id)) || (groups && !all)) return [];
    return photos.filter((x) => x.id !== p.id && x.state === 'done' && !x.of && !x.byAI && !x.ai && !locked(x.id) && (!all || all.some((y) => y.index === x.id)) && kindOf(angle(x.id)) === kindOf(angle(p.id)));
  };

  const names = groups ? fileNames(groups.products) : new Map();
  const name = (p) => names.get(p.id) || `${String(photos.indexOf(p) + 1).padStart(3, '0')}-${p.file.name.replace(/\.[^.]+$/, '')}.jpg`;
  const save = (blob, as) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = as;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };
  const download = async () => {
    setSaving(true);
    try {
      const files = [];
      for (const p of done) files.push({ name: name(p), data: new Uint8Array(await (await final(p.after)).arrayBuffer()) });
      save(zip(files), `studio-photos-${files.length}.zip`);
    } catch (e) {
      toast(`The photos could not be saved: ${e.message}`, 'err');
    } finally {
      setSaving(false);
    }
  };

  /** The AI writes the listing, then every photo is added with its angle. A second try goes on where the first one stopped. */
  const makeDraft = async (product) => {
    const of = (id) => list.current.find((p) => p.id === id);
    setProduct(product.id, { state: 'working', error: null, step: 'Writing the listing' });
    try {
      const files = [];
      for (const x of product.photos) files.push(new File([await final(of(x.index).after)], `${x.angle}.jpg`, { type: 'image/jpeg' }));
      let saved = product.saved;
      if (!saved) {
        const form = new FormData();
        (await fitOneUpload(files.slice(0, 6), 2_500_000)).forEach((f) => form.append('files', f));
        form.append('key', await photoKey(product.photos.flatMap((x) => of(x.index).of?.map((y) => y.photo.file) || [of(x.index).file])));
        form.append('check', JSON.stringify(product.photos.flatMap((x, i) => {
          const problems = [...problemsOf(of(x.index)), ...(of(x.index).byAI || []).map((w) => `${DONE_BY_AI[w]} by AI`)];
          return problems.length ? [`Photo ${i + 1} (${ANGLE[x.angle]}): ${problems.join(', ')}`] : [];
        })));
        const r = await api.upload('/ai/studio/draft', form);
        saved = { id: r.product.id, sku: r.product.sku, name: r.product.name, photos: r.product.images.length, existing: r.existing, draft: r.product.is_draft };
        setProduct(product.id, { saved: { ...saved } });
      }
      for (let i = saved.photos; i < files.length; i++) {
        setProduct(product.id, { step: `Saving photo ${i + 1} of ${files.length}` });
        const form = new FormData();
        form.append('files', files[i]);
        form.append('angles', JSON.stringify([product.photos[i].angle]));
        const { product: now } = await api.upload(`/products/${saved.id}/images`, form);
        saved.photos = i + 1;
        saved.images = { ...saved.images, [product.photos[i].index]: now.images.at(-1).id };
        setProduct(product.id, { saved: { ...saved } });
      }
      setProduct(product.id, { state: 'done' });
      return null;
    } catch (e) {
      setProduct(product.id, { state: 'failed', error: e.message });
      return e;
    }
  };

  const place = (p, patch) => change(p.id, { state: 'waiting', arrange: { ...(p.arrange || { turn: 0, level: false, gap: true, scale: 1 }), ...patch }, ai: null, byAI: null, fix: [...(p.fix || []).filter((f) => f.what !== 'turn' || !('turn' in patch)), ...(p.byAI || []).filter((w) => w !== 'flow').map((what) => ({ what, where: 'both' }))] });

  const finished = async () => { do await pause(200); while (list.current.some((p) => p.state === 'waiting' || p.state === 'working')); };

  /** The photos of one pair show the shoes equally large. */
  const evenOut = async (products, only) => {
    for (const g of products) {
      const same = g.photos.filter((x) => ONE_SIZE.includes(x.angle)).map((x) => list.current.find((p) => p.id === x.index)).filter((p) => p.area && !p.byAI && !p.of);
      sameSize(same.map((p) => p.area)).forEach((scale, i) => { if (scale < 1 && (!only || same[i].id === only)) place(same[i], { scale }); });
    }
    await finished();
  };

  /** The AI puts one photo right; its picture waits for the owner's yes. */
  const fixWithAI = async (p, what = forAI(p)) => {
    change(p.id, { ai: { state: 'working', what } });
    try {
      const r = await askForPicture({ picture: p.after, at: p.at, what });
      if (r.credits) setCredits(r.credits);
      change(p.id, { ai: { state: 'ready', what, ...r, url: URL.createObjectURL(r.picture) } });
      return null;
    } catch (e) {
      change(p.id, { ai: { state: 'failed', error: e.message } });
      return e;
    }
  };
  const fixAll = async (wrong) => {
    const queue = [...wrong];
    let stop = null;
    await Promise.all([0, 1, 2].map(async () => { while (queue.length && !stop) { const e = await fixWithAI(queue.shift()); if (e?.status === 429) stop = e; } }));
    if (stop) toast(stop.message, 'err');
  };
  /** The picture also takes the place of the photo that is already in the draft. */
  const accept = async (p) => {
    const g = inDraft(p.id);
    if (!g) { acceptAI(p); return; }
    try {
      const at = `/products/${g.saved.id}/images`;
      const old = g.saved.images[p.id];
      const { angle } = g.photos.find((x) => x.index === p.id);
      const form = new FormData();
      form.append('files', new File([await final(p.ai.picture)], `${angle}.jpg`, { type: 'image/jpeg' }));
      form.append('angles', JSON.stringify([angle]));
      const { images } = (await api.upload(at, form)).product;
      const made = images.at(-1).id;
      setProduct(g.id, { saved: { ...g.saved, images: { ...g.saved.images, [p.id]: made } } });
      if (images[0].id === old) await api.post(`${at}/${made}/primary`, {});
      await api.del(`${at}/${old}`);
      toast('Photo changed in the draft too');
      acceptAI(p);
    } catch (e) {
      toast(`The draft could not be changed completely: ${e.message}. Look at its photos in the inventory.`, 'err');
    }
  };
  const acceptAI = (p) => {
    change(p.id, {
      after: p.ai.picture, afterUrl: p.ai.url, thumb: p.ai.thumb, thumbUrl: URL.createObjectURL(p.ai.thumb), byAI: [...new Set([...(p.byAI || []), ...p.ai.what])], ai: null,
      fix: p.fix.filter((f) => !p.ai.what.includes(f.what)), problems: p.problems.filter((x) => !p.ai.what.includes(x)),
    });
    setOpen(photos.find((x) => x.id !== p.id && x.ai?.state === 'ready')?.id ?? null);
  };

  /** The owner took the photo and the wording to Google Flow; its picture is compared with the real one and waits for a yes. */
  const openFlow = async (p, view) => {
    let copied = true;
    await navigator.clipboard.writeText(flowPrompt(view, forAI(p))).catch(() => { copied = false; });
    save(p.after, `flow-${name(p)}`);
    window.open(FLOW_URL, '_blank', 'noopener');
    toast(copied ? 'Photo saved and wording copied. Add both in Flow.' : 'Photo saved, but the wording could not be copied. Copy it below.', copied ? undefined : 'err');
  };
  const backFromFlow = async (p, file) => {
    if (!file) return;
    const repairs = forAI(p);
    change(p.id, { ai: { state: 'working', flow: true } });
    try {
      const r = await takeFlowPicture(file, p.after, repairs);
      change(p.id, { ai: { state: 'ready', flow: true, what: ['flow', ...repairs], ...r, url: URL.createObjectURL(r.picture) } });
    } catch (e) {
      change(p.id, { ai: { state: 'failed', flow: true, error: e.message } });
    }
  };

  const setPhotoView = (index, view) => setGroups((g) => ({ ...g, products: g.products.map((x) => ({ ...x, photos: x.photos.map((y) => (y.index === index ? setView(y, view) : y)) })) }));
  /** A view that was still missing: made like the others and put with its pair. */
  const addView = async (g, view, file) => {
    if (!file) return;
    if (list.current.length >= MAX) { toast(`${MAX} photos at a time: do this pair in the next round.`, 'err'); return; }
    const id = nextId.current++;
    setRunning(true);
    try {
      setPhotos((all) => [...all, { id, ...FRESH, file }]);
      await finished();
      const made = list.current.find((p) => p.id === id);
      if (made.state === 'failed') { setOpen((o) => (o === id ? null : o)); setPhotos((all) => all.filter((p) => p.id !== id)); throw new Error(made.error); }
      const photo = setView({ index: id, problem: 'none' }, view);
      setProduct(g.id, { state: 'waiting', photos: [...g.photos, photo] });
      await evenOut([{ photos: [...g.photos, photo] }], id);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setRunning(false);
    }
  };

  const makeAll = async (products) => {
    for (const p of products) {
      const err = await makeDraft(p);
      if (err?.status === 429) { toast('The AI limit is used up for now. Finished drafts are saved: press “Make draft” later for the rest.', 'err'); return; }
      await pause(500);
    }
  };

  /** drafts: also save them in the inventory. */
  const sort = async (drafts = autoDraft) => {
    if (making.current) return;
    making.current = true;
    setRunning(true);
    setSorting('The AI is sorting the photos into pairs…');
    try {
      const form = new FormData();
      const used = list.current.filter((p) => p.state === 'done');
      used.forEach((p) => form.append('files', p.thumb, `${p.id}.jpg`));
      const r = await api.upload('/ai/studio/groups', form);
      const products = r.products.map((g, i) => ({ ...g, id: i + 1, state: 'waiting', photos: g.photos.map((x) => ({ ...x, index: used[x.index].id })) }));
      const problem = new Map(products.flatMap((g) => g.photos.map((x) => [x.index, x.problem])));
      setPhotos((all) => all.map((p) => (problem.get(p.id) && problem.get(p.id) !== 'none' ? { ...p, problems: [...p.problems, problem.get(p.id)] } : p)));
      if (joining) products.forEach((g, i) => { products[i] = joinGroup(g); });
      setGroups({ products, left: r.left.map((i) => used[i].id) });
      setSorting('Making the shoes equally large in the photos of each pair…');
      await evenOut(products);
      setSorting('');
      const toFix = (x) => { const p = list.current.find((y) => y.id === x.index); return p.fix?.length || forAI(p).length; };
      if (drafts) await makeAll(sorted.current.products.filter((p) => p.sure && !p.photos.some((x) => x.problem === 'not_a_shoe' || toFix(x))));
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setSorting('');
      setRunning(false);
      making.current = false;
    }
  };

  // Everything is finished and the owner wants drafts: go on without another click.
  // Two photos of the same view may be the two shoes of a pair: only the sorting tells.
  const singles = joining && done.some((p, i) => p.checked && kindOf(p.angle) && done.findIndex((x) => kindOf(x.angle) === kindOf(p.angle)) < i);
  const ready = (autoDraft || singles) && !groups && !working && !unchecked && done.length > 0 && !failed.length;
  useEffect(() => { if (ready) sort(); }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const percent = photos.length ? Math.round(((done.length + failed.length) / photos.length) * 100) : 0;
  const left = photos.filter((p) => p.state === 'waiting' || p.state === 'working').length;
  const minutes = pace && left ? Math.ceil((pace * left) / 60) : null;
  const lost = photos.filter(isLost).length;
  const taken = photos.filter((p) => p.own || p.state === 'failed').length;
  const flagged = done.filter((p) => problemsOf(p).length).length;
  const wrong = done.filter((p) => forAI(p).length && !p.ai);
  const answers = photos.filter((p) => p.ai?.state === 'ready');
  const locked = (id) => !!groups?.products.some((g) => (g.saved || g.state === 'working') && g.photos.some((x) => x.index === id));
  const inDraft = (id) => groups?.products.find((g) => g.state !== 'working' && g.saved?.images?.[id]);
  const drafts = groups?.products.filter((p) => p.state === 'done').length;

  return (
    <>
      <PageHead title="Studio photos" sub="Your phone photos in a dark studio, under a spotlight. Marks, creases and colour of the shoe stay as they are.">
        {done.length > 0 && <button className="btn primary" disabled={working || saving} onClick={download}>{saving ? <span className="spinner" /> : <Download size={16} />} Download {done.length} photo{done.length > 1 ? 's' : ''}</button>}
        {photos.length > 0 && <button className="btn" disabled={busy} onClick={clear}>Start again</button>}
      </PageHead>

      <div className="card studio-add">
        <label className={`dropzone ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); if (!groups) add(e.dataTransfer.files); }}>
          <ImagePlus size={28} aria-hidden="true" />
          <strong>{photos.length ? 'Add more photos' : `Choose up to ${MAX} photos`}</strong>
          <span className="small muted">Both shoes together or one by one, no hand, whole shoes in the picture. A dark cloth works best.</span>
          <input type="file" accept="image/*" multiple disabled={!!groups || photos.length >= MAX} onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        </label>
        <Switch checked={autoDraft} onChange={setAutoDraft} label="Make products from them, as drafts in the inventory" />
        <Switch checked={joining} onChange={chooseJoining} label="Left and right shoe photographed one by one: put both in one photo" />
        <Switch checked={logo} onChange={chooseLogo} label="REVIVE logo in the top right corner of every photo" />
        <p className="small muted">Crooked photos are made straight, and the AI tells you about loose laces, tags or dirt. Then it sorts the photos into pairs and writes the listing. Drafts are never live: you add price and size, then publish.</p>
      </div>

      {photos.length > 0 && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong role="status">{done.length} of {photos.length} ready{failed.length ? `, ${failed.length} not made` : ''}</strong>
            <span className="small muted">
              {taken < photos.length ? `Taking in the photos: ${taken} of ${photos.length}. Do not leave this page yet.` : loading !== null ? `Loading the studio, only the first time: ${Math.round(loading * 100)}%` : minutes ? `About ${minutes} min left. Keep this page open.` : working ? 'Keep this page open.' : unchecked ? 'The AI is looking at the photos closely…' : flagged ? `${flagged} to check` : ''}
            </span>
          </div>
          <div className="studio-bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Photos made"><i style={{ transform: `scaleX(${percent / 100})` }} /></div>
          {failed.length > 0 && !working && !groups && (
            <div className="alert err">
              {failed.length} photo{failed.length > 1 ? 's' : ''} could not be made. Take {failed.length > 1 ? 'them' : 'it'} again with “Replace”, or go on without {failed.length > 1 ? 'them' : 'it'}.
              {lost > 1 && <> <label className="btn sm">Choose these {lost} again<input type="file" accept="image/*" multiple hidden onChange={(e) => { chooseAgain(e.target.files); e.target.value = ''; }} /></label></>}
              {autoDraft && done.length > 0 && <> <button className="btn sm" onClick={() => sort(true)}>Make drafts without {failed.length > 1 ? 'them' : 'it'}</button></>}
            </div>
          )}
          {noCheck && <div className="alert warn">{noCheck}</div>}
          {(wrong.length > 0 || fixing || answers.length > 0) && !working && (
            <div className="studio-ai">
              <div>
                <strong><Sparkles size={15} aria-hidden="true" /> {answers.length ? `${answers.length} AI picture${answers.length > 1 ? 's' : ''} to look at` : fixing ? 'The AI is putting the photos right. About half a minute each.' : `The AI can put ${wrong.length} photo${wrong.length > 1 ? 's' : ''} right`}</strong>
                <p className="small muted">Google’s Nano Banana ties the laces or removes a tag or hand. Only that place is taken from its picture, and you say yes first.{credits && ` ${credits.left} of ${credits.of} free AI credits left, about ${Math.floor(credits.left / 5)} photos.`}</p>
              </div>
              {answers.length > 0 ? <button className="btn primary" onClick={() => setOpen(answers[0].id)}>Look at {answers.length > 1 ? 'them' : 'it'}</button>
                : <button className="btn primary" disabled={editing || !!sorting} onClick={() => fixAll(wrong.filter((p) => !locked(p.id)))}>{editing ? <span className="spinner" /> : `Fix ${wrong.length > 1 ? `all ${wrong.length}` : 'it'} with AI`}</button>}
            </div>
          )}
          {!autoDraft && !working && !groups && done.length > 0 && <button className="btn" onClick={() => sort(true)} disabled={!!sorting || unchecked}>Make drafts from these photos</button>}
          {sorting && <div className="row small"><span className="spinner" /> {sorting}</div>}
          {autoDraft && !working && !unchecked && !groups && !sorting && !failed.length && done.length > 0 && <button className="btn sm" onClick={() => sort()}>Sort into pairs again</button>}
          <div className="studio-grid">
            {photos.map((p, i) => {
              const problems = problemsOf(p);
              return (
                <figure key={p.id} className={p.state === 'failed' || problems.length ? 'bad' : ''}>
                  <button type="button" onClick={() => setOpen(p.id)} aria-label={`Photo ${i + 1}: compare before and after`}>
                    <img src={p.thumbUrl || p.before} alt="" className={p.state === 'done' ? '' : 'raw'} loading="lazy"
                      onError={(e) => { e.target.style.visibility = 'hidden'; }} onLoad={(e) => { e.target.style.visibility = ''; }} />
                    {(p.state === 'working' || p.ai?.state === 'working') && <span className="spinner" />}
                  </button>
                  <figcaption>
                    <span className="mono">{i + 1}</span>
                    {p.state === 'waiting' ? 'Waiting' : p.state === 'working' ? 'Working' : p.state === 'failed' ? p.error : p.ai?.state === 'ready' ? 'AI picture ready: look at it' : problems.length ? `Check: ${problems.join(', ')}` : p.byAI ? `Ready, ${p.byAI.map((w) => DONE_BY_AI[w]).join(', ')} by AI` : p.of ? 'Ready, left and right joined' : 'Ready'}
                    {p.ai?.state === 'failed' && <span className="err"> {p.ai.error}</span>}
                    {!working && !sorting && !locked(p.id) && p.ai?.state !== 'working' && (p.state === 'failed' || problems.length > 0) && (
                      <span className="row">
                        <label className="btn sm">Replace<input type="file" accept="image/*" hidden onChange={(e) => replace(p.id, e.target.files[0])} /></label>
                        {p.ai?.state === 'failed' && forAI(p).length > 0 && <button className="btn sm" onClick={() => fixWithAI(p)}>AI again</button>}
                        {p.state === 'failed' && <button className="btn sm" onClick={() => change(p.id, { state: 'waiting' })}>Try again</button>}
                      </span>
                    )}
                  </figcaption>
                </figure>
              );
            })}
          </div>
        </div>
      )}

      {groups && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong role="status">{drafts} of {groups.products.length} drafts in the inventory</strong>
            {drafts > 0 && <Link className="btn sm" to="/products/drafts">Open drafts</Link>}
          </div>
          {groups.products.map((g) => (
            <Product key={g.id} g={g} photos={photos} groups={groups} busy={busy} onMake={() => makeDraft(g)} onView={setPhotoView} onAdd={(view, file) => addView(g, view, file)} onMove={(index, to) => setGroups((all) => movePhoto(all, index, to))} />
          ))}
          {groups.left.length > 0 && (
            <div className="studio-product">
              <strong>In no product</strong>
              <p className="small muted">The AI could not place these. Put them in a product, or leave them.</p>
              <Strip items={groups.left.map((index) => ({ index }))} photos={photos} groups={groups} onMove={(index, to) => setGroups((all) => movePhoto(all, index, to))} />
            </div>
          )}
        </div>
      )}

      {open !== null && <Compare photo={photos.find((p) => p.id === open)} n={photos.findIndex((p) => p.id === open) + 1} onClose={() => setOpen(null)}
        onPlace={working || sorting || locked(open) ? null : place} onUse={accept} canFlow={!working && !sorting && (!locked(open) || !!inDraft(open))} logo={logo} view={viewOf(groups?.products.flatMap((g) => g.photos).find((x) => x.index === open) || { angle: photos.find((p) => p.id === open)?.angle })} what={forAI(photos.find((p) => p.id === open))} onOpenFlow={openFlow} onFlow={backFromFlow} onFix={(p) => { setOpen(null); fixWithAI(p, [...new Set(['laces', ...forAI(p)])]); }} onRefuse={(p) => change(p.id, { ai: null })}
        partners={working || sorting || running || locked(open) ? [] : partners(photos.find((p) => p.id === open)).map((p) => [p.id, photos.indexOf(p) + 1, p.thumbUrl])} onJoin={joinByHand} onApart={takeApart} />}
    </>
  );
}

function Product({ g, photos, groups, busy, onMake, onMove, onView, onAdd }) {
  const { have, missing } = sevenViews(g.photos);
  const locked = !!g.saved || g.state === 'working';
  return (
    <div className="studio-product">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <div style={{ minWidth: 0 }}>
          <strong>{g.saved?.name || `Product ${g.id}`}</strong>
          <div className="small muted">{g.saved ? <span className="mono">{g.saved.sku}</span> : g.looks}</div>
        </div>
        {g.state === 'done' ? <Badge tone={g.saved.existing ? 'gray' : 'good'} plain>{g.saved.existing ? (g.saved.draft ? 'Was already a draft' : 'Already in the inventory') : 'Draft saved'}</Badge>
          : g.state === 'working' ? <span className="row small"><span className="spinner" /> {g.step}</span>
            : <button className="btn sm primary" disabled={busy} onClick={onMake}>{g.saved ? 'Finish draft' : 'Make draft'}</button>}
      </div>
      {g.error && <div className="alert err">{g.error}</div>}
      {g.state === 'waiting' && !g.saved && !busy && g.photos.some((x) => photos.find((p) => p.id === x.index).fix?.length > 0) && <p className="small">Some photos have something to put right first: let the AI do it, replace them above, or press Make draft to use them as they are.</p>}
      {!g.sure && !g.saved && g.state === 'waiting' && <p className="small">The AI is not sure these belong together. Check the photos, then press Make draft.</p>}
      <Strip items={g.photos} photos={photos} groups={groups} current={g.id} onMove={locked ? null : onMove} onView={locked ? null : onView} />
      {missing.length > 0 ? (
        <details className="studio-views">
          <summary className="small">{have.length} of 7 views. Not photographed: {missing.map((v) => v.name.toLowerCase()).join(', ')}</summary>
          <p className="small muted">A view without a real photo is never made up. Take it and add it here.</p>
          <ul>
            {missing.map((v) => (
              <li key={v.key}>
                <span className="small"><strong>{v.name}</strong> {v.take}</span>
                {!busy && g.state !== 'working' && <label className="btn sm">Add photo<input type="file" accept="image/*" hidden onChange={(e) => onAdd(v.key, e.target.files[0])} /></label>}
              </li>
            ))}
          </ul>
        </details>
      ) : <p className="small studio-views">All 7 views are there.</p>}
    </div>
  );
}

/** The photos of one product; each can be moved to another one until the draft is made. */
function Strip({ items, photos, groups, current = '', onMove, onView }) {
  return (
    <div className="studio-strip">
      {items.map((x) => {
        const n = photos.findIndex((p) => p.id === x.index) + 1;
        return (
          <div key={x.index}>
            <img src={photos[n - 1].thumbUrl} alt="" loading="lazy" />
            {onView ? (
              <select className="select" aria-label={`View of photo ${n}`} value={viewOf(x)} onChange={(e) => onView(x.index, e.target.value)}>
                {VIEW_OPTIONS.map(([value, label]) => <option key={value} value={value}>{n} {label}</option>)}
              </select>
            ) : <span className="small">{n}{x.angle ? ` ${VIEWS.find((v) => v.key === viewOf(x))?.name || ANGLE[x.angle]}` : ''}</span>}
            {onMove && (
              <select className="select" aria-label={`Product of photo ${n}`} value={current} onChange={(e) => onMove(x.index, e.target.value === '' ? null : e.target.value === 'new' ? 'new' : Number(e.target.value))}>
                <option value="">No product</option>
                {groups.products.filter((p) => p.id === current || (!p.saved && p.state !== 'working')).map((p) => <option key={p.id} value={p.id}>Product {p.id}</option>)}
                <option value="new">New product</option>
              </select>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Compare({ photo, n, logo, canFlow, view, what, onClose, onPlace, onUse, onFix, onRefuse, onOpenFlow, onFlow, partners, onJoin, onApart }) {
  const [inFlow, setInFlow] = useState(false);
  const ready = photo.ai?.state === 'ready';
  const flow = !!photo.ai?.flow;
  const own = madeInFlow(photo);
  const still = photo.state === 'done' && photo.ai?.state !== 'working';
  const mark = logo && <img className="studio-logo" src={LOGO.src} style={LOGO.style} alt="" />;
  return (
    <Modal title={ready ? `Photo ${n}: use the ${flow ? 'Flow' : 'AI'} picture?` : `Photo ${n}`} onClose={onClose} wide>
      <div className="studio-compare">
        {!ready && !photo.of && <figure><img src={photo.before} alt="Your photo" /><figcaption>Your photo</figcaption></figure>}
        {!ready && photo.of && <figure className="studio-two">{photo.of.map((x, i) => <img key={x.photo.id} src={x.photo.before} alt={`Your photo ${i + 1}`} />)}<figcaption>Your two photos</figcaption></figure>}
        {photo.afterUrl && <figure><span className="studio-pic"><img src={photo.afterUrl} alt="Studio photo" />{mark}</span><figcaption>{ready ? (flow ? 'The real shoes' : 'Without AI') : own ? 'From Google Flow' : 'Studio photo'}</figcaption></figure>}
        {ready && <figure><span className="studio-pic"><img src={photo.ai.url} alt={flow ? 'Picture from Google Flow' : 'Picture from the AI'} />{mark}</span><figcaption>{flow ? 'From Google Flow' : 'With AI'}</figcaption></figure>}
      </div>
      {ready && flow && <FlowAnswer photo={photo} onUse={onUse} onClose={onClose} onRefuse={onRefuse} />}
      {ready && !flow && (
        <>
          <p className="small">Look at the laces, the logo and the marks. Use it only when it shows the shoe as it really is.</p>
          <div className="row wrap">
            <button className="btn primary" onClick={() => onUse(photo)}>Use the AI picture</button>
            <button className="btn" onClick={() => { onRefuse(photo); onClose(); }}>Keep it without AI</button>
          </div>
        </>
      )}
      {!ready && still && onPlace && own && <div className="row wrap"><button className="btn" onClick={() => onPlace(photo, {})}>Back to my own photo</button></div>}
      {!ready && still && !own && (onPlace || canFlow) && (
        <div className="row wrap">
          {onPlace && photo.of && <><button className="btn" onClick={() => onPlace(photo, { swap: !photo.arrange.swap })}><ArrowLeftRight size={16} aria-hidden="true" /> {kindOf(photo.angle) === 'side' ? 'Swap front and back' : 'Swap left and right'}</button>
          {['sole', 'top'].includes(photo.angle) && <button className="btn" onClick={() => onPlace(photo, { over: !photo.arrange.over })}><RotateCw size={16} aria-hidden="true" /> Upside down</button>}
          <button className="btn" onClick={() => onApart(photo)}>Two photos again</button></>}
          {onPlace && !photo.of && <><button className="btn" onClick={() => onPlace(photo, { turn: ((photo.arrange?.turn || 0) + 90) % 360 })}><RotateCw size={16} aria-hidden="true" /> Turn</button>
          <button className="btn" onClick={() => onPlace(photo, { turn: 0, level: false, gap: false, scale: 1 })}>As I took it</button></>}
          {onPlace && <button className="btn" onClick={() => onFix(photo)}><Sparkles size={16} aria-hidden="true" /> Tie the laces with AI</button>}
          {canFlow && <button className="btn" aria-expanded={inFlow} onClick={() => setInFlow(!inFlow)}><ExternalLink size={16} aria-hidden="true" /> Make it in Google Flow</button>}
        </div>
      )}
      {!ready && still && partners.length > 0 && (
        <div className="studio-join">
          <span className="small">Only one shoe here? Choose the photo of the other one, and both come into one picture.</span>
          <div className="row wrap">{partners.map(([id, number, src]) => <button key={id} type="button" onClick={() => onJoin(photo, id)} aria-label={`Join with photo ${number}`}><img src={src} alt="" /><span className="small">{number}</span></button>)}</div>
        </div>
      )}
      {!ready && still && canFlow && !own && (inFlow || flow) && <FlowSteps photo={photo} known={view} what={what} onOpen={onOpenFlow} onBack={onFlow} />}
      {photo.ai?.state === 'working' && flow && <div className="row small"><span className="spinner" /> Comparing the shoes with your photo…</div>}
      {photo.state === 'working' && <div className="row small"><span className="spinner" /> Placing the shoes anew…</div>}
    </Modal>
  );
}

/** Google Flow has no connection for us, so its steps are done by hand; this page prepares them and takes the picture back. */
function FlowSteps({ photo, known, what, onOpen, onBack }) {
  const [view, setChosen] = useState(flowPrompt(known, []) ? known : 'pair');
  const text = flowPrompt(view, what);
  return (
    <div className="studio-flow">
      <label className="small" htmlFor="flow-view">What this photo shows</label>
      <select id="flow-view" className="select" value={view} onChange={(e) => setChosen(e.target.value)}>
        {VIEW_OPTIONS.filter(([key]) => flowPrompt(key, [])).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <ol>
        <li><button className="btn primary" onClick={() => onOpen(photo, view)}><ExternalLink size={16} aria-hidden="true" /> Open Flow with this photo</button><span className="small muted">Saves the photo, copies the wording and opens Flow. You sign in there yourself.</span></li>
        <li><span className="small">In Flow: add the photo, paste the wording, choose Nano Banana and the shape 4:5 or 3:4. Then download the picture.</span></li>
        <li><label className="btn">Bring the picture back<input type="file" accept="image/*" hidden onChange={(e) => { onBack(photo, e.target.files[0]); e.target.value = ''; }} /></label><span className="small muted">Keep this page open meanwhile. The logo is added here, never by Flow.</span></li>
      </ol>
      {photo.ai?.state === 'failed' && <div className="alert err">{photo.ai.error}</div>}
      <details><summary className="small">Show the wording</summary><textarea className="textarea" readOnly rows={8} value={text} onFocus={(e) => e.target.select()} aria-label="Wording for Flow" /></details>
    </div>
  );
}

function FlowAnswer({ photo, onUse, onClose, onRefuse }) {
  const [busy, setBusy] = useState(false);
  const { differences = [], same_pair: same, unchecked } = photo.ai;
  const good = !unchecked && same && !differences.length;
  const use = <button className={`btn ${good ? 'primary' : ''}`} disabled={busy} onClick={async () => { setBusy(true); await onUse(photo); setBusy(false); }}>{good ? 'Use the Flow picture' : 'I compared them: use the Flow picture'}</button>;
  const keep = <button className={`btn ${good ? '' : 'primary'}`} onClick={() => { onRefuse(photo); onClose(); }}>Keep my photo</button>;
  return (
    <>
      {unchecked ? <div className="alert warn">The AI could not compare the shoes: {unchecked}. Compare every mark, the logos and the soles yourself.</div>
        : good ? <p className="small">The AI sees no change on the shoes. It can miss small marks, so look at the wear, the logos and the soles yourself.</p>
          : <div className="alert err">Flow changed the shoes{differences.length ? <>:<ul>{differences.map((d) => <li key={d}>{d}</li>)}</ul></> : ' or shows another pair.'} A customer would get something else than the picture shows.</div>}
      <div className="row wrap">{good ? <>{use}{keep}</> : <>{keep}{use}</>}</div>
    </>
  );
}
