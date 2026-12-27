import { useState } from 'react';
import { pkr } from '../../lib/format.js';
import { thumb } from '../../lib/media.js';
import { Empty, Modal } from '../ui.jsx';

/** Choose pairs that are in the shop now. They are shown in the order they were picked. */
export function PairPicker({ products, value, max, onClose, onDone }) {
  const [skus, setSkus] = useState(value);
  const [q, setQ] = useState('');
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = products.filter((p) => words.every((w) => [p.sku, p.name, p.brand, p.color, ...p.sizes].join(' ').toLowerCase().includes(w)));
  const toggle = (sku) => setSkus((l) => (l.includes(sku) ? l.filter((x) => x !== sku) : l.length < max ? [...l, sku] : max === 1 ? [sku] : l));
  return (
    <Modal title={max === 1 ? 'Choose the pair' : `Choose pairs (${skus.length} of ${max})`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => onDone(skus)}>Use {skus.length} {skus.length === 1 ? 'pair' : 'pairs'}</button></>}>
      <div className="stack">
        <input className="input" type="search" placeholder="Search name, brand, size or ID" aria-label="Search pairs" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="pair-list">
          {list.map((p) => (
            <label key={p.sku} className={`pair-row ${skus.includes(p.sku) ? 'on' : ''}`}>
              <input type="checkbox" className="check" checked={skus.includes(p.sku)} onChange={() => toggle(p.sku)} />
              <img className="thumb" src={thumb(p.images[0], 84)} alt="" loading="lazy" referrerPolicy="no-referrer" />
              <span className="grow"><strong>{p.name}</strong><span className="faint small" style={{ display: 'block' }}><span className="mono">{p.sku}</span>{p.sizes.length ? ` · ${p.sizes.join(', ')}` : ''} · {pkr(p.price)}</span></span>
              {skus.includes(p.sku) && <span className="badge b-blue plain">{skus.indexOf(p.sku) + 1}</span>}
            </label>
          ))}
          {!list.length && <Empty icon="👟">No pair found.</Empty>}
        </div>
      </div>
    </Modal>
  );
}
