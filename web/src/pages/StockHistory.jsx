import { useState } from 'react';
import { qs } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { AccountBadge } from '../lib/accounts.jsx';
import { dateTime, num, pkr } from '../lib/format.js';
import { Empty, ErrorBox, PageHead, Spinner, Stat } from '../components/ui.jsx';

export const REASONS = {
  opening: 'Opening stock', created: 'Product added', sale: 'Sold', order_cancelled: 'Order cancelled', order_returned: 'Returned', adjustment: 'Changed by team',
  import: 'CSV import', social_import: 'Social import',
};

export default function StockHistory() {
  const [f, setF] = useState({ sku: '', reason: '', offset: 0 });
  const { data, error } = useApi(`/stock/movements${qs({ ...f, limit: 50 })}`, { deps: [f.sku, f.reason, f.offset] });
  const { data: r } = useApi('/stock/report');
  return (
    <>
      <PageHead title="Stock history" sub="One stock for all WhatsApp accounts. Every change is recorded with its reason, person and number." />
      {r && (
        <div className="grid stats" style={{ marginBottom: 14 }}>
          <Stat label="Pairs available" value={num(r.available)} sub={`${pkr(r.retail_value)} at retail price`} />
          <Stat label="Reserved" value={num(r.reserved)} sub="Confirmed, not dispatched yet" />
          <Stat label="In checkout" value={num(r.in_checkout)} sub="Not reserved until the customer confirms" />
          <Stat label="Low / sold out" value={`${num(r.low)} / ${num(r.out)}`} sub="Products" />
        </div>
      )}
      {r?.sold_by_account.length > 0 && (
        <div className="card" style={{ marginBottom: 14 }}><div className="card-head"><h2>Pairs sold per account</h2></div>
          <div className="row wrap" style={{ gap: 18 }}>{r.sold_by_account.map((s) => <span key={s.account_id} className="row"><AccountBadge id={s.account_id} full /><strong>{num(s.sold)}</strong>{s.came_back > 0 && <span className="faint small">{num(s.came_back)} came back</span>}</span>)}</div></div>
      )}
      <div className="toolbar">
        <input className="input" placeholder="Product ID, e.g. RVC-004" value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value.trim(), offset: 0 })} />
        <select className="select" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value, offset: 0 })}>
          <option value="">All changes</option>{Object.entries(REASONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <ErrorBox error={error} />
      <div className="card pad0">{!data ? !error && <Spinner /> : !data.items.length ? <Empty icon="📦">No changes found.</Empty> : <Movements items={data.items} />}</div>
      {data && data.total > 50 && (
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn sm" disabled={!f.offset} onClick={() => setF({ ...f, offset: f.offset - 50 })}>← Newer</button>
          <span className="faint small">{f.offset + 1}–{Math.min(f.offset + 50, data.total)} of {num(data.total)}</span>
          <button className="btn sm" disabled={f.offset + 50 >= data.total} onClick={() => setF({ ...f, offset: f.offset + 50 })}>Older →</button>
        </div>
      )}
    </>
  );
}

export function Movements({ items, compact }) {
  return (
    <div className="table-wrap"><table>
      <thead><tr>{!compact && <th>Product</th>}<th>Change</th><th>Left</th><th>Reason</th><th>When</th></tr></thead>
      <tbody>{items.map((m) => (
        <tr key={m.id}>
          {!compact && <td><span className="mono">{m.sku}</span><div className="faint small">{m.product_name}</div></td>}
          <td><strong style={{ color: m.change > 0 ? 'var(--t-good)' : 'var(--t-bad)' }}>{m.change > 0 ? `+${m.change}` : m.change}</strong></td>
          <td>{m.quantity_after}</td>
          <td>{REASONS[m.reason] || m.reason} <AccountBadge id={m.account_id} /><div className="faint small">{[m.order_number, m.actor, m.note].filter(Boolean).join(' · ')}</div></td>
          <td className="faint small nowrap">{dateTime(m.created_at)}</td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}
