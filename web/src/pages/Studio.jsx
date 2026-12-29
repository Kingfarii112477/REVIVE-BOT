import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, ImagePlus } from 'lucide-react';
import { api } from '../lib/api.js';
import { fitOneUpload } from '../lib/media.js';
import { movePhoto, photoKey } from '../lib/studio/groups.js';
import { zip } from '../lib/studio/zip.js';
import { Badge, Modal, PageHead, Switch, useToast } from '../components/ui.jsx';

const MAX = 100;
const PROBLEM = {
  cut: 'Shoe cut off at the edge', cut_off: 'Shoe cut off at the edge', far: 'Too far away or too small', unclear: 'Part of the shoe may be missing',
  hand: 'A hand is visible', one_shoe: 'Only one shoe', blurry: 'Blurry', not_a_shoe: 'Not a shoe',
};
const ANGLE = { pair: 'Pair', front: 'Front', side: 'Side', back: 'Back', top: 'Top', sole: 'Sole', inside: 'Inside', detail: 'Close-up', label: 'Label', box: 'Box', other: 'Photo' };
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Full loading of this page closes it off from other sites, which lets the browser use all processor cores (about 3 times faster). */
function useFastMode() {
  useEffect(() => {
    if (window.crossOriginIsolated || sessionStorage.getItem('studio-fast')) return;
    sessionStorage.setItem('studio-fast', '1');
    window.location.reload();
  }, []);
}

const problemsOf = (photo) => [...new Set((photo.problems || []).map((p) => PROBLEM[p]).filter(Boolean))];

export default function Studio() {
  useFastMode();
  const toast = useToast();
  const [photos, setPhotos] = useState([]); // { id, file, before, state: waiting|working|done|failed, after, thumb, problems, error }
  const [groups, setGroups] = useState(null); // { products: [{ id, photos, sure, state, name, error }], left }
  const [autoDraft, setAutoDraft] = useState(true);
  const [loading, setLoading] = useState(null);
  const [sorting, setSorting] = useState('');
  const [running, setRunning] = useState(false);
  const [pace, setPace] = useState(null);
  const [open, setOpen] = useState(null);
  const [over, setOver] = useState(false);
  const worker = useRef(null);
  const list = useRef(photos);
  list.current = photos;
  const nextId = useRef(0);
  const making = useRef(false);

  const change = useCallback((id, patch) => setPhotos((all) => all.map((p) => (p.id === id ? { ...p, ...patch } : p))), []);
  const setProduct = (id, patch) => setGroups((g) => ({ ...g, products: g.products.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));

  const done = photos.filter((p) => p.state === 'done');
  const failed = photos.filter((p) => p.state === 'failed');
  const working = photos.some((p) => p.state === 'waiting' || p.state === 'working');
  const busy = working || running || !!groups?.products.some((p) => p.state === 'working');

  // One photo at a time: phones do not have the memory for more.
  useEffect(() => {
    if (photos.some((p) => p.state === 'working')) return;
    const next = photos.find((p) => p.state === 'waiting');
    if (!next) return;
    if (!worker.current) worker.current = new Worker(new URL('../lib/studio/worker.js', import.meta.url), { type: 'module' });
    const w = worker.current;
    let started = null;
    const stop = (patch) => { setLoading(null); change(next.id, patch); };
    w.onmessage = ({ data }) => {
      if (data.type === 'loading') { setLoading(data.value); return; }
      if (data.type === 'started') { setLoading(null); started = performance.now(); return; }
      if (data.type === 'done') {
        if (started) setPace((v) => { const s = (performance.now() - started) / 1000; return v ? v * 0.7 + s * 0.3 : s; });
        stop({ state: 'done', after: data.picture, afterUrl: URL.createObjectURL(data.picture), thumb: data.thumb, thumbUrl: URL.createObjectURL(data.thumb), problems: data.problems });
        return;
      }
      stop({ state: 'failed', error: data.error });
      // Without the model no photo can work: stop here instead of failing one after the other.
      if (data.fatal) setPhotos((all) => all.map((p) => (p.state === 'waiting' ? { ...p, state: 'failed', error: data.error } : p)));
    };
    w.onerror = () => {
      w.terminate();
      worker.current = null;
      stop({ state: 'failed', error: 'The browser ran out of memory on this photo. Close other tabs and try again.' });
    };
    change(next.id, { state: 'working', error: null });
    w.postMessage({ id: next.id, file: next.file });
  }, [photos, change]);
  useEffect(() => () => worker.current?.terminate(), []);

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
    setPhotos((all) => [...all, ...chosen.slice(0, room).map((file) => ({ id: nextId.current++, file, before: URL.createObjectURL(file), state: 'waiting' }))]);
  };
  const replace = (id, file) => { if (file) change(id, { file, before: URL.createObjectURL(file), state: 'waiting', error: null }); };
  const clear = () => {
    photos.forEach((p) => [p.before, p.afterUrl, p.thumbUrl].forEach((u) => u && URL.revokeObjectURL(u)));
    setPhotos([]);
    setGroups(null);
    setPace(null);
  };

  const name = (p) => `${String(photos.indexOf(p) + 1).padStart(3, '0')}-${p.file.name.replace(/\.[^.]+$/, '')}.jpg`;
  const download = async () => {
    const files = [];
    for (const p of done) files.push({ name: name(p), data: new Uint8Array(await p.after.arrayBuffer()) });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(zip(files));
    a.download = `studio-photos-${files.length}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };

  /** The AI writes the listing, then every photo is added with its angle. A second try goes on where the first one stopped. */
  const makeDraft = async (product) => {
    const of = (id) => list.current.find((p) => p.id === id);
    setProduct(product.id, { state: 'working', error: null, step: 'Writing the listing' });
    try {
      const files = product.photos.map((x) => new File([of(x.index).after], `${x.angle}.jpg`, { type: 'image/jpeg' }));
      let saved = product.saved;
      if (!saved) {
        const form = new FormData();
        (await fitOneUpload(files.slice(0, 6), 2_500_000)).forEach((f) => form.append('files', f));
        form.append('key', await photoKey(product.photos.map((x) => of(x.index).file)));
        form.append('check', JSON.stringify(product.photos.flatMap((x, i) => {
          const problems = problemsOf(of(x.index));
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
        await api.upload(`/products/${saved.id}/images`, form);
        saved.photos = i + 1;
        setProduct(product.id, { saved: { ...saved } });
      }
      setProduct(product.id, { state: 'done' });
      return null;
    } catch (e) {
      setProduct(product.id, { state: 'failed', error: e.message });
      return e;
    }
  };

  const makeAll = async (products) => {
    for (const p of products) {
      const err = await makeDraft(p);
      if (err?.status === 429) { toast('The AI limit is used up for now. Finished drafts are saved: press “Make draft” later for the rest.', 'err'); return; }
      await pause(500);
    }
  };

  const sort = async () => {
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
      setGroups({ products, left: r.left.map((i) => used[i].id) });
      setSorting('');
      await makeAll(products.filter((p) => p.sure && !p.photos.some((x) => x.problem === 'not_a_shoe')));
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setSorting('');
      setRunning(false);
      making.current = false;
    }
  };

  // Everything is finished and the owner wants drafts: go on without another click.
  const ready = autoDraft && !groups && !working && done.length > 0 && !failed.length;
  useEffect(() => { if (ready) sort(); }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const percent = photos.length ? Math.round(((done.length + failed.length) / photos.length) * 100) : 0;
  const left = photos.filter((p) => p.state === 'waiting' || p.state === 'working').length;
  const minutes = pace && left ? Math.ceil((pace * left) / 60) : null;
  const flagged = done.filter((p) => problemsOf(p).length).length;
  const drafts = groups?.products.filter((p) => p.state === 'done').length;

  return (
    <>
      <PageHead title="Studio photos" sub="Your phone photos in a dark studio, under a spotlight. The shoe itself is never changed: marks, creases and colour stay as they are.">
        {done.length > 0 && <button className="btn primary" disabled={working} onClick={download}><Download size={16} /> Download {done.length} photo{done.length > 1 ? 's' : ''}</button>}
        {photos.length > 0 && <button className="btn" disabled={busy} onClick={clear}>Start again</button>}
      </PageHead>

      <div className="card studio-add">
        <label className={`dropzone ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); if (!groups) add(e.dataTransfer.files); }}>
          <ImagePlus size={28} aria-hidden="true" />
          <strong>{photos.length ? 'Add more photos' : `Choose up to ${MAX} photos`}</strong>
          <span className="small muted">Both shoes together, no hand, whole shoes in the picture. A dark cloth works best.</span>
          <input type="file" accept="image/*" multiple disabled={!!groups || photos.length >= MAX} onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        </label>
        <Switch checked={autoDraft} onChange={setAutoDraft} label="Make products from them, as drafts in the inventory" />
        <p className="small muted">The AI sorts the photos into pairs, names each angle and writes the listing. Drafts are never live: you add price and size, then publish.</p>
      </div>

      {photos.length > 0 && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong role="status">{done.length} of {photos.length} ready{failed.length ? `, ${failed.length} not made` : ''}</strong>
            <span className="small muted">
              {loading !== null ? `Loading the studio, only the first time: ${Math.round(loading * 100)}%` : minutes ? `About ${minutes} min left. Keep this page open.` : working ? 'Keep this page open.' : flagged ? `${flagged} to check` : ''}
            </span>
          </div>
          <div className="studio-bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Photos made"><i style={{ transform: `scaleX(${percent / 100})` }} /></div>
          {failed.length > 0 && !working && !groups && (
            <div className="alert err">
              {failed.length} photo{failed.length > 1 ? 's' : ''} could not be made. Take {failed.length > 1 ? 'them' : 'it'} again with “Replace”, or go on without {failed.length > 1 ? 'them' : 'it'}.
              {autoDraft && done.length > 0 && <> <button className="btn sm" onClick={() => sort()}>Make drafts without {failed.length > 1 ? 'them' : 'it'}</button></>}
            </div>
          )}
          {!autoDraft && !working && !groups && done.length > 0 && <button className="btn" onClick={() => sort()} disabled={!!sorting}>Make drafts from these photos</button>}
          {sorting && <div className="row small"><span className="spinner" /> {sorting}</div>}
          {autoDraft && !working && !groups && !sorting && !failed.length && done.length > 0 && <button className="btn sm" onClick={() => sort()}>Sort into pairs again</button>}
          <div className="studio-grid">
            {photos.map((p, i) => {
              const problems = problemsOf(p);
              return (
                <figure key={p.id} className={p.state === 'failed' || problems.length ? 'bad' : ''}>
                  <button type="button" onClick={() => setOpen(p.id)} aria-label={`Photo ${i + 1}: compare before and after`}>
                    <img src={p.thumbUrl || p.before} alt="" className={p.state === 'done' ? '' : 'raw'} loading="lazy" />
                    {p.state === 'working' && <span className="spinner" />}
                  </button>
                  <figcaption>
                    <span className="mono">{i + 1}</span>
                    {p.state === 'waiting' ? 'Waiting' : p.state === 'working' ? 'Working' : p.state === 'failed' ? p.error : problems.length ? `Check: ${problems.join(', ')}` : 'Ready'}
                    {!groups && !working && (p.state === 'failed' || problems.length > 0) && (
                      <span className="row">
                        <label className="btn sm">Replace<input type="file" accept="image/*" hidden onChange={(e) => replace(p.id, e.target.files[0])} /></label>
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
            <Product key={g.id} g={g} photos={photos} groups={groups} busy={busy} onMake={() => makeDraft(g)} onMove={(index, to) => setGroups((all) => movePhoto(all, index, to))} />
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

      {open !== null && <Compare photo={photos.find((p) => p.id === open)} n={photos.findIndex((p) => p.id === open) + 1} onClose={() => setOpen(null)} />}
    </>
  );
}

function Product({ g, photos, groups, busy, onMake, onMove }) {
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
      {!g.sure && !g.saved && g.state === 'waiting' && <p className="small">The AI is not sure these belong together. Check the photos, then press Make draft.</p>}
      <Strip items={g.photos} photos={photos} groups={groups} current={g.id} onMove={locked ? null : onMove} />
    </div>
  );
}

/** The photos of one product; each can be moved to another one until the draft is made. */
function Strip({ items, photos, groups, current = '', onMove }) {
  return (
    <div className="studio-strip">
      {items.map((x) => {
        const n = photos.findIndex((p) => p.id === x.index) + 1;
        return (
          <div key={x.index}>
            <img src={photos[n - 1].thumbUrl} alt="" loading="lazy" />
            <span className="small">{n}{x.angle ? ` ${ANGLE[x.angle]}` : ''}</span>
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

function Compare({ photo, n, onClose }) {
  return (
    <Modal title={`Photo ${n}`} onClose={onClose} wide>
      <div className="studio-compare">
        <figure><img src={photo.before} alt="Your photo" /><figcaption>Your photo</figcaption></figure>
        {photo.afterUrl && <figure><img src={photo.afterUrl} alt="Studio photo" /><figcaption>Studio photo</figcaption></figure>}
      </div>
    </Modal>
  );
}
