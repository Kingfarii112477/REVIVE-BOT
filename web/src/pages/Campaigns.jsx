import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { AccountBadge, AccountPicker, useAccounts } from '../lib/accounts.jsx';
import { dateTime, num, phone } from '../lib/format.js';
import { Badge, Empty, ErrorBox, Field, Modal, PageHead, Segmented, Spinner, useToast } from '../components/ui.jsx';

const STATUS = { draft: ['gray', 'Draft'], sending: ['blue', 'Sending'], paused: ['warn', 'Paused'], completed: ['good', 'Completed'], cancelled: ['gray', 'Cancelled'] };
const sum = (results, k) => (results || []).reduce((n, r) => n + Number(r[k] || 0), 0);

export default function Campaigns() {
  const { data, error, reload } = useApi('/campaigns', { interval: 10000 });
  const [edit, setEdit] = useState(null);
  const [open, setOpen] = useState(null);
  return (
    <>
      <PageHead title="WhatsApp campaigns" sub="One offer, sent from the number each customer already knows. Only approved templates, never to people who opted out.">
        <button className="btn primary" onClick={() => setEdit({})}>New campaign</button>
      </PageHead>
      <ErrorBox error={error} />
      <div className="alert info small" style={{ marginBottom: 14 }}>Meta charges for every delivered marketing template. New numbers can also only write to a limited number of people per day. Start with a small group.</div>
      <div className="card pad0">
        {!data ? !error && <Spinner /> : !data.length ? <Empty icon="📣">No campaigns yet.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Campaign</th><th>Accounts</th><th>Status</th><th>Sent</th><th className="hide-sm">Read</th><th className="hide-sm">Failed</th></tr></thead>
            <tbody>{data.map((c) => (
              <tr key={c.id} className="click" onClick={() => (c.status === 'draft' ? setEdit(c) : setOpen(c.id))}>
                <td><strong>{c.name}</strong><div className="faint small">{c.template_name} · {dateTime(c.launched_at || c.created_at)}</div></td>
                <td><div className="row wrap">{c.account_ids.map((id) => <AccountBadge key={id} id={id} />)}</div></td>
                <td><Badge tone={STATUS[c.status][0]}>{STATUS[c.status][1]}</Badge></td>
                <td>{c.status === 'draft' ? '—' : `${num(sum(c.results, 'sent'))} / ${num(sum(c.results, 'total'))}`}</td>
                <td className="hide-sm">{c.status === 'draft' ? '—' : num(sum(c.results, 'read'))}</td>
                <td className="hide-sm">{c.status === 'draft' ? '—' : num(sum(c.results, 'failed'))}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {edit && <Editor campaign={edit} onClose={() => { setEdit(null); reload(); }} onStarted={(id) => { setEdit(null); reload(); setOpen(id); }} />}
      {open && <Results id={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

const REASONS = [['opted_out', 'opted out (STOP)'], ['no_consent', 'have not agreed to offers'], ['sent_recently', 'got this template in the last 7 days'], ['on_another_number', 'get it on another of your numbers']];

function Editor({ campaign, onClose, onStarted }) {
  const toast = useToast();
  const { accounts } = useAccounts();
  const [f, setF] = useState({
    name: campaign.name || '', template_name: campaign.template_name || '', template_language: campaign.template_language || '',
    template_params: campaign.template_params || [], header_image_url: campaign.header_image_url || '',
    account_ids: campaign.account_ids || accounts.filter((a) => a.configured && a.enabled).map((a) => a.id),
    audience: { consent: 'opted_in', buyers: 'any', ...(campaign.audience || {}) },
  });
  const [id, setId] = useState(campaign.id || null);
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const { data: tpl, error: tplError } = useApi('/campaigns/templates');
  const t = tpl?.templates.find((x) => x.name === f.template_name && x.language === f.template_language);
  const set = (k, v) => { setF((x) => ({ ...x, [k]: v })); };
  const aud = (k, v) => { setF((x) => ({ ...x, audience: { ...x.audience, [k]: v } })); };
  const body = useMemo(() => ({
    ...f, name: f.name.trim(), header_image_url: f.header_image_url.trim() || null,
    template_params: Array.from({ length: t ? t.params : f.template_params.length }, (_, i) => (f.template_params[i] || '').trim()),
    audience: Object.fromEntries(Object.entries(f.audience).filter(([, v]) => v !== '' && v !== null && !(Array.isArray(v) && !v.length))),
  }), [f, t]);
  const notApproved = t ? f.account_ids.filter((a) => t.accounts[a] !== 'APPROVED') : [];
  const failed = (tpl?.problems || []).map((p) => p.account_id);
  const ready = f.name.trim().length >= 2 && t && !t.unsupported && f.account_ids.length > 0 && body.template_params.every(Boolean) && (!t.header_image || body.header_image_url);

  const key = JSON.stringify([body.account_ids, body.audience, body.template_name]);
  useEffect(() => {
    setPreview(null);
    if (!ready) return undefined;
    let live = true;
    const h = setTimeout(() => api.post('/campaigns/preview', body).then((p) => live && setPreview(p)).catch((e) => live && setPreview({ error: e.message })), 500);
    return () => { live = false; clearTimeout(h); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, Boolean(ready)]);

  const save = async () => {
    const saved = id ? await api.put(`/campaigns/${id}`, body) : await api.post('/campaigns', body);
    setId(saved.id);
    return saved;
  };
  const run = async (fn) => {
    setBusy(true);
    try { await fn(); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const start = () => run(async () => {
    const n = preview.recipients;
    if (!window.confirm(`Send “${f.name}” to ${n} customer${n === 1 ? '' : 's'} now? Meta charges for each message. This cannot be undone.`)) return;
    const saved = await save();
    await api.post(`/campaigns/${saved.id}/launch`, f.audience.consent === 'all_contacts' ? { consent_note: note.trim() } : {});
    toast('Campaign started');
    onStarted(saved.id);
  });
  const text = t ? t.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => (body.template_params[n - 1] || `{{${n}}}`).replace('{name}', 'Ali').replace('{city}', 'Lahore')) : '';
  const consentOk = f.audience.consent !== 'all_contacts' || note.trim().length >= 5;

  return (
    <Modal title={id ? 'Campaign draft' : 'New campaign'} wide onClose={onClose}
      footer={<>
        {id && <button className="btn danger" style={{ marginRight: 'auto' }} disabled={busy} onClick={() => window.confirm('Delete this draft?') && run(async () => { await api.del(`/campaigns/${id}`); onClose(); })}>Delete</button>}
        <button className="btn" disabled={!ready || busy} onClick={() => run(async () => { await save(); toast('Draft saved'); onClose(); })}>Save draft</button>
        <button className="btn primary" disabled={!ready || busy || !preview?.recipients || notApproved.length > 0 || !consentOk} onClick={start}>{busy ? 'Please wait…' : preview?.recipients ? `Send to ${num(preview.recipients)}` : 'Send'}</button>
      </>}>
      <div className="stack">
        <Field label="Name (only for you)"><input className="input" value={f.name} maxLength={120} placeholder="Eid offer" onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Send from"><AccountPicker value={f.account_ids} onChange={(v) => set('account_ids', v)} disabled={(a) => (!a.configured ? 'Not connected' : !a.enabled ? 'Switched off' : null)} /></Field>
        <Field label="Template" hint="Create templates in WhatsApp Manager. Copy one to your other accounts under WhatsApp accounts → Templates.">
          <select className="select" value={t ? `${t.name}|${t.language}` : ''} onChange={(e) => { const [n, l] = e.target.value.split('|'); setF((x) => ({ ...x, template_name: n || '', template_language: l || '', template_params: [] })); }}>
            <option value="">{tpl ? 'Choose…' : tplError ? 'Templates could not be loaded' : 'Loading from Meta…'}</option>
            {tpl?.templates.map((x) => <option key={`${x.name}|${x.language}`} value={`${x.name}|${x.language}`} disabled={Boolean(x.unsupported)}>{x.name} ({x.language}, {x.category?.toLowerCase()}){x.unsupported ? ` — ${x.unsupported}` : ''}</option>)}
          </select>
        </Field>
        <ErrorBox error={tplError} />
        {tpl?.problems.filter((p) => f.account_ids.includes(p.account_id)).map((p) => <div key={p.account_id} className="alert warn small">{accounts.find((x) => x.id === p.account_id)?.name}: {p.error}. Fix the account or take it out of “Send from”.</div>)}
        {t && notApproved.some((a) => !failed.includes(a)) && <div className="alert warn small">Not approved in: {notApproved.filter((a) => !failed.includes(a)).map((a) => `${accounts.find((x) => x.id === a)?.name} (${t.accounts[a] || 'missing'})`).join(', ')}. Remove these accounts or copy the template there first.</div>}
        {t && t.params > 0 && Array.from({ length: t.params }, (_, i) => (
          <Field key={i} label={`Value for {{${i + 1}}}`} hint={i === 0 ? 'Write {name} for the first name or {city} for the city of each customer.' : null}>
            <input className="input" value={f.template_params[i] || ''} onChange={(e) => { const p = [...f.template_params]; p[i] = e.target.value; set('template_params', p); }} />
          </Field>
        ))}
        {t?.header_image && <Field label="Photo link (https)" hint="This template has a photo at the top. Copy the link from the media library."><input className="input" value={f.header_image_url} onChange={(e) => set('header_image_url', e.target.value)} /></Field>}
        {t && <div className="bubble out" style={{ alignSelf: 'stretch', maxWidth: '100%' }}>{text}</div>}

        <h3>Who gets it</h3>
        <div className="form-grid">
          <Field label="Customer type"><select className="select" value={f.audience.customer_type || ''} onChange={(e) => aud('customer_type', e.target.value)}>
            <option value="">All</option><option value="retail">Retail</option><option value="wholesale">Wholesale</option><option value="general">General</option></select></Field>
          <Field label="Orders"><select className="select" value={f.audience.buyers} onChange={(e) => aud('buyers', e.target.value)}>
            <option value="any">All</option><option value="bought">Bought before</option><option value="not_bought">Never bought</option></select></Field>
          <Field label="City"><input className="input" value={f.audience.city || ''} onChange={(e) => aud('city', e.target.value)} /></Field>
          <Field label="Quiet for at least (days)"><input className="input" type="number" min="1" max="365" value={f.audience.quiet_days || ''} onChange={(e) => aud('quiet_days', e.target.value ? Number(e.target.value) : null)} /></Field>
          <Field label="Tags (comma separated)" full><input className="input" defaultValue={(f.audience.tags || []).join(', ')} placeholder="vip" onChange={(e) => aud('tags', e.target.value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))} /></Field>
        </div>
        <Field label="Permission">
          <Segmented value={f.audience.consent} onChange={(v) => aud('consent', v)} options={[{ value: 'opted_in', label: 'Only customers who agreed' }, { value: 'all_contacts', label: 'All contacts' }]} />
        </Field>
        {f.audience.consent === 'all_contacts' && <Field label="How did these customers agree to receive offers?" hint="Meta requires permission. People who press Block or Report lower the quality of your number and can get it blocked."><input className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>}
        {preview?.error ? <div className="alert err">{preview.error}</div> : preview && (
          <div className="card" style={{ padding: 12 }}>
            <strong>{num(preview.recipients)} customer{preview.recipients === 1 ? '' : 's'} will get this</strong>
            <div className="row wrap" style={{ marginTop: 6 }}>{Object.entries(preview.by_account).map(([a, n]) => <span key={a} className="row small"><AccountBadge id={Number(a)} />{num(n)}</span>)}</div>
            {REASONS.filter(([k]) => preview[k] > 0).map(([k, l]) => <div key={k} className="faint small">{num(preview[k])} left out: {l}</div>)}
          </div>
        )}
      </div>
    </Modal>
  );
}

const R_TONE = { pending: 'gray', sending: 'blue', sent: 'good', failed: 'bad', skipped: 'warn' };
function Results({ id, onClose }) {
  const toast = useToast();
  const { data: c, error, reload } = useApi(`/campaigns/${id}`, { interval: 4000 });
  if (error) return <Modal title="Campaign" onClose={onClose}><ErrorBox error={error} /></Modal>;
  if (!c) return <Modal title="Campaign" onClose={onClose}><Spinner /></Modal>;
  const act = async (a) => {
    if (a === 'cancel' && !window.confirm('Stop this campaign for good? Messages already sent cannot be taken back.')) return;
    try { await api.post(`/campaigns/${id}/${a}`); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Modal title={c.name} wide onClose={onClose} footer={<>
      {['sending', 'paused'].includes(c.status) && <button className="btn danger" onClick={() => act('cancel')}>Stop for good</button>}
      {c.status === 'sending' && <button className="btn" onClick={() => act('pause')}>Pause</button>}
      {c.status === 'paused' && <button className="btn primary" onClick={() => act('resume')}>Continue</button>}
    </>}>
      <div className="stack">
        <div className="row wrap"><Badge tone={STATUS[c.status][0]}>{STATUS[c.status][1]}</Badge><span className="faint small">{c.template_name} · started {dateTime(c.launched_at)}</span></div>
        <div className="table-wrap"><table>
          <thead><tr><th>Account</th><th>Waiting</th><th>Sent</th><th>Delivered</th><th>Read</th><th>Failed</th></tr></thead>
          <tbody>{(c.results || []).map((r) => (
            <tr key={r.account_id}><td><AccountBadge id={r.account_id} full /></td><td>{num(r.waiting)}</td><td>{num(r.sent)}</td><td>{num(r.delivered)}</td><td>{num(r.read)}</td><td>{num(r.failed)}</td></tr>
          ))}</tbody>
        </table></div>
        {c.status === 'sending' && <p className="faint small" style={{ margin: 0 }}>If an account has a problem, its messages wait and are tried again automatically. The other accounts continue.</p>}
        <h3>Delivery log</h3>
        <div className="table-wrap" style={{ maxHeight: 320, overflow: 'auto' }}><table><tbody>
          {c.recipients.map((r) => (
            <tr key={r.id}><td>{r.name || r.profile_name || phone(r.wa_id)}<div className="faint small">{phone(r.wa_id)}</div></td><td><AccountBadge id={r.account_id} /></td>
              <td><Badge tone={R_TONE[r.status]}>{['delivered', 'read', 'failed'].includes(r.message_status) ? r.message_status : r.status}</Badge>{r.error && <div className="small muted">{r.error}</div>}</td><td className="faint small nowrap">{dateTime(r.sent_at)}</td></tr>
          ))}
        </tbody></table></div>
      </div>
    </Modal>
  );
}
