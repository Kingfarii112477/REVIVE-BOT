import { useState } from 'react';
import { api } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { useAdmin } from '../lib/admin.js';
import { ACCOUNT_STATUS, accountTone, useAccounts } from '../lib/accounts.jsx';
import { dateTime, num, timeAgo } from '../lib/format.js';
import { Badge, Empty, ErrorBox, Field, Modal, PageHead, Spinner, Switch, useToast } from '../components/ui.jsx';

// Meta's free service messages per number and month since October 2026. After that each reply costs money.
const FREE_REPLIES = 1000;

export default function WhatsAppAccounts() {
  const toast = useToast();
  const owner = useAdmin()?.role === 'owner';
  const shared = useAccounts();
  const { data, error, reload } = useApi('/accounts', { interval: 20000 });
  const { data: integ } = useApi('/integrations');
  const { data: logs } = useApi('/logs/errors', { interval: 30000 });
  const [connect, setConnect] = useState(null);
  const [tpls, setTpls] = useState(null);
  const [busy, setBusy] = useState(null);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner />;
  const refresh = () => { reload(); shared.reload(); };
  const act = async (key, fn, ok) => {
    setBusy(key);
    try {
      const r = await fn();
      const msg = typeof ok === 'function' ? ok(r) : ok;
      if (msg) toast(msg.text || msg, msg.err ? 'err' : undefined);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(null);
      refresh();
    }
  };
  const check = (a) => act(`check${a.id}`, () => api.post(`/accounts/${a.id}/check`), (r) => (r.ok ? `${a.name}: connected` : { text: `${a.name}: ${r.error}`, err: true }));
  const checkAll = () => act('all', () => api.post('/accounts/check'), ({ results }) => {
    const ok = results.filter((r) => r.ok).length;
    return `${ok} of ${results.length} accounts are connected`;
  });
  const copy = (t) => navigator.clipboard?.writeText(t).then(() => toast('Copied'));
  return (
    <>
      <PageHead title="WhatsApp accounts" sub="Up to five numbers, one AI. Products, stock, prices, policies and automation are shared; customers and chats stay separate for each number.">
        <button className="btn" disabled={busy === 'all'} onClick={checkAll}>{busy === 'all' ? 'Checking…' : 'Check all'}</button>
      </PageHead>
      <div className="acc-grid">
        {data.accounts.map((a) => (
          <AccountCard key={a.id} a={a} owner={owner} busy={busy} onConnect={() => setConnect(a)} onCheck={() => check(a)} onTemplates={() => setTpls(a)}
            onRename={(name) => act(`name${a.id}`, () => api.patch(`/accounts/${a.id}`, { name }), 'Name saved')}
            onEnabled={(enabled) => (enabled || window.confirm(`Switch ${a.name} off? New messages are still saved, but nobody gets an answer from this number until you switch it on.`))
              && act(`on${a.id}`, () => api.patch(`/accounts/${a.id}`, { enabled }), enabled ? `${a.name} is on` : `${a.name} is off`)}
            onDisconnect={() => window.confirm(`Disconnect ${a.name}? Its access token is deleted. Customers, chats and orders stay.`)
              && act(`off${a.id}`, () => api.post(`/accounts/${a.id}/disconnect`), `${a.name} disconnected`)} />
        ))}
      </div>

      <div className="grid two" style={{ marginTop: 14 }}>
        <div className="card stack">
          <h2>Webhook (the same for all numbers)</h2>
          <Field label="Callback URL" hint="Meta App → WhatsApp → Configuration. Subscribe to the field: messages">
            <div className="row"><div className="code grow">{data.webhook?.url}</div><button className="btn sm" onClick={() => copy(data.webhook?.url)}>Copy</button></div>
          </Field>
          <div className="spread small"><span>Verify token</span>{data.webhook?.verify_token_set ? <Badge tone="good">Set</Badge> : <Badge tone="bad">Missing</Badge>}</div>
          <div className="spread small"><span>App secret (checks that messages really come from Meta)</span>{data.webhook?.app_secret_set ? <Badge tone="good">Set</Badge> : <Badge tone="bad">Missing</Badge>}</div>
          <p className="faint small">Each message carries the ID of the number that received it. The reply always leaves from that same number. Messages for a number that is not in this list are ignored.</p>
        </div>
        <div className="card">
          <h2 style={{ marginBottom: 8 }}>Shared services</h2>
          {integ ? [['Gemini AI', integ.status.gemini], ['Cloudinary (photos)', integ.status.cloudinary], ['Database', integ.status.database]].map(([l, ok]) => (
            <div key={l} className="spread" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}><span>{l}</span>{ok ? <Badge tone="good">Configured</Badge> : <Badge tone="bad">Missing</Badge>}</div>
          )) : <Spinner />}
          {integ && <dl className="kv" style={{ marginTop: 10 }}><dt>Graph API</dt><dd className="mono">{integ.whatsapp.apiVersion}</dd><dt>Gemini model</dt><dd className="mono">{integ.gemini.model}</dd><dt>Cron URL</dt><dd className="mono">{integ.cronUrl}</dd></dl>}
        </div>
      </div>

      <div className="card pad0" style={{ marginTop: 14 }}>
        <div className="card-head" style={{ padding: '14px 16px 0' }}><h2>Recent errors</h2><span className="faint small">Last 30 days</span></div>
        {!logs ? <Spinner /> : logs.length === 0 ? <p className="faint small" style={{ padding: '0 16px 14px' }}>No errors logged.</p> : (
          <div className="table-wrap" style={{ maxHeight: 360, overflow: 'auto' }}><table><tbody>
            {logs.map((l) => <tr key={l.id}><td className="faint small nowrap">{dateTime(l.created_at)}</td><td className="mono">{l.source}</td><td className="small">{l.message}</td></tr>)}
          </tbody></table></div>
        )}
      </div>
      {owner && <Backup />}
      {owner && <AuditLog />}
      {connect && <ConnectModal account={connect} webhook={data.webhook} onClose={() => { setConnect(null); refresh(); }} />}
      {tpls && <TemplatesModal account={tpls} accounts={data.accounts} onClose={() => setTpls(null)} />}
    </>
  );
}

function AccountCard({ a, owner, busy, onConnect, onCheck, onTemplates, onRename, onEnabled, onDisconnect }) {
  const [name, setName] = useState(null);
  const soon = a.token_expires_at && new Date(a.token_expires_at) - Date.now() < 7 * 864e5;
  return (
    <div className={`card acc-card acc-${a.id} ${a.configured ? '' : 'empty-slot'}`}>
      <div className="spread">
        {name === null ? (
          <h2 className="row ellipsis"><b className="acc-num">{a.id}</b><span className="ellipsis">{a.name}</span>
            {owner && <button className="btn ghost sm" aria-label={`Rename ${a.name}`} onClick={() => setName(a.name)}>✎</button>}</h2>
        ) : (
          <form className="row grow" onSubmit={(e) => { e.preventDefault(); if (name.trim() && name.trim() !== a.name) onRename(name.trim()); setName(null); }}>
            <input className="input" autoFocus aria-label="Account name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            <button className="btn sm primary">Save</button>
          </form>
        )}
        <Badge tone={accountTone(a)}>{a.enabled ? ACCOUNT_STATUS[a.status] || a.status : 'Switched off'}</Badge>
      </div>
      {a.configured ? (
        <>
          <div className="acc-number">{a.display_phone || '—'}</div>
          <div className="faint small">{a.verified_name || 'Press “Check” to load the details from Meta'}</div>
          <dl className="kv small" style={{ marginTop: 10 }}>
            <dt>Phone Number ID</dt><dd className="mono">{a.phone_number_id}</dd>
            <dt>Business account</dt><dd className="mono">{a.waba_id || '—'}</dd>
            <dt>Access token</dt><dd className="mono">{a.token_hint}{a.source === 'environment' && <span className="faint"> (Netlify variable)</span>}</dd>
            <dt>Token ends</dt><dd>{a.token_expires_at ? <span style={{ color: soon ? 'var(--t-bad)' : undefined }}>{dateTime(a.token_expires_at)}</span> : 'No end date reported'}</dd>
            <dt>Quality</dt><dd>{a.quality_rating || '—'}</dd>
            <dt>Replies this month</dt><dd style={{ color: a.replies_this_month >= FREE_REPLIES ? 'var(--t-warn)' : undefined }} title="Counted by this system: AI, automatic and team replies. Each photo counts as one.">{num(a.replies_this_month)} of about {num(FREE_REPLIES)} free</dd>
            <dt>Last message in</dt><dd>{timeAgo(a.last_webhook_at)}</dd>
            <dt>Last sent OK</dt><dd>{timeAgo(a.last_ok_at)}</dd>
          </dl>
          {a.status !== 'connected' && a.last_error && <div className="alert err small" style={{ marginTop: 10 }}>{a.last_error}<div className="faint">{timeAgo(a.last_error_at)}</div></div>}
          <div className="row wrap" style={{ marginTop: 12 }}>
            <button className="btn sm" disabled={busy === `check${a.id}`} onClick={onCheck}>{busy === `check${a.id}` ? 'Checking…' : 'Check'}</button>
            <button className="btn sm" onClick={onTemplates}>Templates</button>
            {owner && <button className="btn sm" onClick={onConnect}>New token</button>}
            {owner && a.source !== 'environment' && <button className="btn sm danger" onClick={onDisconnect}>Disconnect</button>}
          </div>
          {owner && <div style={{ marginTop: 12 }}><Switch checked={a.enabled} onChange={onEnabled} label="Answer customers on this number" /></div>}
        </>
      ) : (
        <div className="stack" style={{ marginTop: 12 }}>
          <p className="muted small" style={{ margin: 0 }}>No number connected. It will use the same AI, products and stock as your other numbers.</p>
          {owner ? <button className="btn primary" onClick={onConnect}>Connect a number</button> : <span className="faint small">Only the owner can connect a number.</span>}
        </div>
      )}
    </div>
  );
}

function ConnectModal({ account, webhook, onClose }) {
  const toast = useToast();
  const [f, setF] = useState({ phone_number_id: account.phone_number_id || '', waba_id: account.waba_id || '', access_token: '', app_secret: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [pin, setPin] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value.trim() });
  const save = async (confirm = false) => {
    setBusy(true);
    setError(null);
    try {
      setDone(await api.post(`/accounts/${account.id}/connect`, { ...f, confirm_number_change: confirm }));
    } catch (e) {
      if (e.status === 428 && window.confirm(`${e.message}\n\nContinue anyway?`)) { setBusy(false); return save(true); }
      if (e.status !== 428) setError(e);
    }
    setBusy(false);
  };
  const register = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/accounts/${account.id}/register`, { pin });
      toast(r.ok ? 'Number registered' : r.error, r.ok ? undefined : 'err');
      setPin('');
    } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  if (done) {
    return (
      <Modal title={`${done.account.name} is connected`} onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Done</button>}>
        <div className="stack">
          <div className="alert ok">Meta confirmed the number <strong>{done.account.display_phone}</strong> ({done.account.verified_name}).</div>
          {done.warnings.map((w) => <div key={w} className="alert warn">{w}</div>)}
          <p className="muted small" style={{ margin: 0 }}>Last test: send “Salam” to this number from another phone. The chat must appear under {done.account.name} and get an answer.</p>
          <details><summary className="small">Meta says the number is not registered?</summary>
            <p className="muted small">Only for a new number that is not used in the WhatsApp Business app on a phone. Choose a 6-digit PIN and keep it safe.</p>
            <div className="row"><input className="input" style={{ maxWidth: 140 }} inputMode="numeric" maxLength={6} placeholder="6-digit PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
              <button className="btn sm" disabled={busy || pin.length !== 6} onClick={register}>Register number</button></div>
          </details>
        </div>
      </Modal>
    );
  }
  const valid = /^\d{5,}$/.test(f.phone_number_id) && /^\d{5,}$/.test(f.waba_id) && f.access_token.length >= 20;
  return (
    <Modal title={`Connect ${account.name}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!valid || busy} onClick={() => save()}>{busy ? 'Checking with Meta…' : 'Check and connect'}</button></>}>
      <div className="stack">
        <p className="muted small" style={{ margin: 0 }}>You find the two IDs in Meta → WhatsApp Manager → Phone numbers. The token is a permanent <strong>System User</strong> token with <span className="mono">whatsapp_business_messaging</span> and <span className="mono">whatsapp_business_management</span>.</p>
        <ErrorBox error={error} />
        <Field label="Phone Number ID" hint="Not the phone number itself"><input className="input mono" inputMode="numeric" value={f.phone_number_id} onChange={set('phone_number_id')} /></Field>
        <Field label="WhatsApp Business Account ID (WABA ID)"><input className="input mono" inputMode="numeric" value={f.waba_id} onChange={set('waba_id')} /></Field>
        <Field label="Access token" hint="Checked with Meta, stored encrypted, never shown again. Do not send it to anyone in a chat."><input className="input mono" type="password" autoComplete="off" value={f.access_token} onChange={set('access_token')} /></Field>
        <details open={Boolean(account.own_app_secret)}>
          <summary className="small">This number uses another Meta app</summary>
          <div className="stack" style={{ marginTop: 10 }}>
            <Field label="App secret of that app" hint="Leave empty when all numbers use your main app."><input className="input mono" type="password" autoComplete="off" value={f.app_secret} onChange={set('app_secret')} /></Field>
            <p className="faint small" style={{ margin: 0 }}>In that app, also set the webhook to <span className="mono">{webhook?.url}</span> with the same verify token.</p>
          </div>
        </details>
      </div>
    </Modal>
  );
}

const TPL_TONE = { APPROVED: 'good', REJECTED: 'bad', PAUSED: 'bad', DISABLED: 'bad' };
function TemplatesModal({ account, accounts, onClose }) {
  const toast = useToast();
  const { data, error } = useApi(`/accounts/${account.id}/templates`);
  const [busy, setBusy] = useState(null);
  const others = accounts.filter((a) => a.configured && a.id !== account.id && a.waba_id !== account.waba_id);
  const copy = async (t) => {
    setBusy(t.name);
    try {
      const { results } = await api.post('/campaigns/templates/copy', { from: account.id, to: others.map((a) => a.id), name: t.name, language: t.language });
      const bad = results.filter((r) => !r.ok);
      toast(bad.length ? bad.map((r) => `Account ${r.account_id}: ${r.error}`).join(' · ') : 'Sent to Meta for approval on the other accounts', bad.length ? 'err' : undefined);
    } catch (e) { toast(e.message, 'err'); }
    setBusy(null);
  };
  return (
    <Modal title={`Templates of ${account.name}`} wide onClose={onClose}>
      <p className="muted small" style={{ marginTop: 0 }}>Meta approves templates per business account. To use one on other numbers, copy it there and wait for approval.</p>
      <ErrorBox error={error || (data && !data.ok && { message: data.error })} />
      {!data ? !error && <Spinner /> : !data.templates.length ? data.ok && <Empty icon="📄">No templates yet. Create them in WhatsApp Manager.</Empty> : (
        <div className="table-wrap"><table><thead><tr><th>Template</th><th>Status</th><th /></tr></thead><tbody>
          {data.templates.map((t) => (
            <tr key={`${t.name}${t.language}`}>
              <td><span className="mono">{t.name}</span> <span className="faint small">{t.language} · {t.category}</span><div className="small muted">{t.body}</div></td>
              <td><Badge tone={TPL_TONE[t.status] || 'warn'}>{t.status}</Badge></td>
              <td className="right nowrap">{others.length > 0 && t.status === 'APPROVED' && <button className="btn sm" disabled={busy === t.name} onClick={() => copy(t)}>Copy to other accounts</button>}</td>
            </tr>
          ))}
        </tbody></table></div>
      )}
    </Modal>
  );
}

function Backup() {
  const toast = useToast();
  const { data } = useApi('/backup/status');
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/backup', { method: 'POST', headers: { 'x-revive-admin': '1' }, credentials: 'same-origin' });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Backup failed (${res.status})`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'revive-backup.rvbk';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="spread"><h2>Backup</h2><button className="btn sm" disabled={busy} onClick={download}>{busy ? 'Preparing…' : 'Download now'}</button></div>
      <p className="muted small" style={{ marginBottom: 0 }}>{data?.created_at ? `Last automatic backup: ${dateTime(data.created_at)}.` : 'No automatic backup yet. It runs once a day.'} The file is encrypted and holds customers, chats, orders, products and settings of all accounts. Only JWT_SECRET from your Netlify settings opens it, so never change or lose that value.</p>
    </div>
  );
}

function AuditLog() {
  const { data } = useApi('/audit?limit=100');
  return (
    <details className="card" style={{ marginTop: 14 }}>
      <summary><strong>Activity log</strong> <span className="faint small">who changed accounts, team, campaigns and settings</span></summary>
      {!data ? <Spinner /> : !data.length ? <p className="faint small">Nothing yet.</p> : (
        <div className="table-wrap" style={{ marginTop: 10, maxHeight: 360, overflow: 'auto' }}><table><tbody>
          {data.map((l) => (
            <tr key={l.id}><td className="faint small nowrap">{dateTime(l.created_at)}</td><td className="small">{l.actor || '—'}</td>
              <td>{l.action.replace(/_/g, ' ')}</td><td className="small muted">{[l.account_name, l.target].filter(Boolean).join(' · ')}</td></tr>
          ))}
        </tbody></table></div>
      )}
    </details>
  );
}
