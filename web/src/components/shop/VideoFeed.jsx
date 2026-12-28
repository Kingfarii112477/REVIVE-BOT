import { useState } from 'react';
import { img } from '../../../../netlify/public/shop/lib.js';
import { api } from '../../lib/api.js';
import { phone, timeAgo } from '../../lib/format.js';
import { useApi } from '../../lib/hooks.js';
import { duration, uploadFeedVideo, VIDEO_STAGES } from '../../lib/media.js';
import { Badge, ConfirmDialog, Empty, ErrorBox, Field, Progress, Skeleton, Switch, useToast } from '../ui.jsx';
import { PairPicker } from './PairPicker.jsx';

/** Videos customers swipe through in the shop, and the WhatsApp channel next to them. */
export function VideoFeed() {
  const toast = useToast();
  const { data, error, reload } = useApi('/shop-admin/feed');
  const [progress, setProgress] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async (work, done) => {
    try {
      await work();
      if (done) toast(done);
      await reload();
      return true;
    } catch (e) {
      toast(e.message, 'err');
      return false;
    }
  };
  const upload = async (file) => {
    if (!file) return;
    setProgress({ stage: 'upload', value: 0 });
    await run(async () => {
      const { silent } = await uploadFeedVideo(file, setProgress);
      toast(silent ? 'Video added without sound: this browser could not keep it. Upload it from Chrome for sound.' : 'Video added. Customers see it within about 3 minutes.');
    });
    setProgress(null);
  };
  if (!data) return error ? <ErrorBox error={error} /> : <Skeleton rows={5} />;
  const change = (id, patch, done) => run(() => api.patch(`/shop-admin/feed/videos/${id}`, patch), done);

  return (
    <div className="stack">
      <ErrorBox error={error} />
      <Settings key={JSON.stringify(data.settings)} data={data} onSave={(s) => run(() => api.put('/shop-admin/feed/settings', s), 'Saved')} />

      <div className="spread wrap">
        <div><h2>Videos in the shop ({data.videos.length})</h2><p className="faint small">Newest first. Videos you added to a pair in the inventory play here too, while the pair is in stock.</p></div>
        <label className={`btn primary ${progress ? 'disabled' : ''}`}>+ Upload video
          <input type="file" accept="video/*" hidden disabled={Boolean(progress)} onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} />
        </label>
      </div>
      {progress && <Progress value={progress.value} label={VIDEO_STAGES[progress.stage]} />}
      {!data.videos.length && <Empty icon="🎬">No video yet. Customers see the Videos tab in the shop as soon as the first one is here.</Empty>}
      {data.videos.map((v) => <Video key={v.id} v={v} products={data.products} onChange={change} onDelete={() => setRemoving(v)} />)}
      <p className="faint small">Every play uses your free Cloudinary traffic (about 25 GB a month). Short videos of 15 to 30 seconds last longest.</p>

      {removing && (
        <ConfirmDialog title="Delete this video?" danger confirmLabel="Delete" busy={busy} onCancel={() => setRemoving(null)}
          onConfirm={async () => { setBusy(true); await run(() => api.del(`/shop-admin/feed/videos/${removing.id}`), 'Video deleted'); setBusy(false); setRemoving(null); }}>
          <p>It leaves the shop and your storage for good. To take it out for a while only, switch it to Hidden.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function Settings({ data, onSave }) {
  const { settings, accounts } = data;
  const [url, setUrl] = useState(settings.channel_url);
  const [senders, setSenders] = useState(settings.senders.map(phone).join('\n'));
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    await onSave({ channel_url: url, senders: senders.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean) });
    setSaving(false);
  };
  const bot = accounts.map((a) => (a.display_phone ? `${a.display_phone} (${a.name})` : a.name)).join(' or ');
  return (
    <div className="card stack">
      <div><h2>WhatsApp channel</h2><p className="faint small">The shop shows a Follow button for it on the home page, on Help and on every video.</p></div>
      <Field label="Channel link" hint="Leave it empty to hide the Follow buttons"><input className="input" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://whatsapp.com/channel/…" /></Field>
      <Field label="Phones that may send videos" hint="One number per line, at most 10. A video from any other number is treated as a customer’s message.">
        <textarea className="textarea" rows={3} style={{ minHeight: 0 }} inputMode="tel" value={senders} onChange={(e) => setSenders(e.target.value)} placeholder="0300 1234567" />
      </Field>
      <div className="row"><button className="btn primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button></div>
      <div className="alert info feed-how">
        <strong>Put a channel video in the shop</strong>
        <ol>
          <li>Post the video on your channel as usual.</li>
          <li>Forward the same video from one of the phones above to {bot || 'a connected WhatsApp number (none is connected now)'}.</li>
          <li>The bot answers that it is in, and it plays in the shop about 3 minutes later.</li>
        </ol>
        <p>Write the product ID in the caption, for example RVC-028, and the video links to that pair. WhatsApp does not let apps read a channel, so forwarding is the step that brings it here.</p>
        <p>Working on the phone of the bot’s own number? Forward the video to one of the phones above instead.</p>
      </div>
    </div>
  );
}

function Video({ v, products, onChange, onDelete }) {
  const [caption, setCaption] = useState(v.caption);
  const [picking, setPicking] = useState(false);
  const inShop = products.some((p) => p.sku === v.sku);
  const name = v.caption.split('\n')[0] || v.product_name || `Video ${v.id}`;
  return (
    <section className={`card feed-item ${v.hidden ? 'off' : ''}`} aria-label={name}>
      <video src={v.url} poster={img(v.poster, 400)} controls playsInline preload="none" aria-label={name} />
      <div className="stack">
        <div className="spread wrap">
          <span className="small muted">{v.source === 'whatsapp' ? 'From WhatsApp' : 'Uploaded'} {timeAgo(v.created_at)}{v.duration_sec ? ` · ${duration(v.duration_sec)}` : ''}</span>
          <Switch checked={!v.hidden} onChange={(on) => onChange(v.id, { hidden: !on })} label={v.hidden ? 'Hidden' : 'Shown'} />
        </div>
        <Field label="Caption"><textarea className="textarea" rows={2} style={{ minHeight: 0 }} maxLength={1000} value={caption} onChange={(e) => setCaption(e.target.value)} /></Field>
        <div className="row wrap">
          <span className="small">Pair: {v.sku ? <><strong>{v.product_name}</strong> <span className="mono">{v.sku}</span></> : <span className="muted">none</span>}</span>
          {v.sku && !inShop && <Badge tone="warn" plain>Not in the shop now</Badge>}
        </div>
        <div className="row wrap">
          {caption !== v.caption && <button className="btn primary" onClick={() => onChange(v.id, { caption }, 'Caption saved')}>Save caption</button>}
          <button className="btn" onClick={() => setPicking(true)}>{v.sku ? 'Change pair' : 'Link a pair'}</button>
          {v.sku && <button className="btn ghost" onClick={() => onChange(v.id, { sku: null }, 'Pair removed from the video')}>Remove pair</button>}
          <button className="btn danger" onClick={onDelete}>Delete</button>
        </div>
      </div>
      {picking && <PairPicker products={products} value={inShop ? [v.sku] : []} max={1} onClose={() => setPicking(false)}
        onDone={([sku]) => { setPicking(false); if (sku !== v.sku) onChange(v.id, { sku: sku || null }, sku ? 'Pair linked' : 'Pair removed from the video'); }} />}
    </section>
  );
}
