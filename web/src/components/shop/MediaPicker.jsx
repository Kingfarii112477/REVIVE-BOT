import { useState } from 'react';
import { img, still } from '../../../../netlify/public/shop/lib.js';
import { api } from '../../lib/api.js';
import { compressImage, uploadShopVideo, VIDEO_STAGES } from '../../lib/media.js';
import { Progress, useToast } from '../ui.jsx';

/** One photo or video of the shop's home page. `use`: 'hero' or 'section' (decides how a video plays). */
export function MediaPicker({ value, onChange, use, empty, removeLabel = 'Remove', onBusy }) {
  const toast = useToast();
  const [busy, setBusyState] = useState(false);
  const [progress, setProgress] = useState(null);
  const setBusy = (b) => { setBusyState(b); onBusy?.(b); };
  const run = async (work) => {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };
  const photo = (file) => file && run(async () => {
    const form = new FormData();
    form.append('file', await compressImage(file, { max: 2000, background: '#000' })); // the shop is black
    onChange(await api.upload('/shop-admin/images', form));
    toast('Photo uploaded. Press Save to show it in the shop.');
  });
  const video = (file) => file && run(async () => {
    const { silent, ...media } = await uploadShopVideo(use, file, setProgress);
    onChange(media);
    toast(silent && use === 'section' ? 'Video uploaded without sound: this browser could not keep it. Upload it from Chrome for sound.' : 'Video uploaded. It can take a minute until it plays. Press Save to show it in the shop.');
  });
  const pick = (label, accept, fn) => (
    <label className={`btn ${busy ? 'disabled' : ''}`}>{label}
      <input type="file" accept={accept} hidden disabled={busy} onChange={(e) => { fn(e.target.files[0]); e.target.value = ''; }} />
    </label>
  );
  return (
    <div className="stack">
      <div className="shop-media">
        {value?.type === 'video' ? <video key={value.url} src={value.url} poster={still(value.poster) || undefined} controls muted playsInline preload="none" />
          : value ? <img src={img(value.url, 640)} alt="Current" /> : empty}
      </div>
      {progress && <Progress value={progress.value} label={VIDEO_STAGES[progress.stage]} />}
      <div className="row wrap">
        {pick(busy && !progress ? 'Uploading…' : '📷 Upload photo', 'image/jpeg,image/png,image/webp,image/heic,image/heif', photo)}
        {pick('🎥 Upload video', 'video/*', video)}
        {value && <button className="btn ghost" disabled={busy} onClick={() => onChange(null)}>{removeLabel}</button>}
      </div>
    </div>
  );
}
