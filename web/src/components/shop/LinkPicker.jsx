const PAGES = [
  ['', 'No button'], ['#/shop', 'All shoes'], ['#/shop?gender=men', 'Men'], ['#/shop?gender=women', 'Women'], ['#/shop?gender=new', 'New arrivals'],
  ['#/discover', 'Discover page'], ['#/ask', 'Ask for a shoe'], ['#/photo', 'Search with a photo'], ['#/match', 'Find my match'], ['#/battle', 'Sneaker battle'], ['#/me', 'My orders and Club'],
  ['#/wholesale', 'Wholesale page'], ['#/help', 'How to order'], ['whatsapp', 'WhatsApp chat'],
];
const kindOf = (v) => (PAGES.some(([p]) => p === v) ? v : v.startsWith('#/shop?brand=') ? 'brand' : v.startsWith('#/shop?max=') ? 'max' : v.startsWith('#/p/') ? 'pair' : 'web');
const arg = (v, k) => new URLSearchParams(v.split('?')[1]).get(k) || '';

/** Where a button leads. The value is a shop address (#/...), "whatsapp" or an https:// link. */
export function LinkPicker({ value, onChange, brands, label }) {
  const kind = kindOf(value);
  const choose = (k) => {
    onChange(k === 'brand' ? (brands[0] ? `#/shop?${new URLSearchParams({ brand: brands[0] })}` : '') : k === 'max' ? '#/shop?max=5000' : k === 'pair' ? '#/p/' : k === 'web' ? 'https://' : k);
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <select className="select" aria-label={label} value={kind} onChange={(e) => choose(e.target.value)}>
        {PAGES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        <option value="brand">One brand…</option><option value="max">Shoes up to a price…</option><option value="pair">One pair (product ID)…</option><option value="web">Website link…</option>
      </select>
      {kind === 'brand' && <select className="select" aria-label="Brand" value={arg(value, 'brand')} onChange={(e) => onChange(`#/shop?${new URLSearchParams({ brand: e.target.value })}`)}>
        {[...new Set([arg(value, 'brand'), ...brands])].filter(Boolean).map((b) => <option key={b}>{b}</option>)}</select>}
      {kind === 'max' && <input className="input" type="number" min="1" inputMode="numeric" aria-label="Highest price" value={arg(value, 'max')} onChange={(e) => onChange(`#/shop?max=${e.target.value}`)} />}
      {kind === 'pair' && <input className="input mono" aria-label="Product ID" placeholder="RV-1001" value={decodeURIComponent(value.slice(4))} onChange={(e) => onChange(`#/p/${encodeURIComponent(e.target.value.trim().toUpperCase())}`)} />}
      {kind === 'web' && <input className="input" type="url" aria-label="Website link" placeholder="https://" value={value} onChange={(e) => onChange(e.target.value.trim() || 'https://')} />}
    </div>
  );
}
