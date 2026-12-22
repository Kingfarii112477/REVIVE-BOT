import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { AccountBadge, useAccounts } from '../lib/accounts.jsx';
import { useApi } from '../lib/hooks.js';
import { dateTime, phone } from '../lib/format.js';
import { Empty, ErrorBox, PageHead, Spinner, useToast } from '../components/ui.jsx';

const STATUSES = ['new', 'contacted', 'negotiating', 'won', 'lost'];

export default function Wholesale() {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const { withAccount } = useAccounts();
  const { data, error, reload } = useApi(withAccount(`/wholesale-leads${status ? `?status=${status}` : ''}`), { interval: 20000, deps: [status] });
  const update = async (id, patch) => {
    try {
      await api.patch(`/wholesale-leads/${id}`, patch);
      toast('Lead updated');
      reload();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  return (
    <>
      <PageHead title="Wholesale leads" sub="Bulk-stock buyers captured by the AI. Pricing and negotiation are handled by your team." />
      <div className="tabs">
        <button className={!status ? 'active' : ''} onClick={() => setStatus('')}>All</button>
        {STATUSES.map((s) => <button key={s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)}>{s}</button>)}
      </div>
      <ErrorBox error={error} />
      <div className="card pad0">
        {!data ? <Spinner /> : data.length === 0 ? <Empty icon="📦">No wholesale leads yet.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Business</th><th>Contact</th><th>City</th><th>Qty</th><th>Categories</th><th>Status</th><th>Notes</th><th /></tr></thead>
            <tbody>
              {data.map((l) => (
                <tr key={l.id}>
                  <td><strong>{l.business_name || '—'}</strong><div className="faint small">{dateTime(l.created_at)}</div><AccountBadge id={l.account_id} /></td>
                  <td>{l.contact_name || l.customer_name || l.profile_name || '—'}<div className="faint small">{l.contact_number || phone(l.wa_id)}</div></td>
                  <td>{l.city || '—'}</td>
                  <td>{l.approx_quantity ?? '—'}</td>
                  <td className="small">{l.categories || '—'}</td>
                  <td>
                    <select className="select" value={l.status} onChange={(e) => update(l.id, { status: e.target.value })}>
                      {STATUSES.map((s) => <option key={s}>{s}</option>)}
                    </select>
                  </td>
                  <td><input className="input" defaultValue={l.notes || ''} placeholder="Add note…" onBlur={(e) => e.target.value !== (l.notes || '') && update(l.id, { notes: e.target.value })} /></td>
                  <td><Link className="btn sm" to={`/conversations/${l.conversation_id}`}>Chat</Link></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
    </>
  );
}
