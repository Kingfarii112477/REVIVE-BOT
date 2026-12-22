import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { AccountBadge, useAccounts } from '../lib/accounts.jsx';
import { useApi } from '../lib/hooks.js';
import { customerName, dateTime, phone } from '../lib/format.js';
import { Badge, Empty, ErrorBox, PageHead, Spinner, useToast } from '../components/ui.jsx';

export default function Handover() {
  const toast = useToast();
  const [status, setStatus] = useState('active');
  const { withAccount } = useAccounts();
  const { data, error, reload } = useApi(withAccount(`/handovers?status=${status}`), { interval: 8000, deps: [status] });
  const resume = async (h, replyNow) => {
    try {
      await api.post(`/conversations/${h.conversation_id}/resume`, { reply_now: replyNow });
      toast('AI automation resumed');
      reload();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  return (
    <>
      <PageHead title="Human takeover" sub="Chats where the AI is paused and a team member must reply. Resume the AI when you are done." />
      <div className="tabs">
        {['active', 'resolved', 'all'].map((s) => <button key={s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)}>{s[0].toUpperCase() + s.slice(1)}</button>)}
      </div>
      <ErrorBox error={error} />
      <div className="card pad0">
        {!data ? <Spinner /> : data.length === 0 ? <Empty icon="✅">No {status === 'all' ? '' : status} handovers.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Customer</th><th>Reason</th><th>Triggered by</th><th>Since</th><th /></tr></thead>
            <tbody>
              {data.map((h) => (
                <tr key={h.id}>
                  <td><strong>{customerName(h)}</strong><div className="faint small">{phone(h.wa_id)}</div><AccountBadge id={h.account_id} /></td>
                  <td><Badge tone="warn" plain>{h.category.replace(/_/g, ' ')}</Badge><div className="small muted" style={{ marginTop: 4 }}>{h.reason}</div></td>
                  <td className="small">{h.triggered_by}</td>
                  <td className="small nowrap">{dateTime(h.created_at)}{h.resolved_at && <div className="faint">resolved {dateTime(h.resolved_at)}</div>}</td>
                  <td className="nowrap">
                    <Link className="btn sm primary" to={`/conversations/${h.conversation_id}`}>Open chat</Link>{' '}
                    {h.status === 'active' && <button className="btn sm" onClick={() => resume(h, false)}>Resume AI</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
    </>
  );
}
