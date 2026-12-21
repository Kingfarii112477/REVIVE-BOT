import { useState } from 'react';
import { api } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { dateTime } from '../lib/format.js';
import { Badge, ErrorBox, PageHead, Spinner, useToast } from '../components/ui.jsx';

const Check = ({ ok, children }) => (
  <div className="spread" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
    <span>{children}</span>{ok ? <Badge tone="good">Configured</Badge> : <Badge tone="bad">Missing</Badge>}
  </div>
);

export default function WhatsAppSettings() {
  const toast = useToast();
  const { data, error } = useApi('/integrations');
  const { data: logs } = useApi('/logs/errors', { interval: 30000 });
  const [test, setTest] = useState(null);
  const [tpls, setTpls] = useState(null);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner />;
  const st = data.status;
  const copy = (t) => navigator.clipboard?.writeText(t).then(() => toast('Copied'));
  const runTest = async () => {
    setTest({ loading: true });
    try { setTest(await api.post('/integrations/whatsapp/test')); } catch (e) { setTest({ ok: false, error: e.message }); }
  };
  const loadTpls = async () => {
    try { setTpls(await api.get('/integrations/whatsapp/templates')); } catch (e) { setTpls({ ok: false, error: e.message, templates: [] }); }
  };
  return (
    <>
      <PageHead title="WhatsApp API settings" sub="Official Meta WhatsApp Cloud API connection. Credentials live in server environment variables, never in the browser." />
      <div className="grid two">
        <div className="card">
          <h2 style={{ marginBottom: 8 }}>Connection checklist</h2>
          <Check ok={st.whatsapp}>Access token + phone number ID</Check>
          <Check ok={st.whatsappWebhook}>Webhook verify token + app secret</Check>
          <Check ok={st.whatsappTemplates}>Business account ID (templates)</Check>
          <Check ok={st.gemini}>Gemini API key</Check>
          <Check ok={st.cloudinary}>Cloudinary (photo uploads)</Check>
          <Check ok={st.database}>Database</Check>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn primary" onClick={runTest} disabled={!st.whatsapp}>Test WhatsApp connection</button>
            <button className="btn" onClick={loadTpls} disabled={!st.whatsappTemplates}>Load templates</button>
          </div>
          {test?.loading && <Spinner />}
          {test && !test.loading && (test.ok
            ? <div className="alert ok" style={{ marginTop: 10 }}>Connected: {test.phone.verified_name} · {test.phone.display_phone_number} · quality {test.phone.quality_rating}</div>
            : <div className="alert err" style={{ marginTop: 10 }}>{test.error}</div>)}
        </div>
        <div className="card stack">
          <h2>Webhook</h2>
          <div className="field"><label>Callback URL (paste in Meta App → WhatsApp → Configuration)</label>
            <div className="row"><div className="code grow">{data.webhookUrl}</div><button className="btn sm" onClick={() => copy(data.webhookUrl)}>Copy</button></div></div>
          <div className="field"><label>Verify token</label><div className="code">{data.whatsapp.verifyTokenSet ? 'Set via WHATSAPP_VERIFY_TOKEN (same value goes in Meta)' : 'Not set'}</div></div>
          <div className="field"><label>Subscribe to webhook field</label><div className="code">messages</div></div>
          <dl className="kv">
            <dt>Phone number ID</dt><dd className="mono">{data.whatsapp.phoneNumberId || '—'}</dd>
            <dt>Business acct ID</dt><dd className="mono">{data.whatsapp.businessAccountId || '—'}</dd>
            <dt>Access token</dt><dd className="mono">{data.whatsapp.accessToken || '—'}</dd>
            <dt>Graph API</dt><dd className="mono">{data.whatsapp.apiVersion}</dd>
            <dt>Gemini model</dt><dd className="mono">{data.gemini.model}</dd>
            <dt>Cron URL</dt><dd className="mono">{data.cronUrl}</dd>
          </dl>
        </div>
      </div>
      {tpls && (
        <div className="card pad0" style={{ marginTop: 14 }}>
          <div className="card-head" style={{ padding: '14px 16px 0' }}><h2>Message templates</h2></div>
          {!tpls.ok && <div className="alert err" style={{ margin: 12 }}>{tpls.error}</div>}
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th><th>Language</th><th>Category</th><th>Status</th></tr></thead>
            <tbody>{tpls.templates.map((t) => (
              <tr key={`${t.name}-${t.language}`}><td className="mono">{t.name}</td><td>{t.language}</td><td>{t.category}</td>
                <td><Badge tone={t.status === 'APPROVED' ? 'good' : t.status === 'REJECTED' ? 'bad' : 'warn'}>{t.status}</Badge></td></tr>
            ))}</tbody>
          </table></div>
        </div>
      )}
      <div className="card pad0" style={{ marginTop: 14 }}>
        <div className="card-head" style={{ padding: '14px 16px 0' }}><h2>Recent errors</h2><span className="faint small">Last 30 days</span></div>
        {!logs ? <Spinner /> : logs.length === 0 ? <p className="faint small" style={{ padding: '0 16px 14px' }}>No errors logged. 🎉</p> : (
          <div className="table-wrap" style={{ maxHeight: 360, overflow: 'auto' }}><table><tbody>
            {logs.map((l) => (
              <tr key={l.id}><td className="faint small nowrap">{dateTime(l.created_at)}</td><td className="mono">{l.source}</td><td className="small">{l.message}</td></tr>
            ))}
          </tbody></table></div>
        )}
      </div>
    </>
  );
}
