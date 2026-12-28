import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { compressImage, thumb } from '../lib/media.js';
import { ErrorBox, Modal, Skeleton, useToast } from './ui.jsx';

/** One photo as a JPEG file every app accepts. */
async function photoFile(product, photo, n) {
  const res = await fetch(`/api/products/${product.id}/images/${photo.id}/file`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('Photo could not be loaded');
  const blob = await res.blob();
  return compressImage(new File([blob], `${product.sku}-${n}.jpg`, { type: blob.type }));
}

/**
 * Share a product with its photos, price and description. The photos are loaded as soon as the window opens:
 * a phone only opens its share menu directly after the tap.
 */
export function ShareProduct({ product, onClose }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [text, setText] = useState('');
  const [files, setFiles] = useState({}); // photo id → File, or 'failed'
  const [off, setOff] = useState(new Set());

  useEffect(() => {
    let open = true;
    api.get(`/products/${product.id}/share`).then((d) => {
      if (!open) return;
      setData(d);
      setText(d.text);
      d.photos.forEach((photo, i) => photoFile(product, photo, i + 1).catch(() => 'failed')
        .then((file) => open && setFiles((f) => ({ ...f, [photo.id]: file }))));
    }).catch((e) => open && setError(e));
    return () => { open = false; };
  }, [product.id]);

  const chosen = (data?.photos || []).filter((x) => !off.has(x.id));
  const ready = useMemo(() => chosen.map((x) => files[x.id]).filter((x) => x instanceof File), [data, off, files]);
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
      onClose();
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
    <Modal title={`Share ${product.name}`} onClose={onClose} footer={data && (
      <>
        <button className="btn" onClick={copy}>Copy text</button>
        {ready.length > 0 && <button className="btn" disabled={loading} onClick={download}>Download photos</button>}
        {canShare
          ? <button className="btn primary" disabled={loading || !text.trim()} onClick={share}>{loading ? 'Loading photos…' : '↗ Share'}</button>
          : <a className="btn primary" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">WhatsApp (text only)</a>}
      </>
    )}>
      <ErrorBox error={error} />
      {!data ? !error && <Skeleton rows={4} /> : (
        <div className="stack">
          {data.notes.map((n) => <div key={n} className="small" style={{ color: 'var(--warn)' }}>{n}</div>)}
          {data.photos.length > 0 && (
            <div>
              <div className="small muted" style={{ marginBottom: 6 }}>{chosen.length} of {data.photos.length} photos. Tap a photo to leave it out.</div>
              <div className="share-photos">
                {data.photos.map((x, i) => (
                  <button key={x.id} type="button" className={off.has(x.id) ? 'off' : ''} aria-pressed={!off.has(x.id)} aria-label={`Photo ${i + 1}`}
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
