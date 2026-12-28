import { AccountBadge, useAccounts } from '../lib/accounts.jsx';
import { UsersRound } from 'lucide-react';
import { num, pkr } from '../lib/format.js';
import { PeriodSelect } from './ui.jsx';

/** The WhatsApp accounts side by side; a tap on one switches the whole dashboard to it. */
export function AccountComparison({ data, days, onDays }) {
  const { setSelected, byId } = useAccounts();
  const top = Math.max(1, ...data.accounts.map((a) => Number(a.revenue)));
  return (
    <div className="card pad0">
      <div className="card-head compare-head"><h2><UsersRound aria-hidden="true" />Accounts compared</h2>{onDays ? <PeriodSelect value={days} onChange={onDays} label="Period of the comparison" /> : <span className="muted small">Last {data.days} days</span>}</div>
      <div className="table-wrap"><table className="compare">
        <thead><tr><th>Account</th><th>Revenue</th><th>Orders</th><th>Active chats</th><th>New customers</th><th>AI / team replies</th><th>Unread</th><th>Failed</th></tr></thead>
        <tbody>{data.accounts.map((a) => (
          <tr key={a.id} className="click" onClick={() => setSelected(a.id)} style={{ opacity: byId(a.id)?.configured || Number(a.customers) ? 1 : 0.55 }}>
            <td><AccountBadge id={a.id} /></td>
            <td>{pkr(a.revenue)}{Number(a.revenue) > 0 && <div className={`acc-meter acc-${a.id}`}><i style={{ width: `${(Number(a.revenue) / top) * 100}%` }} /></div>}</td>
            <td>{num(a.orders)}<span className="faint small"> · {num(a.open_orders)} open</span></td>
            <td>{num(a.active_conversations)}</td>
            <td>{num(a.new_customers)}<span className="faint small"> of {num(a.customers)}</span></td>
            <td>{num(a.ai_replies)} / {num(a.team_replies)}</td>
            <td>{num(a.unread)}</td>
            <td>{num(a.failed)}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}
