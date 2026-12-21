import { useState } from 'react';
import { useApi } from '../lib/hooks.js';
import { num, pkr, STATUS_LABELS } from '../lib/format.js';
import { Empty, ErrorBox, PageHead, Spinner, Stat } from '../components/ui.jsx';
import { ColumnChart, HBars } from '../components/Charts.jsx';

export default function Analytics() {
  const [days, setDays] = useState(30);
  const { data, error } = useApi(`/analytics?days=${days}`, { deps: [days] });
  return (
    <>
      <PageHead title="Sales analytics" sub="Based only on orders recorded in the system (pending and cancelled orders excluded from revenue).">
        <select className="select" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[7, 30, 90, 180, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}
        </select>
      </PageHead>
      <ErrorBox error={error} />
      {!data ? <Spinner /> : <Body data={data} />}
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
          <ColumnChart data={daily} valueKey="revenue" labelKey="label" format={pkr} ariaLabel="Revenue per day" /></div>
        <div className="card"><div className="card-head"><h2>New customers per day</h2></div>
          <ColumnChart data={daily} valueKey="new_customers" labelKey="label" ariaLabel="New customers per day" /></div>
      </div>
      <div className="grid two" style={{ marginTop: 14 }}>
        <div className="card"><div className="card-head"><h2>Top products (units sold)</h2></div>
          {data.topProducts.length ? <HBars rows={data.topProducts.map((p) => ({ ...p, label: `${p.product_name} (${p.sku})` }))} label="label" value="units" /> : <Empty icon="👟">No sales yet.</Empty>}
        </div>
        <div className="card"><div className="card-head"><h2>Orders by city</h2></div>
          {data.cities.length ? <HBars rows={data.cities} label="city" value="orders" /> : <Empty icon="📍">No orders yet.</Empty>}
        </div>
      </div>
      <div className="card" style={{ marginTop: 14 }}><div className="card-head"><h2>Orders by status</h2></div>
        {data.statusBreakdown.length ? <HBars rows={data.statusBreakdown.map((s) => ({ ...s, label: STATUS_LABELS[s.status] }))} label="label" value="count" /> : <Empty>No orders in this period.</Empty>}
      </div>
    </>
  );
}
