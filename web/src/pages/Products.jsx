import { useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { pkr } from '../lib/format.js';
import { Badge, Empty, ErrorBox, Field, Modal, PageHead, Spinner, StockBadge, Switch, useToast } from '../components/ui.jsx';

const BLANK = {
  sku: '', name: '', brand: '', category: '', gender: '', sizes: [], condition_grade: 'A-grade', description: '',
  price: '', wholesale_price: '', wholesale_min_qty: '', quantity: 1, low_stock_threshold: 2, is_retail: true, is_wholesale: false, active: true,
};

export default function Products() {
  const [f, setF] = useState({ q: '', category: '', stock_status: '', purpose: '', include_inactive: '' });
  const [page, setPage] = useState(0);
  const PAGE = 50;
  const { data, error, reload } = useApi(`/products${qs({ ...f, limit: PAGE, offset: page * PAGE })}`, { deps: [JSON.stringify(f), page] });
  const { data: cats } = useApi('/products/categories');
  const [editing, setEditing] = useState(null);
  const upd = (k, v) => { setPage(0); setF({ ...f, [k]: v }); };
  return (
    <>
      <PageHead title="Product inventory" sub="The AI only recommends what is listed here. Keep sizes, prices and stock accurate.">
        <button className="btn primary" onClick={() => setEditing({ ...BLANK })}>+ Add product</button>
      </PageHead>
      <div className="toolbar">
        <input className="input" placeholder="Search name, brand, SKU…" value={f.q} onChange={(e) => upd('q', e.target.value)} />
        <select className="select" value={f.category} onChange={(e) => upd('category', e.target.value)}>
          <option value="">All categories</option>
          {(cats || []).map((c) => <option key={c.category} value={c.category}>{c.category} ({c.count})</option>)}
        </select>
        <select className="select" value={f.stock_status} onChange={(e) => upd('stock_status', e.target.value)}>
          <option value="">Any stock</option><option value="in_stock">In stock</option><option value="low_stock">Low stock</option><option value="out_of_stock">Out of stock</option>
        </select>
        <select className="select" value={f.purpose} onChange={(e) => upd('purpose', e.target.value)}>
          <option value="">Retail + wholesale</option><option value="retail">Retail</option><option value="wholesale">Wholesale</option>
        </select>
        <Switch checked={f.include_inactive === 'true'} onChange={(v) => upd('include_inactive', v ? 'true' : '')} label="Show archived" />
      </div>
      <ErrorBox error={error} />
      <div className="card pad0">
        {!data ? <Spinner /> : data.items.length === 0 ? <Empty icon="👟">No products. Add your first pair so the AI can sell it.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th /><th>Product</th><th>Sizes</th><th>Grade</th><th>Price</th><th>Wholesale</th><th>Qty</th><th>Stock</th></tr></thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id} className="click" onClick={() => setEditing({ ...p })}>
                  <td>{p.images[0] ? <img className="thumb" src={p.images[0].url} alt="" loading="lazy" /> : <div className="thumb" />}</td>
                  <td><strong>{p.name}</strong><div className="faint small"><span className="mono">{p.sku}</span>{p.brand ? ` · ${p.brand}` : ''}{p.category ? ` · ${p.category}` : ''}</div>
                    {!p.active && <Badge tone="gray" plain>archived</Badge>}</td>
                  <td className="small">{p.sizes.join(', ') || '—'}</td>
                  <td className="small">{p.condition_grade}</td>
                  <td className="nowrap">{p.is_retail ? pkr(p.price) : <span className="faint">—</span>}{p.is_retail && p.price == null && <div className="small" style={{ color: 'var(--warn)' }}>not set</div>}</td>
                  <td className="nowrap small">{p.is_wholesale ? `${pkr(p.wholesale_price)}${p.wholesale_min_qty ? ` · min ${p.wholesale_min_qty}` : ''}` : '—'}</td>
                  <td>{p.quantity}</td>
                  <td><StockBadge status={p.stock_status} /></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {data && data.total > PAGE && (
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn sm" disabled={page === 0} onClick={() => setPage(page - 1)}>← Prev</button>
          <span className="faint small">Page {page + 1} of {Math.ceil(data.total / PAGE)} · {data.total} products</span>
          <button className="btn sm" disabled={(page + 1) * PAGE >= data.total} onClick={() => setPage(page + 1)}>Next →</button>
        </div>
      )}
      {editing && <ProductModal initial={editing} onClose={(changed) => { setEditing(null); if (changed) reload(); }} />}
    </>
  );
}

function ProductModal({ initial, onClose }) {
  const toast = useToast();
  const [p, setP] = useState({ ...initial, sizesText: (initial.sizes || []).join(', ') });
  const [busy, setBusy] = useState(false);
  const [imgUrl, setImgUrl] = useState('');
  const [changed, setChanged] = useState(false);
  const isNew = !p.id;
  const set = (k, v) => setP({ ...p, [k]: v });
  const numOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

  const save = async () => {
    setBusy(true);
    try {
      const body = {
        sku: p.sku, name: p.name, brand: p.brand || null, category: p.category || null, gender: p.gender || null,
        sizes: p.sizesText.split(',').map((s) => s.trim()).filter(Boolean), condition_grade: p.condition_grade || 'A-grade',
        description: p.description || null, price: numOrNull(p.price), wholesale_price: numOrNull(p.wholesale_price),
        wholesale_min_qty: numOrNull(p.wholesale_min_qty), quantity: Number(p.quantity) || 0,
        low_stock_threshold: Number(p.low_stock_threshold) || 0, is_retail: p.is_retail, is_wholesale: p.is_wholesale, active: p.active,
      };
      const saved = isNew ? await api.post('/products', body) : await api.patch(`/products/${p.id}`, body);
      toast(isNew ? 'Product added — now add photos' : 'Product saved');
      setChanged(true);
      setP({ ...saved, sizesText: saved.sizes.join(', ') });
      if (!isNew) onClose(true);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const uploadFiles = async (files) => {
    if (!files?.length) return;
    const form = new FormData();
    for (const f of files) form.append('files', f);
    setBusy(true);
    try {
      const r = await api.upload(`/products/${p.id}/images`, form);
      setP({ ...p, images: r.product.images });
      setChanged(true);
      toast(`${r.added.length} photo(s) uploaded`);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const addUrl = async () => {
    try {
      const r = await api.post(`/products/${p.id}/images`, { url: imgUrl });
      setP({ ...p, images: r.product.images });
      setImgUrl('');
      setChanged(true);
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  const removeImg = async (img) => {
    await api.del(`/products/${p.id}/images/${img.id}`);
    setP({ ...p, images: p.images.filter((i) => i.id !== img.id) });
    setChanged(true);
  };
  const remove = async () => {
    if (!confirm(`Delete ${p.name}? Products used in orders are archived instead.`)) return;
    const r = await api.del(`/products/${p.id}`);
    toast(r.archived ? 'Product archived (it has orders)' : 'Product deleted');
    onClose(true);
  };

  return (
    <Modal wide title={isNew ? 'Add product' : `Edit ${p.sku}`} onClose={() => onClose(changed)}
      footer={<>
        {!isNew && <button className="btn danger" onClick={remove} style={{ marginRight: 'auto' }}>Delete</button>}
        <button className="btn" onClick={() => onClose(changed)}>Close</button>
        <button className="btn primary" disabled={busy || !p.sku || !p.name} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      <div className="form-grid">
        <Field label="Product ID / SKU *" hint="Customers and the AI use this, e.g. RV-1023"><input className="input mono" value={p.sku} onChange={(e) => set('sku', e.target.value.toUpperCase())} /></Field>
        <Field label="Name *"><input className="input" value={p.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Brand"><input className="input" value={p.brand || ''} onChange={(e) => set('brand', e.target.value)} /></Field>
        <Field label="Category"><input className="input" placeholder="sneakers, formal, joggers…" value={p.category || ''} onChange={(e) => set('category', e.target.value)} /></Field>
        <Field label="For">
          <select className="select" value={p.gender || ''} onChange={(e) => set('gender', e.target.value)}>
            <option value="">—</option><option value="men">Men</option><option value="women">Women</option><option value="unisex">Unisex</option><option value="kids">Kids</option>
          </select>
        </Field>
        <Field label="Sizes" hint="Comma separated, e.g. 41, 42, 43"><input className="input" value={p.sizesText} onChange={(e) => set('sizesText', e.target.value)} /></Field>
        <Field label="Condition / grade"><input className="input" value={p.condition_grade} onChange={(e) => set('condition_grade', e.target.value)} /></Field>
        <Field label="Quantity in stock"><input className="input" type="number" min="0" value={p.quantity} onChange={(e) => set('quantity', e.target.value)} /></Field>
        <Field label="Retail price (PKR)" hint="Leave empty = team confirms price"><input className="input" type="number" min="0" value={p.price ?? ''} onChange={(e) => set('price', e.target.value)} /></Field>
        <Field label="Wholesale price per pair"><input className="input" type="number" min="0" value={p.wholesale_price ?? ''} onChange={(e) => set('wholesale_price', e.target.value)} /></Field>
        <Field label="Wholesale min. qty"><input className="input" type="number" min="1" value={p.wholesale_min_qty ?? ''} onChange={(e) => set('wholesale_min_qty', e.target.value)} /></Field>
        <Field label="Low-stock alert at"><input className="input" type="number" min="0" value={p.low_stock_threshold} onChange={(e) => set('low_stock_threshold', e.target.value)} /></Field>
        <Field label="Availability">
          <div className="stack" style={{ gap: 6 }}>
            <Switch checked={p.is_retail} onChange={(v) => set('is_retail', v)} label="Retail (single pair)" />
            <Switch checked={p.is_wholesale} onChange={(v) => set('is_wholesale', v)} label="Wholesale (bulk)" />
            <Switch checked={p.active} onChange={(v) => set('active', v)} label="Active (AI can sell)" />
          </div>
        </Field>
        <Field label="Description" full hint="Condition notes, material, colour. The AI repeats this honestly."><textarea className="textarea" value={p.description || ''} onChange={(e) => set('description', e.target.value)} /></Field>
      </div>

      <h3 style={{ margin: '18px 0 8px' }}>Photos</h3>
      {isNew ? <p className="faint small">Save the product first, then add photos.</p> : (
        <div className="stack">
          <div className="img-grid">
            {(p.images || []).map((img) => (
              <div key={img.id} className="img-tile"><img src={img.url} alt="" /><button className="btn sm danger" onClick={() => removeImg(img)}>✕</button></div>
            ))}
          </div>
          <div className="row wrap">
            <label className="btn">📤 Upload photos<input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => uploadFiles(e.target.files)} /></label>
            <span className="faint small">or</span>
            <input className="input grow" placeholder="https://… image URL" value={imgUrl} onChange={(e) => setImgUrl(e.target.value)} />
            <button className="btn" disabled={!imgUrl.startsWith('https://')} onClick={addUrl}>Add URL</button>
          </div>
          <div className="faint small">The first photo is sent to customers. Uploads go to Cloudinary (JPEG/PNG/WebP, max 8 MB).</div>
        </div>
      )}
    </Modal>
  );
}
