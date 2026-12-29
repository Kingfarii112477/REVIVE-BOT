import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { compressImage, thumb } from '../lib/media.js';
import { ErrorBox, Modal, Skeleton, useToast } from './ui.jsx';

/** One photo as a JPEG file every app accepts. */
async function photoFile(photo, n) {
  const res = await fetch(`/api/products/${photo.product_id}/images/${photo.id}/file`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('Photo could not be loaded');
  const blob = await res.blob();
  return compressImage(new File([blob], `${photo.sku}-${n}.jpg`, { type: blob.type }));
}

/** One product with all its details, or a short list of several in messages of up to ten photos. */
async function content(products) {
  if (products.length > 1) return api.get(`/inventory/share?ids=${products.map((p) => p.id).join(',')}`);
  const [p] = products;
  const d = await api.get(`/products/${p.id}/share`);
  return { notes: d.notes, groups: [{ text: d.text, photos: d.photos.map((x) => ({ ...x, product_id: p.id, sku: p.sku })) }] };
}

/**
 * Share products with their photos, prices and details. products: [{ id, sku, name }]; for several only the id is needed.
 * The photos are loaded as soon as the window opens: a phone only opens its share menu directly after the tap.
 */
export function ShareProducts({ products, onClose }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [step, setStep] = useState(0); // which message
  const [texts, setTexts] = useState([]);
  const [files, setFiles] = useState({}); // photo id → File, or 'failed'
  const [off, setOff] = useState(new Set());
  const several = products.length > 1;
  const key = products.map((p) => p.id).join();

  useEffect(() => {
    let open = true;
    content(products).then((d) => {
      if (!open) return;
      setData(d);
      setTexts(d.groups.map((g) => g.text));
      const waiting = d.groups.flatMap((g) => g.photos).map((photo, i) => [photo, i + 1]);
      const load = async () => {
        while (open && waiting.length) {
          const [photo, n] = waiting.shift();
          const file = await photoFile(photo, n).catch(() => 'failed');
          if (open) setFiles((f) => ({ ...f, [photo.id]: file }));
        }
      };
      for (let i = 0; i < 5; i++) load(); // a few at a time, the first message first
    }).catch((e) => open && setError(e));
    return () => { open = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const group = data?.groups[step];
  const last = !data || step === data.groups.length - 1;
  const text = texts[step] || '';
  const setText = (v) => setTexts((l) => l.map((x, i) => (i === step ? v : x)));
  const chosen = (group?.photos || []).filter((x) => !off.has(x.id));
  const ready = useMemo(() => chosen.map((x) => files[x.id]).filter((x) => x instanceof File), [data, step, off, files]);
  const loading = chosen.some((x) => !files[x.id]);
  const failed = chosen.filter((x) => files[x.id] === 'failed').length;
  const payload = ready.length ? { files: ready, text } : { text };
  const canShare = Boolean(navigator.share) && (!ready.length || Boolean(navigator.canShare?.(payload)));

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Text copied');
    } catch {
      toast('Copy failed: select the text and copy it yourself', 'err');
    }
  };
  const share = async () => {
    navigator.clipboard?.writeText(text).catch(() => {}); // for apps that take only the photos
    try {
      await navigator.share(payload);
      if (last) onClose();
      else setStep(step + 1);
    } catch (e) {
      if (e.name !== 'AbortError') toast('The share menu did not open. Copy the text and download the photos instead.', 'err');
    }
  };
  const download = async () => {
    for (const file of ready) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      await new Promise((r) => setTimeout(r, 300)); // browsers skip downloads that start at the same moment
    }
  };

  return (
    <Modal title={several ? `Share ${products.length} pairs` : `Share ${products[0].name}`} onClose={onClose} footer={data && (
      <>
        <button className="btn" onClick={copy}>Copy text</button>
        {ready.length > 0 && <button className="btn" disabled={loading} onClick={download}>Download photos</button>}
        {canShare
          ? <button className="btn primary" disabled={loading || !text.trim()} onClick={share}>{loading ? 'Loading photos…' : data.groups.length > 1 ? `↗ Share ${step + 1} of ${data.groups.length}` : '↗ Share'}</button>
          : <a className="btn primary" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">WhatsApp (text only)</a>}
      </>
    )}>
      <ErrorBox error={error} />
      {!data ? !error && <Skeleton rows={4} /> : (
        <div className="stack">
          {data.notes.map((n) => <div key={n} className="small" style={{ color: 'var(--warn)' }}>{n}</div>)}
          {data.groups.length > 1 && (
            <div className="spread wrap">
              <strong>Message {step + 1} of {data.groups.length}</strong>
              <div className="row">
                <button className="btn sm" disabled={!step} onClick={() => setStep(step - 1)}>Back</button>
                <button className="btn sm" disabled={last} onClick={() => setStep(step + 1)}>Next</button>
              </div>
              <span className="small muted">A phone sends at most 10 photos at a time. After the first message this window goes on to the next one.</span>
            </div>
          )}
          {group.photos.length > 0 && (
            <div>
              <div className="small muted" style={{ marginBottom: 6 }}>{chosen.length} of {group.photos.length} photos. Tap a photo to leave it out.</div>
              <div className="share-photos">
                {group.photos.map((x, i) => (
                  <button key={x.id} type="button" className={off.has(x.id) ? 'off' : ''} aria-pressed={!off.has(x.id)} aria-label={`Photo ${i + 1}${several ? `, ${x.sku}` : ''}`} title={x.sku}
                    onClick={() => setOff((s) => { const n = new Set(s); n.has(x.id) ? n.delete(x.id) : n.add(x.id); return n; })}>
                    <img src={thumb(x.url, 160)} alt="" />
                  </button>
                ))}
              </div>
              {failed > 0 && !loading && <div className="small" style={{ color: 'var(--warn)', marginTop: 6 }}>{failed} photo(s) could not be loaded and will not be shared.</div>}
            </div>
          )}
          <label className="stack" style={{ gap: 6 }}>
            <span className="small muted">Text (you can change it for this share)</span>
            <textarea className="textarea" rows={10} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="small muted">
            {canShare ? 'Share opens your phone\'s menu: choose WhatsApp, Instagram, Facebook or another app. The text is copied too: if an app takes only the photos, paste it there.'
              : 'This browser cannot send photos to other apps. Open the dashboard in Chrome on your phone, or copy the text and download the photos.'}
          </div>
        </div>
      )}
    </Modal>
  );
}
