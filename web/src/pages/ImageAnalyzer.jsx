import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { compressAll, fitOneUpload, uploadBatches } from '../lib/media.js';
import { AiSuggestion, applySuggestion } from '../components/AiSuggestion.jsx';
import { Field, PageHead, Segmented, Switch, useToast } from '../components/ui.jsx';

const SALES = [{ value: 'retail', label: 'Retail' }, { value: 'wholesale', label: 'Wholesale' }, { value: 'both', label: 'Both' }];
const numOrNull = (v) => (v === '' || v == null ? null : Number(v));

export default function ImageAnalyzer() {
  const toast = useToast();
  const navigate = useNavigate();
  const [files, setFiles] = useState([]);
  const [previews, setPreviews] = useState([]);
  const [hint, setHint] = useState('');
  const [busy, setBusy] = useState('');
  const [over, setOver] = useState(false);
  const [result, setResult] = useState(null);
  const [form, setForm] = useState(null);
  const [existingSku, setExistingSku] = useState('');

  useEffect(() => {
    const urls = files.map((f) => URL.createObjectURL(f));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);

  const pick = async (list) => {
    const chosen = [...(list || [])].slice(0, 6 - files.length);
    if (!chosen.length) return;
    setBusy('prep');
    try {
      const ready = await compressAll(chosen);
      setFiles((f) => [...f, ...ready].slice(0, 6));
      setResult(null);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  const analyze = async () => {
    setBusy('ai');
    try {
      const fd = new FormData();
      (await fitOneUpload(files)).forEach((f) => fd.append('files', f));
      if (hint.trim()) fd.append('hint', hint.trim());
      const r = await api.upload('/ai/analyze-images', fd);
      setResult(r);
      const filled = applySuggestion({ selling_points: [], tags: [], content: {} }, r);
      setForm({
        name: filled.name || '', brand: filled.brand || '', model: filled.model || '', category: filled.category || '',
        shoe_type: filled.shoe_type || '', gender: filled.gender || '', color: filled.color || '', material: filled.material || '',
        condition_notes: filled.condition_notes || '', condition_grade: r.analysis.condition.suggested_grade || 'A-grade',
        description: filled.description || '', pointsText: (filled.selling_points || []).join('\n'), tagsText: (filled.tags || []).join(', '),
        content: filled.content, ai_analysis: filled.ai_analysis,
        sizes: '', price: '', wholesale_price: '', wholesale_min_qty: '', quantity: 1, sales: 'retail', publish: false,
      });
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  const set = (k, v) => setForm((x) => ({ ...x, [k]: v }));
  const body = () => ({
    name: form.name, brand: form.brand || null, model: form.model || null, category: form.category || null, shoe_type: form.shoe_type || null,
    gender: form.gender || null, color: form.color || null, material: form.material || null, condition_grade: form.condition_grade || 'A-grade',
    condition_notes: form.condition_notes || null, description: form.description || null,
    selling_points: form.pointsText.split('\n').map((s) => s.trim()).filter(Boolean),
    tags: form.tagsText.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    content: form.content, ai_analysis: form.ai_analysis,
  });

  const uploadPhotos = async (productId) => {
    let last;
    for (const batch of uploadBatches(files)) {
      const fd = new FormData();
      batch.forEach((f) => fd.append('files', f));
      last = await api.upload(`/products/${productId}/images`, fd);
    }
    return last;
  };

  const saveNew = async () => {
    setBusy('save');
    try {
      const saved = await api.post('/products', {
        ...body(),
        sizes: form.sizes.split(',').map((s) => s.trim()).filter(Boolean),
        price: numOrNull(form.price), wholesale_price: numOrNull(form.wholesale_price), wholesale_min_qty: numOrNull(form.wholesale_min_qty),
        quantity: Number(form.quantity) || 0, is_retail: form.sales !== 'wholesale', is_wholesale: form.sales !== 'retail', active: form.publish,
      });
      let photoNote = '';
      try {
        await uploadPhotos(saved.id);
      } catch (e) {
        photoNote = ` Photos were not uploaded: ${e.message}`;
      }
      toast(`Saved as ${saved.sku}${form.publish ? ' and published' : ' (hidden until you publish it)'}.${photoNote}`, photoNote ? 'err' : 'ok');
      navigate(`/products?edit=${saved.id}`);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  const saveExisting = async () => {
    setBusy('save');
    try {
      const { items } = await api.get(`/products?q=${encodeURIComponent(existingSku.trim())}&include_inactive=true&limit=10`);
      const target = items.find((p) => p.sku.toUpperCase() === existingSku.trim().toUpperCase());
      if (!target) throw new Error(`No product with ID ${existingSku.trim()}`);
      const b = body();
      // Keep the owner's own name/brand on an existing product; add the AI copy and details that are empty.
      const patch = { description: b.description, selling_points: b.selling_points, tags: b.tags, content: b.content, ai_analysis: b.ai_analysis };
      for (const k of ['brand', 'model', 'category', 'shoe_type', 'color', 'material', 'condition_notes']) if (!target[k] && b[k]) patch[k] = b[k];
      await api.patch(`/products/${target.id}`, patch);
      await uploadPhotos(target.id);
      toast(`AI details and photos added to ${target.sku}`);
      navigate(`/products?edit=${target.id}`);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      <PageHead title="AI image analyzer" sub="Upload photos of one pair. The AI writes the title, description and selling points; you check them and save.">
        <Link className="btn" to="/products">← Inventory</Link>
      </PageHead>
      <div className="layout-2">
        <div className="card stack">
          <label className={`dropzone ${over ? 'over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files); }}>
            <div className="big">📸</div>
            <strong>{busy === 'prep' ? 'Preparing photos…' : 'Tap to add photos'}</strong>
            <div className="faint small">1-6 photos of the same pair: side, top, sole, label, any defects</div>
            <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple hidden onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
          </label>
          {previews.length > 0 && (
            <div className="img-grid">
              {previews.map((u, i) => (
                <div key={u} className="img-tile"><img src={u} alt={`Photo ${i + 1}`} />
                  <button className="btn sm danger" onClick={() => { setFiles(files.filter((_, j) => j !== i)); setResult(null); }} aria-label="Remove photo">✕</button></div>
              ))}
            </div>
          )}
          <Field label="Note for the AI (optional)" hint="e.g. 'size 42, box included' — facts the photos can't show">
            <input className="input" value={hint} onChange={(e) => setHint(e.target.value)} maxLength={500} />
          </Field>
          <button className="btn primary block" disabled={!files.length || !!busy} onClick={analyze}>
            {busy === 'ai' ? 'Analysing photos…' : `✨ Analyse ${files.length || ''} photo${files.length === 1 ? '' : 's'}`}
          </button>
          {busy === 'ai' && <div className="row small muted"><span className="spinner" /> The AI is looking at the pair. This takes 10-30 seconds.</div>}
          <p className="faint small" style={{ margin: 0 }}>The AI never guesses size, price, stock or origin, and marks anything it is unsure about. Nothing is published without you.</p>
        </div>

        <div className="stack">
          {!result && (
            <div className="card empty"><div className="big">✨</div>Add photos and press Analyse. The AI's findings and a ready product form appear here.</div>
          )}
          {result && <AiSuggestion result={result} />}
          {result && form && (
            <div className="card stack">
              <h3>Review and save</h3>
              <div className="form-grid">
                <Field label="Title *" full><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
                <Field label="Brand" hint="Filled only when the AI was fairly sure"><input className="input" value={form.brand} onChange={(e) => set('brand', e.target.value)} /></Field>
                <Field label="Model"><input className="input" value={form.model} onChange={(e) => set('model', e.target.value)} /></Field>
                <Field label="Category"><input className="input" value={form.category} onChange={(e) => set('category', e.target.value)} /></Field>
                <Field label="Shoe type"><input className="input" value={form.shoe_type} onChange={(e) => set('shoe_type', e.target.value)} /></Field>
                <Field label="Colour"><input className="input" value={form.color} onChange={(e) => set('color', e.target.value)} /></Field>
                <Field label="Material" hint="Fill only if you checked it"><input className="input" value={form.material} onChange={(e) => set('material', e.target.value)} /></Field>
                <Field label="Grade"><input className="input" value={form.condition_grade} onChange={(e) => set('condition_grade', e.target.value)} /></Field>
                <Field label="Condition notes" full><input className="input" value={form.condition_notes} onChange={(e) => set('condition_notes', e.target.value)} /></Field>
                <Field label="Description" full><textarea className="textarea" value={form.description} onChange={(e) => set('description', e.target.value)} /></Field>
                <Field label="Selling points (one per line)" full><textarea className="textarea" value={form.pointsText} onChange={(e) => set('pointsText', e.target.value)} /></Field>
                <Field label="Search tags" full><input className="input" value={form.tagsText} onChange={(e) => set('tagsText', e.target.value)} /></Field>
              </div>
              <h3 style={{ marginTop: 6 }}>Your details (the AI can't see these)</h3>
              <Field label="Sell as"><Segmented value={form.sales} onChange={(v) => set('sales', v)} options={SALES} /></Field>
              <div className="form-grid">
                <Field label="Sizes *" hint="Comma separated"><input className="input" value={form.sizes} onChange={(e) => set('sizes', e.target.value)} placeholder="42" /></Field>
                <Field label="Quantity"><input className="input" type="number" min="0" inputMode="numeric" value={form.quantity} onChange={(e) => set('quantity', e.target.value)} /></Field>
                {form.sales !== 'wholesale' && <Field label="Retail price (PKR)"><input className="input" type="number" min="0" inputMode="numeric" value={form.price} onChange={(e) => set('price', e.target.value)} /></Field>}
                {form.sales !== 'retail' && <>
                  <Field label="Wholesale price per pair"><input className="input" type="number" min="0" inputMode="numeric" value={form.wholesale_price} onChange={(e) => set('wholesale_price', e.target.value)} /></Field>
                  <Field label="Wholesale min. qty"><input className="input" type="number" min="1" value={form.wholesale_min_qty} onChange={(e) => set('wholesale_min_qty', e.target.value)} /></Field>
                </>}
              </div>
              <Switch checked={form.publish} onChange={(v) => set('publish', v)} label={form.publish ? 'Publish now: the WhatsApp AI can sell it' : 'Save hidden (publish later after checking)'} />
              <div className="row wrap">
                <button className="btn primary" disabled={!form.name || !!busy} onClick={saveNew}>{busy === 'save' ? 'Saving…' : 'Save as new product'}</button>
              </div>
              <div className="row wrap" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
                <span className="small muted">or add the photos and AI copy to an existing product:</span>
                <input className="input mono" style={{ maxWidth: 160 }} placeholder="RV-1023" value={existingSku} onChange={(e) => setExistingSku(e.target.value.toUpperCase())} />
                <button className="btn" disabled={!existingSku.trim() || !!busy} onClick={saveExisting}>Add to product</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
