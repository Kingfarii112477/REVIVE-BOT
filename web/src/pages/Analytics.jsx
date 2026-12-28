import { useState } from 'react';
import { AccountComparison } from '../components/AccountComparison.jsx';
import { useAccounts } from '../lib/accounts.jsx';
import { useApi } from '../lib/hooks.js';
import { dateTime, LANGUAGE_NAMES, num, pkr, STATUS_LABELS } from '../lib/format.js';
import { Empty, ErrorBox, PageHead, Spinner, Stat } from '../components/ui.jsx';
import { ColumnChart, HBars } from '../components/Charts.jsx';

export default function Analytics() {
  const [days, setDays] = useState(30);
  const { withAccount, selected, many, byId } = useAccounts();
  const { data: cmp } = useApi(many && !selected ? `/analytics/accounts?days=${days}` : null, { deps: [days] });
  const { data, error } = useApi(withAccount(`/analytics?days=${days}`), { deps: [days] });
  return (
    <>
      <PageHead title="Sales analytics" sub="From orders, payments and chats recorded in the system. Revenue counts only orders the customer confirmed (product price, not the advance).">
        <select className="select" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[7, 30, 90, 180, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}
        </select>
      </PageHead>
      <ErrorBox error={error} />
      {selected && <p className="muted small" style={{ marginTop: 0 }}>Only {byId(selected)?.name}.</p>}
      {!data ? <Spinner /> : <Body data={data} />}
      {cmp && <div style={{ marginTop: 14 }}><AccountComparison data={cmp} /></div>}
    </>
  );
}

function Body({ data }) {
  const revenue = data.daily.reduce((s, d) => s + Number(d.revenue), 0);
  const orders = data.daily.reduce((s, d) => s + Number(d.orders), 0);
  const conv = Number(data.conversion.conversations) ? (Number(data.conversion.converted) / Number(data.conversion.conversations)) * 100 : 0;
  const ms = data.messageStats;
  const daily = data.daily.map((d) => ({ ...d, label: d.day.slice(5) }));
  return (
    <>
      <div className="grid stats">
        <Stat label="Revenue" value={pkr(revenue)} sub={`${num(orders)} orders placed`} />
        <Stat label="Average order value" value={pkr(orders ? revenue / orders : 0)} />
        <Stat label="Chat → order conversion" value={`${conv.toFixed(1)}%`} sub={`${num(data.conversion.converted)} of ${num(data.conversion.conversations)} active chats`} />
        <Stat label="Messages handled" value={num(Number(ms.ai) + Number(ms.admin) + Number(ms.system))} sub={`${num(ms.ai)} AI · ${num(ms.admin)} team · ${num(ms.system)} automatic`} />
        <Stat label="Failed deliveries" value={num(ms.failed)} sub="Check WhatsApp settings if this grows" />
      </div>
      <div className="grid two" style={{ marginTop: 14 }}>
        <div className="card"><div className="card-head"><h2>Revenue per day</h2></div>
          <ColumnChart data={daily} valueKey="revenue" labelKey="label" format={pkr} ariaLabel="Revenue per day" tone="teal" /></div>
        <div className="card"><div className="card-head"><h2>New customers per day</h2></div>
          <ColumnChart data={daily} valueKey="new_customers" labelKey="label" ariaLabel="New customers per day" /></div>
      </div>
      <div className="grid two" style={{ marginTop: 14 }}>
        <div className="card"><div className="card-head"><h2>Top products (units sold)</h2></div>
          {data.topProducts.length ? <HBars rows={data.topProducts.map((p) => ({ ...p, label: `${p.product_name} (${p.sku})` }))} label="label" value="units" tone="violet" /> : <Empty icon="👟">No sales yet.</Empty>}
        </div>
        <div className="card"><div className="card-head"><h2>Orders by city</h2></div>
          {data.cities.length ? <HBars rows={data.cities} label="city" value="orders" tone="pink" /> : <Empty icon="📍">No orders yet.</Empty>}
        </div>
      </div>
      <div className="card" style={{ marginTop: 14 }}><div className="card-head"><h2>Orders by status</h2></div>
        {data.statusBreakdown.length ? <HBars rows={data.statusBreakdown.map((s) => ({ ...s, label: STATUS_LABELS[s.status] || s.status }))} label="label" value="count" tone="violet" /> : <Empty>No orders in this period.</Empty>}
      </div>
      <Intelligence data={data} />
    </>
  );
}

const FUNNEL = [
  ['inquiries', 'Customers who wrote'], ['orders_started', 'Orders started'], ['details_complete', 'Delivery details complete'],
  ['payment_requested', 'Payment account sent'], ['payment_submitted', 'Payment proof sent'], ['payment_verified', 'Advance verified'],
  ['confirmed', 'Confirmed by customer'], ['delivered', 'Delivered'],
];
const DISPATCH = ['confirmed', 'preparing_dispatch', 'dispatched', 'in_transit', 'delivered', 'returned'];

function Intelligence({ data }) {
  const { funnel, payments: p, media: m, channels: ch, voice: v } = data;
  if (!funnel) return null;
  const top = Number(funnel.inquiries) || 0;
  return (
    <>
      <h2 style={{ margin: '22px 0 10px' }}>Sales workflow</h2>
      <div className="grid two">
        <div className="card"><div className="card-head"><h2>Conversion funnel</h2><span className="muted small">advance + COD orders</span></div>
          <div className="table-wrap"><table><tbody>
            {FUNNEL.map(([k, label], i) => {
              const n = Number(funnel[k]) || 0;
              const prev = i ? Number(funnel[FUNNEL[i - 1][0]]) || 0 : n;
              return (
                <tr key={k}><td>{label}</td><td className="right nowrap"><strong>{num(n)}</strong></td>
                  <td className="right faint small nowrap">{i === 0 ? '' : prev ? `${Math.round((n / prev) * 100)}% of previous` : '—'}</td>
                  <td className="right faint small nowrap">{top && i ? `${((n / top) * 100).toFixed(1)}% of chats` : ''}</td></tr>
              );
            })}
          </tbody></table></div>
        </div>
        <div className="card"><div className="card-head"><h2>Advance payments</h2></div>
          <div className="grid stats" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
            <Stat label="Waiting for payment" value={num(p.pending)} />
            <Stat label="To verify" value={num(p.awaiting_verification)} />
            <Stat label="Verified" value={num(p.verified)} sub={pkr(p.verified_amount)} />
            <Stat label="Rejected" value={num(p.rejected)} />
            <Stat label="Re-used proofs blocked" value={num(p.duplicates_blocked)} sub="Old screenshots / TIDs" />
          </div>
        </div>
      </div>
      <div className="grid two" style={{ marginTop: 14 }}>
        <div className="card"><div className="card-head"><h2>Retail vs wholesale</h2></div>
          <dl className="kv">
            <dt>Retail</dt><dd>{num(ch.retail_orders)} orders · {pkr(ch.retail_sales)}</dd>
            <dt>Wholesale</dt><dd>{num(ch.wholesale_orders)} orders · {pkr(ch.wholesale_sales)}</dd>
            <dt>Wholesale inquiries</dt><dd>{num(ch.wholesale_inquiries)} new leads</dd>
          </dl>
        </div>
        <div className="card"><div className="card-head"><h2>Dispatch</h2><span className="muted small">orders that reached each step</span></div>
          <HBars rows={DISPATCH.map((k) => ({ label: STATUS_LABELS[k], count: data.dispatch[k] || 0 }))} label="label" value="count" tone="orange" />
        </div>
      </div>
      <div className="grid two" style={{ marginTop: 14 }}>
        <div className="card"><div className="card-head"><h2>Product interest</h2><span className="muted small">customers who asked</span></div>
          {data.productInterest.length ? (
            <div className="table-wrap"><table>
              <thead><tr><th>Product</th><th className="right">Customers</th><th className="right">Views</th><th className="right">Photos sent</th></tr></thead>
              <tbody>{data.productInterest.map((r) => (
                <tr key={r.sku}><td>{r.name}<div className="faint small mono">{r.sku}</div></td><td className="right">{num(r.customers)}</td><td className="right">{num(r.views)}</td><td className="right">{num(r.photos_sent)}</td></tr>
              ))}</tbody>
            </table></div>
          ) : <Empty icon="👟">No product views yet.</Empty>}
        </div>
        <div className="card"><div className="card-head"><h2>Photos &amp; videos sent</h2></div>
          <dl className="kv">
            <dt>Photos delivered</dt><dd>{num(m.photos_sent)}{m.photo_success_rate != null ? ` · ${m.photo_success_rate}% success` : ''}</dd>
            <dt>Photos failed</dt><dd>{num(m.photos_failed)}</dd>
            <dt>Videos</dt><dd>{num(m.videos_sent)} sent · {num(m.videos_failed)} failed</dd>
            <dt>Customer photo matches</dt><dd>{num(m.photo_matches_found)} found of {num(m.photo_matches)} photos checked</dd>
          </dl>
        </div>
      </div>
      <div className="grid two" style={{ marginTop: 14 }}>
        <div className="card"><div className="card-head"><h2>Voice notes</h2></div>
          <dl className="kv">
            <dt>Received</dt><dd>{num(v.received)} ({Number(v.seconds_received) < 120 ? `${num(v.seconds_received)} s` : `${num(Math.round(Number(v.seconds_received) / 60))} min`} of audio)</dd>
            <dt>Transcribed</dt><dd>{num(v.transcribed)}</dd>
            <dt>Voice replies</dt><dd>{num(v.replies_sent)} sent · {num(v.replies_failed)} failed · {num(v.replies_skipped)} answered in text</dd>
          </dl>
          {v.languages.length > 0 && <div style={{ marginTop: 10 }}><HBars rows={v.languages.map((l) => ({ ...l, label: LANGUAGE_NAMES[l.language] || l.language }))} label="label" value="count" tone="teal" /></div>}
        </div>
        <div className="card"><div className="card-head"><h2>Customer languages</h2><span className="muted small">active chats</span></div>
          {data.languages.length ? <HBars rows={data.languages.map((l) => ({ ...l, label: LANGUAGE_NAMES[l.language] || l.language }))} label="label" value="count" tone="teal" /> : <Empty>No chats in this period.</Empty>}
        </div>
      </div>
      <div className="card" style={{ marginTop: 14 }}><div className="card-head"><h2>API errors</h2><span className="muted small">WhatsApp, AI, media and payment integrations</span></div>
        {data.errors.length ? (
          <div className="table-wrap"><table>
            <thead><tr><th>Source</th><th className="right">Count</th><th>Last</th></tr></thead>
            <tbody>{data.errors.map((e) => <tr key={e.source}><td className="mono small">{e.source}</td><td className="right">{num(e.count)}</td><td className="faint small">{dateTime(e.last_at)}</td></tr>)}</tbody>
          </table></div>
        ) : <Empty icon="✅">No errors recorded in this period.</Empty>}
      </div>
    </>
  );
}
