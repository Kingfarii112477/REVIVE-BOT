import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { compressAll, duration, fileSize, thumb, uploadBatches, uploadProductVideo, VIDEO_STAGES } from '../lib/media.js';
import { AiSuggestion, applySuggestion } from './AiSuggestion.jsx';
import { SpinMaker } from './SpinMaker.jsx';
import { Badge, ConfirmDialog, Field, Modal, Progress, Segmented, Switch, useToast } from './ui.jsx';
import { still } from '../../../netlify/public/shop/lib.js';

export const BLANK_PRODUCT = {
  sku: '', name: '', brand: '', model: '', category: '', shoe_type: '', gender: '', sizes: [], color: '', material: '', origin: '',
  condition_grade: 'A-grade', condition_notes: '', description: '', price: '', wholesale_price: '', wholesale_min_qty: '',
  purchase_price: '', quantity: 1, low_stock_threshold: 2, is_retail: true, is_wholesale: false, active: true,
  selling_points: [], tags: [], content: {}, images: [], videos: [],
};

const SALES = [{ value: 'retail', label: 'Retail' }, { value: 'wholesale', label: 'Wholesale' }, { value: 'both', label: 'Both' }];
const salesOf = (p) => (p.is_retail && p.is_wholesale ? 'both' : p.is_wholesale ? 'wholesale' : 'retail');
const flags = (c) => ({ is_retail: c !== 'wholesale', is_wholesale: c !== 'retail' });
const numOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
const textOrNull = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim());
const AUTO_KEY = 'revive.autoAnalyze';
// Photos are sent to customers in this order of viewing angle (cover photo first).
const ANGLES = ['pair', 'front', 'side', 'back', 'top', 'sole', 'inside', 'detail', 'label', 'box', 'other'];

function toForm(p) {
  return {
    ...BLANK_PRODUCT,
    ...p,
    sizesText: (p.sizes || []).join(', '),
    pointsText: (p.selling_points || []).join('\n'),
    tagsText: (p.tags || []).join(', '),
    content: p.content || {},
  };
}

export function ProductEditor({ initial, onClose, startTab }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [p, setP] = useState(() => toForm(initial));
  const [stockSeen, setStockSeen] = useState(initial.quantity);
  const [tab, setTab] = useState(startTab || 'details');
  const [busy, setBusy] = useState('');
  const [changed, setChanged] = useState(false);
  const [imgUrl, setImgUrl] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [videoProgress, setVideoProgress] = useState(null);
  const [ai, setAi] = useState(null);
  const [autoAnalyze, setAutoAnalyze] = useState(() => localStorage.getItem(AUTO_KEY) !== 'off');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [angleSug, setAngleSug] = useState(null);
  const isNew = !p.id;
  const set = (k, v) => setP((x) => ({ ...x, [k]: v }));
  const setContent = (k, v) => setP((x) => ({ ...x, content: { ...x.content, [k]: v } }));
  const fromServer = (saved) => {
    setStockSeen(saved.quantity);
    setP((x) => ({ ...toForm(saved), content: saved.content || x.content }));
  };

  const save = async ({ publish = false } = {}) => {
    setBusy(publish ? 'publish' : 'save');
    try {
      const body = {
        ...(p.sku ? { sku: p.sku } : {}),
        name: p.name, brand: textOrNull(p.brand), model: textOrNull(p.model), category: textOrNull(p.category),
        shoe_type: textOrNull(p.shoe_type), gender: p.gender || null, color: textOrNull(p.color), material: textOrNull(p.material),
        origin: textOrNull(p.origin), sizes: p.sizesText.split(',').map((s) => s.trim()).filter(Boolean),
        condition_grade: p.condition_grade || 'A-grade', condition_notes: textOrNull(p.condition_notes), description: textOrNull(p.description),
        price: numOrNull(p.price), wholesale_price: numOrNull(p.wholesale_price), wholesale_min_qty: numOrNull(p.wholesale_min_qty),
        purchase_price: numOrNull(p.purchase_price), quantity: Number(p.quantity) || 0, low_stock_threshold: Number(p.low_stock_threshold) || 0,
        is_retail: p.is_retail, is_wholesale: p.is_wholesale, ...(p.is_draft ? {} : { active: p.active }),
        selling_points: p.pointsText.split('\n').map((s) => s.trim()).filter(Boolean),
        tags: p.tagsText.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
        content: Object.fromEntries(Object.entries(p.content || {}).map(([k, v]) => [k, typeof v === 'string' ? textOrNull(v) : v])),
        ...(p.ai_analysis && p.ai_analysis !== initial.ai_analysis ? { ai_analysis: p.ai_analysis } : {}),
      };
      // Leave the stock alone unless it was edited here, and tell the server which number was on screen.
      if (!isNew && Number(p.quantity) === Number(stockSeen)) delete body.quantity;
      else if (!isNew) body.quantity_was = stockSeen;
      let saved = isNew ? await api.post('/products', body) : await api.patch(`/products/${p.id}`, body);
      setChanged(true);
      if (publish) {
        try {
          saved = await api.post(`/products/${p.id}/publish`);
        } catch (e) {
          fromServer(saved);
          toast(`Saved, not published yet: ${e.message}`, 'err');
          return;
        }
        toast('Published: the AI can sell it now');
        onClose(true);
        return;
      }
      if (isNew) {
        fromServer(saved);
        toast(`Saved as ${saved.sku}. Now add photos.`);
        setTab('media');
      } else {
        toast('Product saved');
        onClose(true);
      }
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  const analyze = async (productId = p.id) => {
    setBusy('ai');
    try {
      const r = await api.post(`/ai/analyze-product/${productId}`, {});
      setAi(r);
      setTab('copy');
      toast('AI analysed the photos. Review the suggestions.');
    } catch (e) {
      toast(`AI analysis: ${e.message}`, 'err');
    } finally {
      setBusy('');
    }
  };

  const uploadFiles = async (fileList) => {
    const files = [...(fileList || [])].slice(0, 10);
    if (!files.length) return;
    setBusy('photos');
    try {
      const ready = await compressAll(files);
      let added = 0;
      for (const batch of uploadBatches(ready)) {
        const form = new FormData();
        for (const f of batch) form.append('files', f);
        const r = await api.upload(`/products/${p.id}/images`, form);
        setP((x) => ({ ...x, images: r.product.images }));
        setChanged(true);
        added += r.added.length;
      }
      toast(`${added} photo(s) uploaded`);
      if (autoAnalyze) await analyze(p.id);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy((b) => (b === 'photos' ? '' : b));
    }
  };
  const addUrl = async () => {
    try {
      const r = await api.post(`/products/${p.id}/images`, { url: imgUrl.trim() });
      setP((x) => ({ ...x, images: r.product.images }));
      setImgUrl('');
      setChanged(true);
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  const removeImg = async (img) => {
    if (!confirm('Delete this photo?')) return;
    try {
      await api.del(`/products/${p.id}/images/${img.id}`);
      setP((x) => ({ ...x, images: x.images.filter((i) => i.id !== img.id) }));
      setChanged(true);
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  const makePrimary = async (img) => {
    try {
      const r = await api.post(`/products/${p.id}/images/${img.id}/primary`, {});
      setP((x) => ({ ...x, images: r.images }));
      setChanged(true);
      toast('Main photo updated: customers see this one first');
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  const setImage = async (img, patch) => {
    try {
      const r = await api.patch(`/products/${p.id}/images/${img.id}`, patch);
      setP((x) => ({ ...x, images: r.images }));
      setChanged(true);
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  const detectAngles = async () => {
    setBusy('angles');
    try {
      const r = await api.post(`/products/${p.id}/images/detect-angles`, {});
      setAngleSug(r.suggestions || []);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };
  const applyAngles = async () => {
    setBusy('angles');
    try {
      let images = p.images;
      for (const sug of angleSug) {
        const img = images.find((i) => i.id === sug.image_id);
        if (!img) continue;
        const patch = {};
        if (sug.angle && sug.angle !== img.angle) patch.angle = sug.angle;
        const exclude = sug.shows_this_product === false || Boolean(sug.duplicate_of_image_id);
        if (exclude && !img.excluded) patch.excluded = true;
        if (!Object.keys(patch).length) continue;
        images = (await api.patch(`/products/${p.id}/images/${img.id}`, patch)).images;
      }
      setP((x) => ({ ...x, images }));
      setAngleSug(null);
      setChanged(true);
      toast('Photo angles saved. Photos are sent to customers in this order.');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };
  const uploadVideo = async (file) => {
    if (!file) return;
    setVideoProgress({ stage: 'upload', value: 0 });
    try {
      const r = await uploadProductVideo(p.id, file, setVideoProgress);
      setP((x) => ({ ...x, videos: r.product.videos }));
      setChanged(true);
      if (r.silent) toast('Video uploaded, but without sound: this browser could not keep it. For sound, upload it from Chrome on your phone.', 'err');
      else toast('Video uploaded. WhatsApp copy is prepared automatically.');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setVideoProgress(null);
    }
  };
  const addVideoUrl = async () => {
    try {
      const r = await api.post(`/products/${p.id}/videos/url`, { url: videoUrl.trim() });
      setP((x) => ({ ...x, videos: r.product.videos }));
      setVideoUrl('');
      setChanged(true);
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  const removeVideo = async (v) => {
    if (!confirm('Delete this video?')) return;
    try {
      const r = await api.del(`/products/${p.id}/videos/${v.id}`);
      setP((x) => ({ ...x, videos: r.product.videos }));
      setChanged(true);
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  const remove = async () => {
    try {
      const r = await api.del(`/products/${p.id}`);
      toast(r.archived ? 'Product archived (it has orders)' : 'Product deleted');
      onClose(true);
    } catch (e) {
      toast(e.message, 'err');
    }
  };

  const applyAi = (copyOnly) => {
    setP((x) => {
      const merged = applySuggestion({ ...x, selling_points: x.pointsText.split('\n').filter(Boolean), tags: x.tagsText.split(',').map((t) => t.trim()).filter(Boolean) }, ai, { copyOnly, keepFilled: !!x.id });
      return { ...merged, pointsText: (merged.selling_points || []).join('\n'), tagsText: (merged.tags || []).join(', ') };
    });
    setAi(null);
    toast('AI details filled in. Check them, then press Save.');
  };

  const sales = salesOf(p);
  const TABS = [
    ['details', 'Details'], ['price', 'Price & stock'], ['media', `Photos & videos${p.images?.length ? ` (${p.images.length + (p.videos?.length || 0)})` : ''}`],
    ['copy', ai ? 'AI copy ●' : 'AI copy'],
  ];

  return (
    <Modal wide title={isNew ? 'Add product' : `Edit ${p.sku}`} onClose={() => onClose(changed)}
      footer={<>
        {!isNew && <button className="btn danger" onClick={() => setConfirmDelete(true)} style={{ marginRight: 'auto' }}>Delete</button>}
        {!isNew && p.active && p.quantity > 0 && (
          <button className="btn" onClick={() => navigate(`/marketing?product=${p.id}`)}>📣 Marketing post</button>
        )}
        <button className="btn" onClick={() => onClose(changed)}>Close</button>
        <button className={`btn ${p.is_draft ? '' : 'primary'}`} disabled={!!busy || !p.name} onClick={() => save()}>{busy === 'save' ? 'Saving…' : isNew ? 'Save product' : p.is_draft ? 'Save draft' : 'Save'}</button>
        {p.is_draft && (
          <button className="btn primary" disabled={!!busy || !p.name} onClick={() => save({ publish: true })}>{busy === 'publish' ? 'Publishing…' : '✓ Save & publish'}</button>
        )}
      </>}>
      <div className="stack">
        <div className="spread wrap">
          <Segmented value={sales} onChange={(c) => setP((x) => ({ ...x, ...flags(c) }))} options={SALES} />
          {p.is_draft ? <Badge tone="warn">Draft: not live yet</Badge>
            : <Switch checked={p.active} onChange={(v) => set('active', v)} label={p.active ? 'Published: AI can sell it' : 'Hidden from the AI'} />}
        </div>
        {p.is_draft && <DraftSource source={p.source} />}
        <div className="tabs">
          {TABS.map(([k, label]) => <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{label}</button>)}
        </div>

        {tab === 'details' && (
          <div className="form-grid">
            <Field label="Product ID / SKU" hint={isNew ? 'Leave empty for an automatic ID like RV-1001' : 'Customers and the AI use this ID'}>
              <input className="input mono" placeholder="Auto" value={p.sku} onChange={(e) => set('sku', e.target.value.toUpperCase())} />
            </Field>
            <Field label="Name *"><input className="input" value={p.name} onChange={(e) => set('name', e.target.value)} /></Field>
            <Field label="Brand"><input className="input" value={p.brand || ''} onChange={(e) => set('brand', e.target.value)} /></Field>
            <Field label="Model"><input className="input" value={p.model || ''} onChange={(e) => set('model', e.target.value)} /></Field>
            <Field label="Category"><input className="input" placeholder="sneakers, formal, joggers…" value={p.category || ''} onChange={(e) => set('category', e.target.value)} /></Field>
            <Field label="Shoe type"><input className="input" placeholder="running, loafer, high-top…" value={p.shoe_type || ''} onChange={(e) => set('shoe_type', e.target.value)} /></Field>
            <Field label="For">
              <select className="select" value={p.gender || ''} onChange={(e) => set('gender', e.target.value)}>
                <option value="">—</option><option value="men">Men</option><option value="women">Women</option><option value="unisex">Unisex</option><option value="kids">Kids</option>
              </select>
            </Field>
            <Field label="Sizes" hint="Comma separated, e.g. 41, 42, 43"><input className="input" value={p.sizesText} onChange={(e) => set('sizesText', e.target.value)} /></Field>
            <Field label="Colour"><input className="input" value={p.color || ''} onChange={(e) => set('color', e.target.value)} /></Field>
            <Field label="Material" hint="Only if you have checked it"><input className="input" value={p.material || ''} onChange={(e) => set('material', e.target.value)} /></Field>
            <Field label="Origin" hint="Only if you know it, e.g. Imported from UK"><input className="input" value={p.origin || ''} onChange={(e) => set('origin', e.target.value)} /></Field>
            <Field label="Grade"><input className="input" value={p.condition_grade} onChange={(e) => set('condition_grade', e.target.value)} /></Field>
            <Field label="Condition notes" full hint="Honest wear details the AI repeats to customers"><input className="input" value={p.condition_notes || ''} onChange={(e) => set('condition_notes', e.target.value)} /></Field>
            <Field label="Description" full><textarea className="textarea" value={p.description || ''} onChange={(e) => set('description', e.target.value)} /></Field>
          </div>
        )}

        {tab === 'price' && (
          <div className="form-grid">
            <Field label="Quantity in stock"><input className="input" type="number" min="0" inputMode="numeric" value={p.quantity} onChange={(e) => set('quantity', e.target.value)} /></Field>
            <Field label="Low-stock alert at"><input className="input" type="number" min="0" value={p.low_stock_threshold} onChange={(e) => set('low_stock_threshold', e.target.value)} /></Field>
            {p.is_retail && (
              <Field label="Retail price (PKR)" hint="Empty = team confirms price"><input className="input" type="number" min="0" inputMode="numeric" value={p.price ?? ''} onChange={(e) => set('price', e.target.value)} /></Field>
            )}
            {p.is_wholesale && (
              <>
                <Field label="Wholesale price per pair" hint="Shown only to wholesale buyers"><input className="input" type="number" min="0" inputMode="numeric" value={p.wholesale_price ?? ''} onChange={(e) => set('wholesale_price', e.target.value)} /></Field>
                <Field label="Wholesale min. qty"><input className="input" type="number" min="1" value={p.wholesale_min_qty ?? ''} onChange={(e) => set('wholesale_min_qty', e.target.value)} /></Field>
              </>
            )}
            <Field label="Purchase (cost) price" hint="Private. Never shown to the AI or customers."><input className="input" type="number" min="0" value={p.purchase_price ?? ''} onChange={(e) => set('purchase_price', e.target.value)} /></Field>
            {p.purchase_price && p.price ? (
              <Field label="Retail margin"><div className="input">{Math.round(((p.price - p.purchase_price) / p.price) * 100)}%</div></Field>
            ) : null}
          </div>
        )}

        {tab === 'media' && (isNew ? (
          <div className="alert info">Save the product first, then add photos and videos.</div>
        ) : (
          <div className="stack">
            <div className="spread wrap">
              <h3>Photos <span className="faint small">main photo first, then by angle · 🚫 = not sent to customers</span></h3>
              <Switch checked={autoAnalyze} onChange={(v) => { setAutoAnalyze(v); localStorage.setItem(AUTO_KEY, v ? 'on' : 'off'); }} label="Analyse new photos with AI" />
            </div>
            <div className="img-grid">
              {(p.images || []).map((img, i) => (
                <div key={img.id} className="stack" style={{ gap: 4 }}>
                  <div className={`img-tile ${img.excluded ? 'excluded' : ''}`}>
                    <img src={thumb(img.url)} alt="" loading="lazy" />
                    {i === 0 ? <span className="badge b-blue plain" style={{ position: 'absolute', left: 6, top: 6 }}>Main</span>
                      : <button className="btn sm" style={{ left: 6, right: 'auto' }} title="Make main photo" onClick={() => makePrimary(img)}>★</button>}
                    <button className="btn sm danger" onClick={() => removeImg(img)} aria-label="Delete photo">✕</button>
                    {img.excluded && <span className="badge b-bad" style={{ position: 'absolute', left: 6, bottom: 6 }}>Not sent</span>}
                  </div>
                  <div className="row" style={{ gap: 4 }}>
                    <select className="select" style={{ flex: 1, minWidth: 0, padding: '4px 6px', fontSize: 12 }} value={img.angle || ''} aria-label="Photo angle"
                      onChange={(e) => setImage(img, { angle: e.target.value || null })}>
                      <option value="">Angle…</option>
                      {ANGLES.map((a) => <option key={a} value={a}>{a}</option>)}
                    </select>
                    <button className="btn sm" title={img.excluded ? 'Send this photo to customers again' : 'Do not send this photo automatically (another item, a repeat, a bad shot)'}
                      onClick={() => setImage(img, { excluded: !img.excluded })}>{img.excluded ? '↺' : '🚫'}</button>
                  </div>
                </div>
              ))}
            </div>
            {angleSug && (
              <div className="ai-panel stack">
                <h3>✨ Suggested photo angles</h3>
                <div className="table-wrap"><table><tbody>
                  {angleSug.map((sg) => {
                    const img = p.images.find((x) => x.id === sg.image_id);
                    return (
                      <tr key={sg.image_id}>
                        <td style={{ width: 56 }}>{img && <img src={thumb(img.url)} alt="" style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 6 }} />}</td>
                        <td><strong>{sg.angle || '—'}</strong>{img?.angle && img.angle !== sg.angle && <span className="faint small"> (now: {img.angle})</span>}</td>
                        <td className="small">
                          {sg.shows_this_product === false && <span className="badge b-bad plain">Looks like another item</span>}
                          {sg.duplicate_of_image_id && <span className="badge b-warn plain">Repeat of another photo</span>}
                          {sg.note && <div className="faint">{sg.note}</div>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody></table></div>
                <p className="faint small">AI suggestions — check them first. Photos flagged as another item or a repeat are set to “not sent”; nothing is deleted.</p>
                <div className="row"><button className="btn primary" disabled={!!busy} onClick={applyAngles}>{busy === 'angles' ? 'Saving…' : 'Apply suggestions'}</button><button className="btn" onClick={() => setAngleSug(null)}>Dismiss</button></div>
              </div>
            )}
            <div className="row wrap">
              <label className={`btn ${busy === 'photos' ? 'disabled' : ''}`}>
                {busy === 'photos' ? 'Uploading…' : '📤 Upload photos'}
                <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple hidden disabled={!!busy} onChange={(e) => { uploadFiles(e.target.files); e.target.value = ''; }} />
              </label>
              <button className="btn" disabled={!p.images?.length || !!busy} onClick={() => analyze()}>{busy === 'ai' ? 'Analysing…' : '✨ Analyse photos with AI'}</button>
            </div>
            <div className="row wrap">
              <input className="input grow" placeholder="or paste an https:// image link" value={imgUrl} onChange={(e) => setImgUrl(e.target.value)} />
              <button className="btn" disabled={!imgUrl.startsWith('https://')} onClick={addUrl}>Add link</button>
            </div>
            <p className="faint small">Photos are shrunk on your phone before upload and stored on Cloudinary. WhatsApp gets a JPEG copy automatically.</p>

            <h3 style={{ marginTop: 8 }}>Videos</h3>
            {(p.videos || []).length === 0 && <p className="faint small">No video yet. The AI sends it when a customer asks for a video.</p>}
            <div className="media-grid">
              {(p.videos || []).map((v) => (
                <div key={v.id} className="media-tile">
                  <div className="frame"><video src={v.url} poster={still(v.thumbnail_url) || undefined} controls preload="none" playsInline /></div>
                  <div className="info spread"><span className="faint">{[duration(v.duration_sec), fileSize(v.bytes)].filter(Boolean).join(' · ') || 'Video'}</span>
                    <button className="btn sm danger" onClick={() => removeVideo(v)}>Delete</button></div>
                </div>
              ))}
            </div>
            {videoProgress !== null ? <Progress value={videoProgress.value} label={VIDEO_STAGES[videoProgress.stage]} /> : (
              <div className="row wrap">
                <label className="btn">🎥 Upload video
                  <input type="file" accept="video/mp4,video/quicktime,video/webm,video/3gpp,video/x-m4v,.mp4,.mov,.webm,.3gp,.m4v,.avi,.mkv" hidden onChange={(e) => { uploadVideo(e.target.files[0]); e.target.value = ''; }} />
                </label>
                <input className="input grow" placeholder="or paste an https:// MP4 link" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} />
                <button className="btn" disabled={!videoUrl.startsWith('https://')} onClick={addVideoUrl}>Add link</button>
              </div>
            )}
            <p className="faint small">MP4, MOV, WebM, 3GP up to 1 GB. Customers on WhatsApp get an MP4 copy of up to 90 seconds; a video over 100 MB is cut to that and made smaller on your phone before the upload.</p>

            <SpinMaker product={p} onSaved={(r) => { setP((x) => ({ ...x, spin: r.spin })); setChanged(true); }} />
          </div>
        ))}

        {tab === 'copy' && (
          <div className="stack">
            {ai && <AiSuggestion result={ai} onApply={() => applyAi(false)} onApplyCopy={() => applyAi(true)} onDismiss={() => setAi(null)} />}
            {!ai && !isNew && (
              <div className="row wrap">
                <button className="btn" disabled={!p.images?.length || !!busy} onClick={() => analyze()}>{busy === 'ai' ? 'Analysing…' : '✨ Write with AI from photos'}</button>
                {!p.images?.length && <span className="faint small">Add photos first.</span>}
                {p.ai_reviewed_at && <span className="faint small">Last AI review saved {new Date(p.ai_reviewed_at).toLocaleDateString()}</span>}
              </div>
            )}
            <div className="form-grid">
              <Field label="Key selling points" full hint="One per line. The AI uses these in chats."><textarea className="textarea" value={p.pointsText} onChange={(e) => set('pointsText', e.target.value)} /></Field>
              <Field label="Short WhatsApp description" full><textarea className="textarea" style={{ minHeight: 60 }} value={p.content.short_description || ''} onChange={(e) => setContent('short_description', e.target.value)} /></Field>
              <Field label="Marketing description" full><textarea className="textarea" value={p.content.marketing_description || ''} onChange={(e) => setContent('marketing_description', e.target.value)} /></Field>
              <Field label="Retail selling copy"><textarea className="textarea" value={p.content.retail_copy || ''} onChange={(e) => setContent('retail_copy', e.target.value)} /></Field>
              <Field label="Wholesale selling copy"><textarea className="textarea" value={p.content.wholesale_copy || ''} onChange={(e) => setContent('wholesale_copy', e.target.value)} /></Field>
              <Field label="Search tags" full hint="Comma separated. Customers' words the AI should match."><input className="input" value={p.tagsText} onChange={(e) => set('tagsText', e.target.value)} /></Field>
            </div>
          </div>
        )}
      </div>
      {confirmDelete && (
        <ConfirmDialog title={`Delete ${p.sku}?`} danger confirmLabel="Delete" onCancel={() => setConfirmDelete(false)} onConfirm={remove}>
          <p>Photos and videos are deleted too. Products that appear in orders are archived instead, so order history stays complete.</p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}

const PLATFORM = { facebook: 'Facebook', instagram: 'Instagram' };

/** Where an imported draft came from, and which facts the owner still has to check. */
function DraftSource({ source }) {
  if (!source) return null;
  const fc = source.from_caption || {};
  return (
    <div className="alert info">
      <div>
        {source.platform === 'studio' ? 'Made by the AI from your studio photos' : `Made by the AI from a ${PLATFORM[source.platform] || 'social media'} post`}
        {source.posted_at ? ` of ${new Date(source.posted_at).toLocaleDateString()}` : ''}
        {source.permalink && <> · <a href={source.permalink} target="_blank" rel="noreferrer">open the post</a></>}.
      </div>
      <div className="small" style={{ marginTop: 4 }}>
        {fc.price ? 'The price was read from the caption: check it. ' : 'Add the price. '}
        {fc.sizes ? 'The sizes were read from the caption: check them. ' : 'Add the size. '}
        Check the stock quantity and condition, then press Save & publish. Drafts are never shown to customers.
      </div>
      {source.check?.length > 0 && <div className="small" style={{ marginTop: 4 }}><strong>Look at these photos first:</strong> {source.check.join('. ')}.</div>}
    </div>
  );
}
