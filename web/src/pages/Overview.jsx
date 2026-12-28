import { Link } from 'react-router-dom';
import { AccountBadge, useAccounts } from '../lib/accounts.jsx';
import { useApi } from '../lib/hooks.js';
import { useCan } from '../lib/admin.js';
import { AccountComparison } from '../components/AccountComparison.jsx';
import { num, pkr, timeAgo } from '../lib/format.js';
import { Empty, ErrorBox, OrderStatus, PageHead, Spinner, Stat } from '../components/ui.jsx';
import { ColumnChart } from '../components/Charts.jsx';

export default function Overview() {
  const { withAccount, selected, many, byId } = useAccounts();
  const seeAnalytics = useCan('analytics');
  const { data, error } = useApi(withAccount('/overview'), { interval: 15000 });
  const { data: an } = useApi(seeAnalytics ? withAccount('/analytics?days=14') : null);
  const { data: cmp } = useApi(seeAnalytics && many && !selected ? '/analytics/accounts?days=30' : null);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner />;
  const { conversations: c, customers: cu, orders: o, wholesale: w, handovers: h } = data;
  return (
    <>
      <PageHead title="Overview" sub={selected ? `Only ${byId(selected)?.name}. Stock is shared by all accounts.` : many ? 'All WhatsApp accounts together.' : 'Your WhatsApp sales operation at a glance.'} />
      {Number(h.active) > 0 && (
        <div className="alert warn" style={{ marginBottom: 14 }}>
          {h.active} conversation{h.active > 1 ? 's' : ''} waiting for a human. <Link to="/handover"><u>Open human takeover →</u></Link>
        </div>
      )}
      <div className="grid stats">
        <Stat label="Total conversations" value={num(c.total)} sub={`${num(c.active_24h)} active in last 24h`} />
        <Stat label="New customers (7 days)" value={num(cu.new_7d)} sub={`${num(cu.new_24h)} today · ${num(cu.total)} total`} />
        <Stat label="AI-handled conversations" value={num(c.ai_handled)} sub={`${num(c.ai_mode)} currently on AI`} />
        <Stat label="Human-handled conversations" value={num(c.human_handled)} sub={`${num(c.human_mode)} currently with team`} />
        <Stat label="Orders in progress" value={num(o.pending)} sub={`${num(o.payment_pending)} awaiting payment · ${num(o.awaiting_approval)} awaiting customer approval`} />
        <Stat label="Payments to verify" value={num(o.payment_verification)} sub="Screenshot / transaction ID received" />
        <Stat label="Confirmed orders" value={num(o.confirmed)} sub={`${num(o.processing)} preparing · ${num(o.dispatched)} shipping · ${num(o.delivered)} delivered`} />
        <Stat label="Revenue (confirmed orders)" value={pkr(o.revenue)} sub={`${pkr(o.revenue_30d)} last 30 days · ${pkr(o.revenue_paid)} advances verified`} />
        <Stat label="Wholesale leads" value={num(w.total)} sub={`${num(w.new)} new`} />
      </div>

      {cmp && <div style={{ marginTop: 14 }}><AccountComparison data={cmp} /></div>}
      {seeAnalytics && <div className="grid two" style={{ marginTop: 14 }}>
        <div className="card">
          <div className="card-head"><h2>Orders per day</h2><span className="muted small">Last 14 days</span></div>
          {an ? <ColumnChart data={an.daily.map((d) => ({ ...d, label: d.day.slice(5) }))} valueKey="orders" labelKey="label" ariaLabel="Orders per day" /> : <Spinner />}
        </div>
        <div className="card">
          <div className="card-head"><h2>Customer messages per day</h2><span className="muted small">Last 14 days</span></div>
          {an ? <ColumnChart data={an.daily.map((d) => ({ ...d, label: d.day.slice(5) }))} valueKey="inbound_messages" labelKey="label" ariaLabel="Inbound messages per day" /> : <Spinner />}
        </div>
      </div>}

      <div className="grid two" style={{ marginTop: 14 }}>
        <div className="card pad0">
          <div className="card-head" style={{ padding: '14px 16px 0' }}><h2>Recent orders</h2><Link className="btn sm" to="/orders">All orders</Link></div>
          {data.recentOrders.length ? (
            <div className="table-wrap"><table>
              <tbody>
                {data.recentOrders.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.order_number}<div><AccountBadge id={r.account_id} /></div></td>
                    <td>{r.customer_name}<div className="faint small">{r.city}</div></td>
                    <td>{pkr(r.total)}</td>
                    <td><OrderStatus status={r.status} /></td>
                    <td className="faint small nowrap">{timeAgo(r.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          ) : <Empty icon="🧾">No orders yet.</Empty>}
        </div>
        <div className="card pad0">
          <div className="card-head" style={{ padding: '14px 16px 0' }}><h2>Low / out of stock</h2><Link className="btn sm" to="/products">Inventory</Link></div>
          {data.lowStock.length ? (
            <div className="table-wrap"><table>
              <tbody>
                {data.lowStock.map((p) => (
                  <tr key={p.id}><td className="mono">{p.sku}</td><td>{p.name}</td><td className="right">{p.quantity} left</td></tr>
                ))}
              </tbody>
            </table></div>
          ) : <Empty icon="👟">Stock levels look healthy.</Empty>}
        </div>
      </div>
    </>
  );
}
