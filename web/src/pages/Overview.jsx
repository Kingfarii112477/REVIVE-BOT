import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Bot, Coins, CreditCard, Handshake, MessageCircleMore, Package, ShoppingCart, TrendingUp, UserRound, UsersRound, Zap } from 'lucide-react';
import { AccountBadge, AccountSwitcher, useAccounts } from '../lib/accounts.jsx';
import { useApi } from '../lib/hooks.js';
import { useCan } from '../lib/admin.js';
import { AccountComparison } from '../components/AccountComparison.jsx';
import { num, pkr, timeAgo } from '../lib/format.js';
import { Banner } from '../components/Brand.jsx';
import { Empty, ErrorBox, OrderStatus, PageHead, PeriodSelect, Spinner, Stat } from '../components/ui.jsx';
import { ColumnChart } from '../components/Charts.jsx';

export default function Overview() {
  const { withAccount, selected, many, byId } = useAccounts();
  const seeAnalytics = useCan('analytics');
  const [days, setDays] = useState(30);
  const [cmpDays, setCmpDays] = useState(30);
  const { data, error } = useApi(withAccount(`/overview?days=${days}`), { interval: 15000 });
  const { data: an } = useApi(seeAnalytics ? withAccount(`/analytics?days=${days}`) : null);
  const { data: cmp } = useApi(seeAnalytics && many && !selected ? `/analytics/accounts?days=${cmpDays}` : null);
  const top = <><Banner /><AccountSwitcher /></>;
  if (error) return <>{top}<ErrorBox error={error} /></>;
  if (!data) return <>{top}<Spinner /></>;
  const { conversations: c, customers: cu, orders: o, wholesale: w, handovers: h } = data;
  return (
    <>
      {top}
      <PageHead title="Overview" icon={TrendingUp} sub={selected ? `Only ${byId(selected)?.name}. Stock is shared by all accounts.` : many ? 'All WhatsApp accounts together.' : 'Your WhatsApp sales operation at a glance.'}>
        <PeriodSelect value={days} onChange={(d) => { setDays(d); setCmpDays(d); }} label="Period for new customers, revenue and charts" />
      </PageHead>
      {Number(h.active) > 0 && (
        <div className="strip">
          <Zap aria-hidden="true" />
          <span>{num(h.active)} conversation{h.active > 1 ? 's' : ''} waiting for a human.</span>
          <Link to="/handover">Open human takeover<ArrowRight aria-hidden="true" /></Link>
        </div>
      )}
      <div className="grid stats tiles">
        <Stat icon={MessageCircleMore} label="Total conversations" value={num(c.total)} sub={`${num(c.active_24h)} active in last 24h`} />
        <Stat icon={UsersRound} label={`New customers (${data.days} days)`} value={num(cu.new_period)} sub={`${num(cu.new_24h)} today · ${num(cu.total)} total`} />
        <Stat icon={Bot} label="AI-handled conversations" value={num(c.ai_handled)} sub={`${num(c.ai_mode)} currently on AI`} />
        <Stat icon={UserRound} label="Human-handled conversations" value={num(c.human_handled)} sub={`${num(c.human_mode)} currently with team`} />
        <Stat icon={ShoppingCart} label="Orders in progress" value={num(o.pending)} sub={`${num(o.payment_pending)} awaiting payment · ${num(o.awaiting_approval)} awaiting customer approval`} />
        <Stat icon={CreditCard} label="Payments to verify" value={num(o.payment_verification)} sub="Screenshot / transaction ID received" />
        <Stat icon={Package} label="Confirmed orders" value={num(o.confirmed)} sub={`${num(o.processing)} preparing · ${num(o.dispatched)} shipping · ${num(o.delivered)} delivered`} />
        <Stat icon={Coins} label="Revenue (confirmed orders)" value={pkr(o.revenue)} sub={`${pkr(o.revenue_period)} last ${data.days} days · ${pkr(o.revenue_paid)} advances verified`} />
        <Stat icon={Handshake} label="Wholesale leads" value={num(w.total)} sub={`${num(w.new)} new`} />
      </div>

      {cmp && <div style={{ marginTop: 14 }}><AccountComparison data={cmp} days={cmpDays} onDays={setCmpDays} /></div>}
      {seeAnalytics && <div className="grid two" style={{ marginTop: 14 }}>
        <div className="card">
          <div className="card-head"><h2>Orders per day</h2><span className="muted small">Last {days} days</span></div>
          {an ? <ColumnChart data={an.daily.map((d) => ({ ...d, label: d.day.slice(5) }))} valueKey="orders" labelKey="label" ariaLabel="Orders per day" tone="violet" /> : <Spinner />}
        </div>
        <div className="card">
          <div className="card-head"><h2>Customer messages per day</h2><span className="muted small">Last {days} days</span></div>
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
                    <td className="nowrap">{pkr(r.total)}</td>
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
