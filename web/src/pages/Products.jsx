import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, qs } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { pkr } from '../lib/format.js';
import { thumb } from '../lib/media.js';
import { BLANK_PRODUCT, ProductEditor } from '../components/ProductEditor.jsx';
import { ShareProducts } from '../components/ShareProduct.jsx';
import {
  Badge, ConfirmDialog, Empty, ErrorBox, Field, Modal, PageHead, SalesBadge, Segmented, Skeleton, StockBadge, Switch, useToast,
} from '../components/ui.jsx';

const VIEWS = {
  all: { label: 'All inventory', title: 'Inventory', sub: 'Every product the AI can sell. Keep sizes, prices and stock accurate.' },
  retail: { label: 'Retail', title: 'Retail inventory', sub: 'Single pairs for individual customers (includes products sold both ways).' },
  wholesale: { label: 'Wholesale', title: 'Wholesale inventory', sub: 'Bulk stock for resellers and shops (includes products sold both ways).' },
  drafts: { label: '📝 Drafts', title: 'Drafts', sub: 'The AI made these from your studio photos and your Facebook and Instagram posts. Check price, size and stock, then publish. Customers never see drafts.' },
  archived: { label: 'Hidden & archived', title: 'Hidden & archived products', sub: 'Not offered by the WhatsApp AI or the marketing agent. Restore them any time.' },
};
const SORTS = [
  ['', 'Last changed'], ['newest', 'Newest first'], ['oldest', 'Oldest first'],
  ['size', 'Size: small to large'], ['size_desc', 'Size: large to small'],
  ['price', 'Price: low to high'], ['price_desc', 'Price: high to low'],
  ['name', 'Name: A to Z'], ['name_desc', 'Name: Z to A'], ['brand', 'Brand: A to Z'], ['brand_desc', 'Brand: Z to A'],
];
const PAGE = 50;
const MAX_SHARE = 30;

export default function Products({ view = 'all' }) {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [f, setF] = useState({ q: '', sort: '', category: '', stock_status: '', sales_category: '', missing_photos: params.get('missing_photos') || '' });
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(new Set());
  const [editing, setEditing] = useState(null);
  const [sharing, setSharing] = useState(null); // the products of the share window
  const [picking, setPicking] = useState(false); // choosing pairs to share: a tap selects, and a new search keeps the choice
  const [bulkEdit, setBulkEdit] = useState(false);
  const [bulkDelete, setBulkDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const filters = useMemo(() => ({
    ...f,
    view: view === 'archived' || view === 'drafts' ? view : '',
    purpose: view === 'retail' || view === 'wholesale' ? view : '',
  }), [f, view]);
  const { data, error, reload } = useApi(`/products${qs({ ...filters, limit: PAGE, offset: page * PAGE })}`, { deps: [JSON.stringify(filters), page] });
  const { data: stats, reload: reloadStats } = useApi('/inventory/stats');
  const { data: cats } = useApi('/products/categories');

  useEffect(() => { setSelected(new Set()); setPage(0); setPicking(false); }, [view]);
  useEffect(() => {
    const id = params.get('edit');
    if (id) api.get(`/products/${id}`).then(setEditing).catch(() => {});
  }, [params]);

  const upd = (k, v) => { setPage(0); if (!picking) setSelected(new Set()); setF({ ...f, [k]: v }); };
  const refresh = () => { reload(); reloadStats(); };
  const toggle = (id) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const tap = (p) => (picking ? toggle(Number(p.id)) : setEditing({ ...p }));
  const shareSelected = () => {
    if (selected.size > MAX_SHARE) return toast(`Choose at most ${MAX_SHARE} pairs at a time`, 'err');
    const ids = [...selected];
    return setSharing(ids.length === 1 ? [data?.items.find((p) => Number(p.id) === ids[0]) || { id: ids[0], sku: 'photo', name: '1 pair' }] : ids.map((x) => ({ id: x })));
  };
  const stopPicking = () => { setPicking(false); setSelected(new Set()); };
  const pageIds = (data?.items || []).map((p) => Number(p.id));
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const selectAllMatching = async () => {
    const r = await api.get(`/inventory/ids${qs(filters)}`);
    setSelected(new Set(r.ids));
  };
  const exportHref = `/api/inventory/export.csv${qs(filters)}`;
  const newProduct = () => setEditing({ ...BLANK_PRODUCT, is_retail: view !== 'wholesale', is_wholesale: view === 'wholesale' });

  const doBulkDelete = async (confirmWord) => {
    setBusy(true);
    try {
      const r = await api.post('/inventory/bulk', { action: 'delete', ids: [...selected], confirm: confirmWord });
      toast(`${r.deleted} deleted${r.archived ? `, ${r.archived} archived (they have orders)` : ''}`);
      setSelected(new Set());
      setBulkDelete(false);
      refresh();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const restore = async () => {
    try {
      await api.post('/inventory/bulk', { action: 'update', ids: [...selected], patch: { active: true } });
      toast(`${selected.size} product(s) restored`);
      setSelected(new Set());
      refresh();
    } catch (e) {
      toast(e.message, 'err');
    }
  };

  const v = VIEWS[view];
  const count = { all: stats?.active, retail: stats?.retail, wholesale: stats?.wholesale, drafts: stats?.drafts, archived: stats?.archived };
  const priceCell = (p) => (
    <>
      {p.is_retail && <div className="nowrap">{pkr(p.price)}{p.price == null && <span className="small" style={{ color: 'var(--warn)' }}> not set</span>}</div>}
      {p.is_wholesale && view !== 'retail' && <div className="nowrap small muted">WS {pkr(p.wholesale_price)}{p.wholesale_min_qty ? ` · min ${p.wholesale_min_qty}` : ''}</div>}
    </>
  );

  const shareButton = (p) => (
    <button className="btn sm" aria-label={`Share ${p.name}`} onClick={(e) => { e.stopPropagation(); setSharing([p]); }}>↗ Share</button>
  );

  return (
    <>
      <PageHead title={v.title} sub={v.sub}>
        <button className="btn primary" onClick={newProduct}>+ Add product</button>
        {view !== 'drafts' && view !== 'archived' && <button className="btn" aria-pressed={picking} onClick={() => (picking ? stopPicking() : setPicking(true))}>{picking ? 'Stop selecting' : '☑ Select & share'}</button>}
        <Link className="btn" to="/ai/analyzer">📸 Add from photos</Link>
        <Link className="btn" to="/studio">🖤 Studio photos</Link>
        <Link className="btn" to="/inventory/import">⬆ Bulk CSV</Link>
        <a className="btn" href={exportHref} download>⬇ Export</a>
      </PageHead>

      <div className="view-tabs">
        {Object.entries(VIEWS).map(([k, x]) => (
          <Link key={k} to={k === 'all' ? '/products' : `/products/${k}`} className={view === k ? 'active' : ''}>
            {x.label} {count[k] != null && <span className="n">{count[k]}</span>}
          </Link>
        ))}
      </div>

      <div className="toolbar">
        <input className="input" placeholder="Search name, brand, colour, SKU…" value={f.q} onChange={(e) => upd('q', e.target.value)} />
        <select className="select" value={f.category} onChange={(e) => upd('category', e.target.value)}>
          <option value="">All categories</option>
          {(cats || []).map((c) => <option key={c.category} value={c.category}>{c.category} ({c.count})</option>)}
        </select>
        {view !== 'archived' && (
          <select className="select" value={f.stock_status} onChange={(e) => upd('stock_status', e.target.value)}>
            <option value="">Any stock</option><option value="available">Available</option><option value="in_stock">In stock</option>
            <option value="low_stock">Low stock</option><option value="out_of_stock">Out of stock</option>
          </select>
        )}
        <select className="select" value={f.sales_category} onChange={(e) => upd('sales_category', e.target.value)}>
          <option value="">Retail + wholesale</option><option value="retail_only">Retail only</option>
          <option value="wholesale_only">Wholesale only</option><option value="both">Sold both ways</option>
        </select>
        <select className="select" aria-label="Sort by" value={f.sort} onChange={(e) => { setPage(0); setF({ ...f, sort: e.target.value }); }}>
          {SORTS.map(([value, label]) => <option key={value} value={value}>↕ {label}</option>)}
        </select>
        <Switch checked={f.missing_photos === 'true'} onChange={(x) => { upd('missing_photos', x ? 'true' : ''); setParams({}); }} label="No photos" />
      </div>
      <ErrorBox error={error} />

      <div className="card pad0">
        {!data ? <div style={{ padding: 14 }}><Skeleton rows={5} /></div> : data.items.length === 0 ? (
          <Empty icon="👟">
            {view === 'archived' ? 'No archived products.' : view === 'drafts' ? <>No drafts. Make them from your <Link to="/studio">studio photos</Link>, or <Link to="/social">connect Facebook & Instagram</Link>.</> : <>No products here yet.<br />
              <span className="row wrap" style={{ justifyContent: 'center', marginTop: 10 }}>
                <button className="btn primary sm" onClick={newProduct}>+ Add product</button>
                <Link className="btn sm" to="/ai/analyzer">📸 From photos</Link>
                <Link className="btn sm" to="/inventory/import">⬆ Import CSV</Link>
              </span></>}
          </Empty>
        ) : (
          <>
            <div className="table-wrap product-table"><table>
              <thead><tr>
                <th style={{ width: 36 }}><input type="checkbox" className="check" aria-label="Select page" checked={allOnPage}
                  onChange={() => setSelected((s) => { const n = new Set(s); pageIds.forEach((id) => (allOnPage ? n.delete(id) : n.add(id))); return n; })} /></th>
                <th /><th>Product</th><th>Sizes</th><th>Sold as</th><th>Price</th><th>Qty</th><th>Stock</th><th />
              </tr></thead>
              <tbody>
                {data.items.map((p) => (
                  <tr key={p.id} className={`click ${selected.has(Number(p.id)) ? 'picked' : ''}`} onClick={() => tap(p)}>
                    <td onClick={(e) => e.stopPropagation()}><input type="checkbox" className="check" aria-label={`Select ${p.sku}`} checked={selected.has(Number(p.id))} onChange={() => toggle(Number(p.id))} /></td>
                    <td>{p.images[0] ? <img className="thumb" src={thumb(p.images[0].url, 84)} alt="" loading="lazy" /> : <div className="thumb" />}</td>
                    <td><strong>{p.name}</strong>
                      <div className="faint small"><span className="mono">{p.sku}</span>{p.brand ? ` · ${p.brand}` : ''}{p.color ? ` · ${p.color}` : ''}{p.category ? ` · ${p.category}` : ''}</div>
                      <div className="row" style={{ gap: 4, marginTop: 2 }}>
                        {p.is_draft ? <Badge tone="warn" plain>draft</Badge> : !p.active && <Badge tone="gray" plain>hidden</Badge>}
                        {p.videos?.length > 0 && <Badge tone="violet" plain>🎥 video</Badge>}
                        {p.spin && <Badge tone="blue" plain>🔄 360°</Badge>}
                        {!p.images.length && <Badge tone="warn" plain>no photo</Badge>}
                      </div></td>
                    <td className="small">{p.sizes.join(', ') || '—'}</td>
                    <td><SalesBadge product={p} /></td>
                    <td>{priceCell(p)}</td>
                    <td>{p.quantity}</td>
                    <td><StockBadge status={p.stock_status} /></td>
                    <td>{shareButton(p)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            <div className="product-cards">
              {data.items.map((p) => (
                <div key={p.id} className={`p-card ${selected.has(Number(p.id)) ? 'picked' : ''}`} onClick={() => tap(p)}>
                  <input type="checkbox" className="check" aria-label={`Select ${p.sku}`} checked={selected.has(Number(p.id))}
                    onClick={(e) => e.stopPropagation()} onChange={() => toggle(Number(p.id))} />
                  {p.images[0] ? <img src={thumb(p.images[0].url, 128)} alt="" loading="lazy" /> : <div className="ph">👟</div>}
                  <div style={{ minWidth: 0 }}>
                    <strong className="ellipsis" style={{ display: 'block' }}>{p.name}</strong>
                    <div className="faint small"><span className="mono">{p.sku}</span>{p.sizes.length ? ` · ${p.sizes.join(', ')}` : ''}</div>
                    <div className="meta"><SalesBadge product={p} /><StockBadge status={p.stock_status} /><span className="small">Qty {p.quantity}</span></div>
                    <div className="small" style={{ marginTop: 4 }}>{priceCell(p)}</div>
                  </div>
                  {shareButton(p)}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {data && data.total > PAGE && (
        <div className="row wrap" style={{ marginTop: 10 }}>
          <button className="btn sm" disabled={page === 0} onClick={() => setPage(page - 1)}>← Prev</button>
          <span className="faint small">Page {page + 1} of {Math.ceil(data.total / PAGE)} · {data.total} products</span>
          <button className="btn sm" disabled={(page + 1) * PAGE >= data.total} onClick={() => setPage(page + 1)}>Next →</button>
        </div>
      )}

      {sharing && <ShareProducts products={sharing} onClose={() => setSharing(null)} />}

      {(picking || selected.size > 0) && (
        <div className="bulk-bar">
          <strong>{selected.size ? `${selected.size} selected` : 'Tap the pairs you want to share'}</strong>
          {!picking && data && data.total > selected.size && <button className="btn ghost sm" onClick={selectAllMatching}>Select all {data.total}</button>}
          <span className="grow" />
          {view !== 'drafts' && view !== 'archived' && <button className="btn sm primary" disabled={!selected.size} onClick={shareSelected}>↗ Share{selected.size ? ` ${selected.size}` : ''}</button>}
          {!picking && <>
            {view === 'archived' ? <button className="btn sm" onClick={restore}>Restore</button>
              : view === 'drafts' ? null : <button className="btn sm" onClick={() => setBulkEdit(true)}>✎ Edit</button>}
            <button className="btn sm danger" onClick={() => setBulkDelete(true)}>Delete</button>
          </>}
          <button className="btn ghost sm" onClick={() => (picking ? stopPicking() : setSelected(new Set()))}>{picking ? 'Cancel' : 'Clear'}</button>
        </div>
      )}

      {editing && <ProductEditor initial={editing} onClose={(changed) => { setEditing(null); if (params.get('edit')) setParams({}); if (changed) refresh(); }} />}
      {bulkEdit && <BulkEdit ids={[...selected]} onClose={(changed) => { setBulkEdit(false); if (changed) { setSelected(new Set()); refresh(); } }} />}
      {bulkDelete && (
        <ConfirmDialog title={`Delete ${selected.size} product(s)?`} danger typeToConfirm="DELETE" busy={busy} confirmLabel="Delete permanently"
          onCancel={() => setBulkDelete(false)} onConfirm={doBulkDelete}>
          <p>This removes the products with their photos and videos. It cannot be undone.</p>
          <p className="muted small">Products that appear in orders are archived instead, so your order history stays complete.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

const SALES = [{ value: 'retail', label: 'Retail' }, { value: 'wholesale', label: 'Wholesale' }, { value: 'both', label: 'Both' }];

/** Same change for many products. Only ticked fields are sent. */
function BulkEdit({ ids, onClose }) {
  const toast = useToast();
  const [on, setOn] = useState({});
  const [v, setV] = useState({ sales_category: 'retail', category: '', price: '', wholesale_price: '', quantity: '', active: true, condition_grade: 'A-grade' });
  const [busy, setBusy] = useState(false);
  const row = (key, label, input) => (
    <div className="row" style={{ alignItems: 'flex-start' }}>
      <input type="checkbox" className="check" style={{ marginTop: 26 }} checked={!!on[key]} onChange={(e) => setOn({ ...on, [key]: e.target.checked })} aria-label={`Change ${label}`} />
      <div className="grow"><Field label={label}>{input}</Field></div>
    </div>
  );
  const apply = async () => {
    const patch = {};
    for (const k of Object.keys(on).filter((k) => on[k])) {
      patch[k] = ['price', 'wholesale_price', 'quantity'].includes(k) ? (v[k] === '' ? null : Number(v[k])) : v[k];
    }
    if (!Object.keys(patch).length) return toast('Tick at least one field to change', 'err');
    if (patch.quantity === null) delete patch.quantity;
    setBusy(true);
    try {
      const r = await api.post('/inventory/bulk', { action: 'update', ids, patch });
      toast(`${r.updated} product(s) updated`);
      onClose(true);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={`Edit ${ids.length} product(s)`} onClose={() => onClose(false)}
      footer={<><button className="btn" onClick={() => onClose(false)}>Cancel</button>
        <button className="btn primary" disabled={busy} onClick={apply}>{busy ? 'Saving…' : 'Apply to all'}</button></>}>
      <div className="stack">
        <p className="faint small">Tick the fields to change. Everything else stays as it is.</p>
        {row('sales_category', 'Sold as', <Segmented value={v.sales_category} onChange={(x) => setV({ ...v, sales_category: x })} options={SALES} />)}
        {row('category', 'Category', <input className="input" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })} />)}
        {row('price', 'Retail price (PKR)', <input className="input" type="number" min="0" value={v.price} onChange={(e) => setV({ ...v, price: e.target.value })} />)}
        {row('wholesale_price', 'Wholesale price (PKR)', <input className="input" type="number" min="0" value={v.wholesale_price} onChange={(e) => setV({ ...v, wholesale_price: e.target.value })} />)}
        {row('quantity', 'Quantity in stock', <input className="input" type="number" min="0" value={v.quantity} onChange={(e) => setV({ ...v, quantity: e.target.value })} />)}
        {row('condition_grade', 'Grade', <input className="input" value={v.condition_grade} onChange={(e) => setV({ ...v, condition_grade: e.target.value })} />)}
        {row('active', 'Visibility', <Switch checked={v.active} onChange={(x) => setV({ ...v, active: x })} label={v.active ? 'Published (AI can sell)' : 'Hidden'} />)}
      </div>
    </Modal>
  );
}
