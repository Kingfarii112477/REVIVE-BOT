import { useState } from 'react';
import { img } from '../../../../netlify/public/shop/lib.js';
import { num, pkr } from '../../lib/format.js';
import { useApi } from '../../lib/hooks.js';
import { ColumnChart, HBars } from '../Charts.jsx';
import { Badge, Empty, ErrorBox, PeriodSelect, Skeleton, Stat } from '../ui.jsx';

const shortDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayBefore = (n) => new Date(Date.now() + 5 * 3600_000 - n * 86_400_000).toISOString().slice(0, 10);
const TOOLS = [['stylist', 'Ask for a shoe'], ['photo', 'Search with a photo'], ['quiz', 'Find my match'], ['battle', 'Sneaker battle votes'], ['size_help', 'Size help'], ['outfit', 'Style an outfit'], ['story', 'Story opened'], ['compare', 'Pairs compared'], ['share', 'Pairs shared'], ['alert', 'Alerts and saved searches']];

/** What customers look at in the shop. Counts come from their phones, orders and money only from the order records. */
export function Insights() {
  const [days, setDays] = useState(30);
  const { data, error } = useApi(`/shop-manage/insights?days=${days}`);
  return (
    <div className="stack">
      <div className="spread wrap">
        <div><h2>Shop numbers</h2><p className="faint small">Counted without names, phone numbers or device IDs.</p></div>
        <PeriodSelect value={days} onChange={setDays} />
      </div>
      <ErrorBox error={error} />
      {!data ? !error && <Skeleton rows={6} /> : !data.since ? <Empty icon="📊">No visit counted yet. The numbers start with the first customer who opens the shop.</Empty> : <Numbers d={data} />}
    </div>
  );
}

function Numbers({ d }) {
  const { now, before, orders } = d;
  // Comparing with a time when nothing was counted yet would look like growth.
  const fair = d.since <= dayBefore(d.days * 2 - 1);
  const was = (k) => (fair ? `${num(before[k])} in the ${d.days} days before` : `counted since ${shortDay(d.since)}`);
  const steps = [['Shop opened', now.visit], ['Pair opened', now.product], ['Put in the bag', now.bag], ['Bag opened to order', now.checkout], ['Order written for WhatsApp', now.order], ['Order in our records', orders.made], ['Confirmed by the team', orders.confirmed], ['Delivered', orders.delivered]].map(([step, n]) => ({ step, n: n || 0 }));
  const tools = TOOLS.map(([k, tool]) => ({ tool, n: now[k] || 0 })).filter((t) => t.n).sort((a, b) => b.n - a.n);
  return (
    <>
      <div className="grid stats">
        <Stat label="Shop opened" value={num(now.visit)} sub={was('visit')} />
        <Stat label="Pairs opened" value={num(now.product)} sub={was('product')} />
        <Stat label="Put in the bag" value={num(now.bag)} sub={was('bag')} />
        <Stat label="Videos watched" value={num(now.video)} sub="3 seconds or more" />
        <Stat label="Orders confirmed" value={num(orders.confirmed)} sub={`of ${num(orders.made)} that started in the shop`} />
        {orders.revenue !== null && <Stat label="Delivered" value={pkr(orders.revenue)} sub={`${num(orders.delivered)} orders, ${num(orders.lost)} cancelled or returned`} />}
      </div>
      <div className="card"><h2>Shop opened, day by day</h2><ColumnChart data={d.daily.map((x) => ({ ...x, label: shortDay(x.day) }))} valueKey="visits" labelKey="label" format={num} ariaLabel={`Visits on each of the last ${d.days} days`} /></div>
      <div className="grid two">
        <div className="card"><h2>From looking to delivered</h2><HBars rows={steps} label="step" value="n" format={num} tone="teal" />
          <p className="faint small">“Written for WhatsApp” means the customer opened the chat with the order. It counts as an order only when the team or the AI saved it.</p></div>
        <div className="card"><h2>Looked at by type</h2>{d.groups.length ? <HBars rows={d.groups} label="type" value="views" format={num} tone="violet" /> : <p className="muted small">Nothing yet.</p>}</div>
      </div>
      <div className="card">
        <h2>Pairs customers want most</h2>
        <p className="faint small">A view counts 1, a save 3, the bag 5, an order message 8.</p>
        {d.pairs.length ? (
          <div className="table-wrap"><table>
            <thead><tr><th>Pair</th><th className="right">Opened</th><th className="right">Video</th><th className="right">Saved</th><th className="right">In bag</th><th className="right">Order message</th></tr></thead>
            <tbody>{d.pairs.map((p) => (
              <tr key={p.sku}>
                <td><div className="row">{p.image && <img className="thumb" src={img(p.image, 96)} alt="" loading="lazy" />}<div><strong>{p.name || 'Deleted product'}</strong><div className="faint small"><span className="mono">{p.sku}</span> {p.name && !p.in_stock && <Badge tone="gray" plain>Sold</Badge>}</div></div></div></td>
                {['views', 'videos', 'wishes', 'bag', 'sent'].map((k) => <td key={k} className="right">{num(p[k])}</td>)}
              </tr>
            ))}</tbody>
          </table></div>
        ) : <p className="muted small">Nothing yet.</p>}
      </div>
      <div className="grid two">
        <div className="card"><h2>What customers search</h2>
          <p className="faint small">A word with no pair is a wish you could buy for.</p>
          {d.searches.length ? <div className="table-wrap"><table><tbody>{d.searches.map((s) => <tr key={s.term}><td>{s.term} {s.empty > 0 && <Badge tone="warn" plain>{s.empty === s.n ? 'No pair found' : `${num(s.empty)} times no pair`}</Badge>}</td><td className="right">{num(s.n)}</td></tr>)}</tbody></table></div> : <p className="muted small">No search yet.</p>}</div>
        <div className="card"><h2>Tools customers use</h2>{tools.length ? <HBars rows={tools} label="tool" value="n" format={num} tone="pink" /> : <p className="muted small">Not used yet.</p>}
          {now.ai > 0 && <p className="faint small">{num(now.ai)} questions were answered by the AI.</p>}</div>
      </div>
    </>
  );
}
