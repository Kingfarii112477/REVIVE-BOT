import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { useCan } from '../../lib/admin.js';
import { compressAll, uploadBatches, uploadProductVideo, VIDEO_STAGES } from '../../lib/media.js';
import { Field, Modal, Progress, useToast } from '../ui.jsx';

const BLANK = { name: '', brand: '', price: '', sizes: '', gender: 'men', color: '', condition_notes: '', description: '', quantity: '1' };
const MAX_PHOTOS = 10;

/** Photos, price and size on one screen: the pair is in the shop after one press. */
export function QuickAdd({ onClose }) {
  const toast = useToast();
  const pricing = useCan('pricing');
  const [f, setF] = useState(BLANK);
  const [photos, setPhotos] = useState([]);
  const [video, setVideo] = useState(null);
  const [step, setStep] = useState('');
  const [progress, setProgress] = useState(null);
  const saved = useRef(null); // the product, once it exists: trying again only sends what is missing
  const [savedSku, setSavedSku] = useState('');
  const previews = useMemo(() => photos.map((p) => URL.createObjectURL(p)), [photos]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);
  const upd = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const input = (k, props = {}) => <input className="input" value={f[k]} onChange={upd(k)} disabled={!!savedSku} {...props} />;
  const sizes = f.sizes.split(/[,\s]+/).filter(Boolean);
  const missing = !photos.length && !savedSku ? 'Add at least one photo' : f.name.trim().length < 2 ? 'Write the name' : pricing && !(Number(f.price) > 0) ? 'Write the price' : !sizes.length ? 'Write the size' : '';

  const submit = async () => {
    try {
      if (!saved.current) {
        setStep('Saving…');
        const text = (k) => f[k].trim() || null;
        saved.current = await api.post('/products', {
          name: f.name.trim(), brand: text('brand'), sizes, gender: f.gender || null, color: text('color'), condition_notes: text('condition_notes'), description: text('description'),
          quantity: Math.max(1, Number(f.quantity) || 1), is_retail: true, is_wholesale: false, active: true, ...(pricing ? { price: Number(f.price) } : {}),
        });
        setSavedSku(saved.current.sku);
      }
      const id = saved.current.id;
      let left = photos;
      while (left.length) {
        setStep(`Uploading photos (${left.length} left)…`);
        // One upload at a time, so a lost connection never repeats a photo that already arrived.
        const [batch] = uploadBatches(await compressAll(left));
        const form = new FormData();
        batch.forEach((x) => form.append('files', x));
        await api.upload(`/products/${id}/images`, form);
        left = left.slice(batch.length);
        setPhotos(left);
      }
      if (video) {
        setStep('Uploading video…');
        await uploadProductVideo(id, video, setProgress);
        setVideo(null);
      }
      toast(`${saved.current.sku} is ready. It is in the shop within about 2 minutes.`);
      onClose(true);
    } catch (e) {
      toast(saved.current ? `${saved.current.sku} is saved, but the upload stopped: ${e.message}. Press the button again to continue.` : e.message, 'err');
    } finally {
      setStep('');
      setProgress(null);
    }
  };
  const close = () => { if (!step) onClose(!!saved.current); };

  return (
    <Modal title="Add a pair to the shop" onClose={close}
      footer={<><span className="grow small muted">{step || missing}</span><button className="btn" disabled={!!step} onClick={close}>{savedSku ? 'Close' : 'Cancel'}</button>
        <button className="btn primary" disabled={!!step || !!missing} onClick={submit}>{step ? 'Working…' : savedSku ? 'Continue upload' : 'Add to the shop'}</button></>}>
      <div className="stack">
        {savedSku && <div className="alert info">Saved as {savedSku}. Only the uploads are left.</div>}
        <div className="img-grid">
          {previews.map((u, i) => (
            <div key={u} className="img-tile"><img src={u} alt={`Photo ${i + 1}`} />{i === 0 && !savedSku && <span className="badge b-blue plain" style={{ position: 'absolute', left: 6, top: 6 }}>Main</span>}
              <button className="btn sm danger" disabled={!!step} aria-label={`Remove photo ${i + 1}`} onClick={() => setPhotos(photos.filter((_, n) => n !== i))}>✕</button></div>
          ))}
          {photos.length < MAX_PHOTOS && (
            <label className={`shop-addphoto ${step ? 'disabled' : ''}`}><span className="big" aria-hidden="true">📷</span>Add photos
              <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple hidden disabled={!!step}
                onChange={(e) => { setPhotos([...photos, ...e.target.files].slice(0, MAX_PHOTOS)); e.target.value = ''; }} /></label>
          )}
        </div>
        <div className="form-grid">
          <Field label="Name *">{input('name', { maxLength: 200, placeholder: 'Nike Winflo 8' })}</Field>
          <Field label="Brand">{input('brand', { maxLength: 100, placeholder: 'Nike' })}</Field>
          {pricing ? <Field label="Price (PKR) *">{input('price', { type: 'number', min: 1, inputMode: 'numeric' })}</Field> : <Field label="Price"><p className="small muted">You cannot set prices. The shop shows “Price on WhatsApp” until the price is set.</p></Field>}
          <Field label="Size (EUR) *" hint="Several sizes: 41, 42">{input('sizes', { inputMode: 'text', placeholder: '42' })}</Field>
          <Field label="For"><select className="select" value={f.gender} disabled={!!savedSku} onChange={upd('gender')}><option value="men">Men</option><option value="women">Women</option><option value="unisex">Unisex</option><option value="kids">Kids</option></select></Field>
          <Field label="Pairs in stock">{input('quantity', { type: 'number', min: 1, inputMode: 'numeric' })}</Field>
          <Field label="Colour">{input('color', { maxLength: 100 })}</Field>
          <Field label="Condition" hint="Honest wear details">{input('condition_notes', { maxLength: 500 })}</Field>
          <Field label="Description" full><textarea className="textarea" rows={3} style={{ minHeight: 0 }} maxLength={700} disabled={!!savedSku} value={f.description} onChange={upd('description')} /></Field>
        </div>
        <div className="row wrap">
          <label className={`btn ${step ? 'disabled' : ''}`}>{video ? '🎥 Change video' : '🎥 Add a video'}<input type="file" accept="video/*" hidden disabled={!!step} onChange={(e) => { if (e.target.files[0]) setVideo(e.target.files[0]); e.target.value = ''; }} /></label>
          {video && <><span className="small ellipsis" style={{ maxWidth: 220 }}>{video.name}</span><button className="btn ghost sm" disabled={!!step} onClick={() => setVideo(null)}>Remove</button></>}
        </div>
        {progress && <Progress value={progress.value} label={VIDEO_STAGES[progress.stage]} />}
      </div>
    </Modal>
  );
}
