import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { AccountBadge, useAccounts } from '../lib/accounts.jsx';
import { useApi } from '../lib/hooks.js';
import { useCan } from '../lib/admin.js';
import { duration, fileSize, uploadWholesaleVideo, VIDEO_STAGES } from '../lib/media.js';
import { dateTime, phone } from '../lib/format.js';
import { Badge, ConfirmDialog, Empty, ErrorBox, Field, Modal, PageHead, Progress, Spinner, useToast } from '../components/ui.jsx';

const STATUSES = ['new', 'contacted', 'negotiating', 'won', 'lost'];

const TOKEN = {
  none: ['gray', 'Not asked yet'], requested: ['warn', 'Details sent'], submitted: ['blue', 'Check account'],
  received: ['good', 'Received'], refunded: ['gray', 'Returned'],
};
const DECISIONS = {
  token: {
    received: ['Token received', 'Have you seen this payment in the real account? The customer is told that the token has arrived and gets the stock videos right away.'],
    rejected: ['Not found', 'The customer is asked to check the payment and send the screenshot and transaction ID again.'],
    refunded: ['Token returned', 'Have you sent the money back? The customer is told that the token was returned, and the lead is closed.'],
  },
  balance: {
    received: ['Full payment received', 'Have you seen this payment in the real account? The customer is told, and the lead is marked as won.'],
    rejected: ['Not found', 'The customer is asked to check the payment and send the screenshot and transaction ID again.'],
  },
};
const money = (v) => `PKR ${Number(v).toLocaleString('en-PK')}`;
const who = (l) => l.business_name || l.contact_name || phone(l.wa_id);

/** One payment of a lead: stage 'token' or 'balance'. */
function PaymentCell({ lead, stage, onDecide, children }) {
  const canPay = useCan('approve_payments');
  const status = lead[`${stage}_status`];
  const amount = lead[`${stage}_amount`];
  const shown = lead[`${stage}_receipt`]?.amount;
  const [tone, label] = TOKEN[status];
  const button = (action) => <button key={action} className="btn sm" onClick={() => onDecide({ lead, stage, action })}>{DECISIONS[stage][action][0]}</button>;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div><Badge tone={tone}>{label}</Badge></div>
      {amount && <div className="small nowrap">{money(amount)}</div>}
      {shown != null && Number(shown) !== Number(amount) && <div className="small">{amount ? '⚠️ ' : ''}Screenshot reads {money(shown)}</div>}
      {lead[`${stage}_reference`] && <div className="mono small">TID {lead[`${stage}_reference`]}</div>}
      {lead[`${stage}_note`] && <div className="small">⚠️ {lead[`${stage}_note`]}</div>}
      {canPay && (
        <div className="row wrap">
          {['requested', 'submitted'].includes(status) && button('received')}
          {status === 'submitted' && button('rejected')}
          {stage === 'token' && status === 'received' && lead.balance_status === 'none' && button('refunded')}
          {children}
        </div>
      )}
    </div>
  );
}

function TrackingDialog({ lead, onDone, onClose }) {
  const toast = useToast();
  const [tracking, setTracking] = useState(lead.tracking_number || '');
  const [amount, setAmount] = useState(lead.balance_amount ? String(Number(lead.balance_amount)) : '');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/wholesale-leads/${lead.id}/tracking`, { tracking_number: tracking, amount });
      toast(r.customer_told ? 'Tracking ID and payment request sent.' : `Saved, but the customer was not told: ${r.reason}`, r.customer_told ? undefined : 'err');
      onDone();
    } catch (e) {
      toast(e.message, 'err');
      setBusy(false);
    }
  };
  return (
    <Modal title={`TCS tracking ID: ${who(lead)}`} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" disabled={busy || tracking.trim().length < 5 || !(Number(amount) > 0)} onClick={send}>{busy ? 'Sending…' : 'Send to customer'}</button>
      </>}>
      <div className="stack">
        <p>The customer gets the tracking ID and is asked to pay the remaining amount in full right away.</p>
        <Field label="TCS tracking ID"><input className="input mono" value={tracking} onChange={(e) => setTracking(e.target.value)} /></Field>
        <Field label="Remaining amount (PKR)" hint={lead.token_amount ? `What is still to be paid. The customer already paid a ${money(lead.token_amount)} token.` : undefined}>
          <input className="input" type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function LotVideos() {
  const toast = useToast();
  const canEdit = useCan('inventory');
  const { data, error, reload } = useApi('/wholesale-videos');
  const [progress, setProgress] = useState(null);
  const [removing, setRemoving] = useState(null);
  const upload = async (file) => {
    if (!file) return;
    setProgress({ stage: 'upload', value: 0 });
    try {
      const r = await uploadWholesaleVideo(file, setProgress);
      if (r.silent) toast('Lot video saved, but without sound: this browser could not keep it. For sound, upload it from Chrome on your phone.', 'err');
      else toast('Lot video saved. Wholesale buyers get it once their token is received.');
      reload();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setProgress(null);
    }
  };
  const remove = async () => {
    try {
      await api.del(`/wholesale-videos/${removing.id}`);
      toast('Video deleted');
      reload();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setRemoving(null);
    }
  };
  return (
    <div className="card stack" style={{ marginBottom: 16 }}>
      <h2>Lot videos</h2>
      <p className="faint small">The AI asks for the token first. When you press “Token received”, the buyer gets the 3 newest videos. When the stock changes, delete the old video and upload a new one.</p>
      <ErrorBox error={error} />
      {data?.length === 0 && <div className="alert warn">No lot video yet. The AI already asks buyers for the token, so upload one now. Without it you have to show the stock in the chat yourself.</div>}
      {data?.length > 0 && (
        <div className="media-grid">
          {data.map((v, i) => (
            <div key={v.id} className="media-tile">
              <div className="frame"><video src={v.url} poster={v.thumbnail_url || undefined} controls preload="none" playsInline /></div>
              <div className="info spread">
                <span className="faint">{[duration(v.duration_sec), fileSize(v.bytes), i > 2 && 'not sent'].filter(Boolean).join(' · ') || 'Video'}</span>
                {canEdit && <button className="btn sm danger" onClick={() => setRemoving(v)}>Delete</button>}
              </div>
            </div>
          ))}
        </div>
      )}
      {canEdit && (progress !== null ? <Progress value={progress.value} label={VIDEO_STAGES[progress.stage]} /> : (
        <div><label className="btn">🎥 Upload lot video
          <input type="file" accept="video/*,.mp4,.mov,.webm,.3gp,.m4v,.avi,.mkv" hidden onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} />
        </label></div>
      ))}
      <p className="faint small">Up to 1 GB each. On WhatsApp the buyer gets the first 90 seconds, so show the best pairs first. A video over 100 MB is cut to those 90 seconds and made smaller on your phone before the upload.</p>
      {removing && <ConfirmDialog title="Delete this lot video?" danger confirmLabel="Delete" onConfirm={remove} onCancel={() => setRemoving(null)}><p>Buyers who already received it keep it in their chat.</p></ConfirmDialog>}
    </div>
  );
}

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
  const [asking, setAsking] = useState(null);
  const [amount, setAmount] = useState('');
  const ask = (a) => { setAmount(String(a.lead[`${a.stage}_amount`] ?? a.lead[`${a.stage}_receipt`]?.amount ?? '')); setAsking(a); };
  const needsAmount = asking?.stage === 'token' && asking.action === 'received';
  const [tracking, setTracking] = useState(null);
  const [busy, setBusy] = useState(false);
  const decide = async () => {
    if (needsAmount && !(Number(amount) > 0)) { toast('Enter the token amount that arrived in the account.', 'err'); return; }
    setBusy(true);
    try {
      const r = await api.post(`/wholesale-leads/${asking.lead.id}/payment`, { stage: asking.stage, action: asking.action, ...(needsAmount ? { amount: Number(amount) } : {}) });
      if (r.customer_told && r.videos_sent === 0) toast('Saved and the customer was told, but no video was sent. Please show the stock in the chat.', 'err');
      else toast(r.customer_told ? `Saved. The customer was told${r.videos_sent ? ' and got the stock videos' : ''}.` : `Saved, but the customer was not told: ${r.reason}`, r.customer_told ? undefined : 'err');
      reload();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
      setAsking(null);
    }
  };
  return (
    <>
      <PageHead title="Wholesale leads" sub="Bulk buyers: a refundable token, then the lot video, then TCS bilty. The rest is paid when the tracking ID is sent. Your team sets the rates." />
      <LotVideos />
      <div className="tabs">
        <button className={!status ? 'active' : ''} onClick={() => setStatus('')}>All</button>
        {STATUSES.map((s) => <button key={s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)}>{s}</button>)}
      </div>
      <ErrorBox error={error} />
      <div className="card pad0">
        {!data ? <Spinner /> : data.length === 0 ? <Empty icon="📦">No wholesale leads yet.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Business</th><th>Contact</th><th>City</th><th>Qty</th><th>Categories</th><th>Token</th><th>TCS and remaining payment</th><th>Status</th><th>Notes</th><th /></tr></thead>
            <tbody>
              {data.map((l) => (
                <tr key={l.id}>
                  <td><strong>{l.business_name || '—'}</strong><div className="faint small">{dateTime(l.created_at)}</div><AccountBadge id={l.account_id} /></td>
                  <td>{l.contact_name || l.customer_name || l.profile_name || '—'}<div className="faint small">{l.contact_number || phone(l.wa_id)}</div></td>
                  <td>{l.city || '—'}</td>
                  <td>{l.approx_quantity ?? '—'}</td>
                  <td className="small">{l.categories || '—'}</td>
                  <td><PaymentCell lead={l} stage="token" onDecide={ask} /></td>
                  <td>
                    {l.tracking_number && <div className="mono small">TCS {l.tracking_number}</div>}
                    {(l.token_status === 'received' || l.balance_status !== 'none') && (
                      <PaymentCell lead={l} stage="balance" onDecide={ask}>
                        {['none', 'requested'].includes(l.balance_status) && <button className="btn sm" onClick={() => setTracking(l)}>{l.tracking_number ? 'Send again' : 'Enter tracking ID'}</button>}
                      </PaymentCell>
                    )}
                  </td>
                  <td>
                    <select className="select" style={{ minWidth: 118 }} value={l.status} onChange={(e) => update(l.id, { status: e.target.value })}>
                      {STATUSES.map((s) => <option key={s}>{s}</option>)}
                    </select>
                  </td>
                  <td><input className="input" style={{ minWidth: 130 }} defaultValue={l.notes || ''} placeholder="Add note…" onBlur={(e) => e.target.value !== (l.notes || '') && update(l.id, { notes: e.target.value })} /></td>
                  <td><Link className="btn sm" to={`/conversations/${l.conversation_id}`}>Chat</Link></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {asking && (
        <ConfirmDialog title={DECISIONS[asking.stage][asking.action][0]} confirmLabel={DECISIONS[asking.stage][asking.action][0]} busy={busy} onConfirm={decide} onCancel={() => setAsking(null)}>
          <p>{who(asking.lead)}{asking.lead[`${asking.stage}_amount`] ? ` · ${money(asking.lead[`${asking.stage}_amount`])}` : ''}</p>
          <p>{DECISIONS[asking.stage][asking.action][1]}</p>
          {needsAmount && (
            <Field label="Token that arrived (PKR)" hint="The buyer chooses the amount, so enter what you see in the account.">
              <input className="input" type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
          )}
        </ConfirmDialog>
      )}
      {tracking && <TrackingDialog lead={tracking} onDone={() => { setTracking(null); reload(); }} onClose={() => setTracking(null)} />}
    </>
  );
}
