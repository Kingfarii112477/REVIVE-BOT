import { useState } from 'react';
import { Link } from 'react-router-dom';
import { qs } from '../../lib/api.js';
import { pkr } from '../../lib/format.js';
import { useApi } from '../../lib/hooks.js';
import { thumb } from '../../lib/media.js';
import { ProductEditor } from '../ProductEditor.jsx';
import { Badge, Empty, ErrorBox, Segmented, Skeleton } from '../ui.jsx';
import { QuickAdd } from './QuickAdd.jsx';

const PAGE = 50;
const FILTERS = [{ value: 'all', label: 'All' }, { value: 'sold', label: 'Sold out' }, { value: 'photo', label: 'No photo' }];

/** The same rule the shop uses: in stock and with a photo that may be shown. */
function shopStatus(p) {
  if (!(p.quantity > 0)) return ['bad', 'Sold out'];
  if (!p.images.some((i) => !i.excluded)) return ['warn', 'Not shown: no photo'];
  return p.price == null ? ['warn', 'Shown without price'] : ['good', 'In the shop'];
}

export function ShopProducts() {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const { data, error, reload } = useApi(`/products${qs({
    purpose: 'retail', q, stock_status: filter === 'sold' ? 'out_of_stock' : '', missing_photos: filter === 'photo' ? 'true' : '', limit: PAGE, offset: page * PAGE,
  })}`);
  return (
    <div className="stack">
      <div className="spread wrap">
        <div className="row wrap"><button className="btn primary" onClick={() => setAdding(true)}>+ Add a pair</button><Link className="btn" to="/ai/analyzer">📸 Many pairs from photos (AI)</Link></div>
        <Segmented size="sm" value={filter} onChange={(v) => { setPage(0); setFilter(v); }} options={FILTERS} />
      </div>
      <input className="input" type="search" placeholder="Search name, brand, size or ID" aria-label="Search products" value={q} onChange={(e) => { setPage(0); setQ(e.target.value); }} />
      <ErrorBox error={error} />
      <div className="card pad0">
        {!data ? <div style={{ padding: 14 }}><Skeleton rows={5} /></div> : !data.items.length ? <Empty icon="👟">{q || filter !== 'all' ? 'No pair found.' : 'No retail pairs yet. Add the first one.'}</Empty>
          : data.items.map((p) => {
            const [tone, label] = shopStatus(p);
            return (
              <button key={p.id} className="shop-row" onClick={() => setEditing({ ...p })}>
                {p.images[0] ? <img src={thumb(p.images[0].url, 128)} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="ph" aria-hidden="true">👟</span>}
                <span className="grow"><strong>{p.name}</strong><span className="faint small"><span className="mono">{p.sku}</span>{p.sizes.length ? ` · EUR ${p.sizes.join(', ')}` : ' · no size'}</span>
                  <span className="row wrap" style={{ marginTop: 4 }}><span>{pkr(p.price)}</span><Badge tone={tone} plain>{label}</Badge></span></span>
                <span className="muted small">Edit</span>
              </button>
            );
          })}
      </div>
      {data && data.total > PAGE && (
        <div className="row wrap">
          <button className="btn sm" disabled={page === 0} onClick={() => setPage(page - 1)}>← Prev</button>
          <span className="faint small">Page {page + 1} of {Math.ceil(data.total / PAGE)} · {data.total} pairs</span>
          <button className="btn sm" disabled={(page + 1) * PAGE >= data.total} onClick={() => setPage(page + 1)}>Next →</button>
        </div>
      )}
      {adding && <QuickAdd onClose={(changed) => { setAdding(false); if (changed) reload(); }} />}
      {editing && <ProductEditor initial={editing} onClose={(changed) => { setEditing(null); if (changed) reload(); }} />}
    </div>
  );
}
