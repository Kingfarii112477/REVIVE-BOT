import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../lib/api.js';
import { AccountBadge, useAccounts } from '../lib/accounts.jsx';
import { useApi } from '../lib/hooks.js';
import { customerName, num, timeAgo } from '../lib/format.js';
import { Badge, Empty, ErrorBox, ModeBadge, PageHead, Spinner, useToast } from '../components/ui.jsx';

export default function AIConversations() {
  const toast = useToast();
  const [intent, setIntent] = useState('');
  const { withAccount } = useAccounts();
  const { data, error, reload } = useApi(withAccount(`/conversations${qs({ mode: 'ai', intent })}`), { interval: 15000, deps: [intent] });
  const [busy, setBusy] = useState(null);
  const run = async (id, path, msg) => {
    setBusy(id);
    try {
      await api.post(`/conversations/${id}/${path}`);
      toast(msg);
      reload();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <PageHead title="AI conversation management" sub="Chats the AI agent is handling right now. Review summaries and step in when needed.">
        <select className="select" value={intent} onChange={(e) => setIntent(e.target.value)}>
          <option value="">All intents</option><option value="retail">Retail</option><option value="wholesale">Wholesale</option>
          <option value="general">General</option><option value="support">Support</option>
        </select>
      </PageHead>
      <ErrorBox error={error} />
      <div className="card pad0">
        {!data ? <Spinner /> : data.length === 0 ? <Empty icon="🤖">No AI-handled conversations.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Customer</th><th>Intent</th><th>AI msgs</th><th>Last activity</th><th>Summary</th><th /></tr></thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id}>
                  <td><Link to={`/conversations/${c.id}`}><strong>{customerName(c)}</strong></Link><div className="row wrap"><ModeBadge mode={c.mode} /><AccountBadge id={c.account_id} /></div></td>
                  <td>{c.intent ? <Badge tone="violet" plain>{c.intent}</Badge> : <span className="faint">—</span>}</td>
                  <td>{num(c.ai_message_count)}</td>
                  <td className="nowrap faint small">{timeAgo(c.last_message_at)}</td>
                  <td className="small muted" style={{ maxWidth: 380, whiteSpace: 'pre-wrap' }}>{c.summary || '—'}</td>
                  <td className="nowrap">
                    <button className="btn sm" disabled={busy === c.id} onClick={() => run(c.id, 'summarize', 'Summary updated')}>Summarise</button>{' '}
                    <button className="btn sm" disabled={busy === c.id} onClick={() => run(c.id, 'takeover', 'Taken over')}>Take over</button>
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
