import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { AccountBadge, useAccounts } from '../lib/accounts.jsx';
import { useApi } from '../lib/hooks.js';
import { useCan } from '../lib/admin.js';
import { compressImage, duration, fileSize, uploadSelectedVideo, uploadWholesaleVideo, VIDEO_STAGES } from '../lib/media.js';
import { dateTime, phone } from '../lib/format.js';
import { Badge, ConfirmDialog, Empty, ErrorBox, Field, Modal, PageHead, Progress, Spinner, useToast } from '../components/ui.jsx';
import { still } from '../../../netlify/public/shop/lib.js';

const STATUSES = ['new', 'contacted', 'negotiating', 'won', 'lost'];

const TOKEN = {
  none: ['gray', 'Not asked yet'], requested: ['warn', 'Details sent'], submitted: ['blue', 'Check account'],
  received: ['good', 'Received'], refunded: ['gray', 'Returned'],
};
const DECISIONS = {
  token: {
    received: ['Token received', 'Have you seen this payment in the real account? The customer is told that the token has arrived and that your team now selects the pairs and sends their video.'],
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

const VIDEO_INPUT = 'video/*,.mp4,.mov,.webm,.3gp,.m4v,.avi,.mkv';
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** After the token: upload the video of the pairs selected for this buyer and send it to the chat. */
function StockVideoDialog({ lead, onChange, onClose }) {
  const toast = useToast();
  const [progress, setProgress] = useState(null);
  const [sending, setSending] = useState(null);
  const busy = progress !== null || sending !== null;
  const send = async (video) => {
    setSending(video.id);
    try {
      // A new video is first converted for WhatsApp, which can take a few minutes.
      for (let i = 0; i < 30; i++) {
        const r = await api.post(`/wholesale-leads/${lead.id}/videos/${video.id}/send`);
        if (r.ready) { toast('Video sent to the customer.'); return; }
        await wait(6000);
      }
      toast('The video is still being prepared for WhatsApp. Press “Send” again in a few minutes.', 'err');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setSending(null);
      onChange();
    }
  };
  const upload = async (file) => {
    if (!file) return;
    setProgress({ stage: 'upload', value: 0 });
    let video = null;
    try {
      video = await uploadSelectedVideo(lead.id, file, setProgress);
      if (video.silent) toast('This browser could not keep the sound of the video. For sound, upload it from Chrome on your phone.', 'err');
      onChange();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setProgress(null);
    }
    if (video) await send(video);
  };
  return (
    <Modal title={`Stock video: ${who(lead)}`} onClose={busy ? () => toast('Please wait until the video is sent.', 'err') : onClose}
      footer={<button className="btn" onClick={onClose} disabled={busy}>Close</button>}>
      <div className="stack">
        <p>Film the {lead.approx_quantity ? `${lead.approx_quantity} pairs` : 'pairs'} you selected for this customer. The customer is asked to approve exactly this stock.</p>
        {lead.videos.map((v, i) => (
          <div key={v.id} className="spread">
            <a href={v.original_url || v.url} target="_blank" rel="noreferrer">Video {i + 1}{v.duration_sec ? ` (${duration(v.duration_sec)})` : ''}</a>
            <span className="row">
              <Badge tone={v.sent_at ? 'good' : 'warn'}>{v.sent_at ? 'Sent' : 'Not sent'}</Badge>
              <button className="btn sm" disabled={busy} onClick={() => send(v)}>{v.sent_at ? 'Send again' : 'Send'}</button>
            </span>
          </div>
        ))}
        {progress !== null && <Progress value={progress.value} label={VIDEO_STAGES[progress.stage]} />}
        {sending !== null && <div className="alert info">Preparing the video for WhatsApp and sending it. Keep this page open, it can take a few minutes.</div>}
        {!busy && (
          <div><label className="btn primary">🎥 Choose video and send
            <input type="file" accept={VIDEO_INPUT} hidden onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} />
          </label></div>
        )}
        <p className="faint small">Up to 1 GB. The customer gets the first 90 seconds of each video, so send two or three videos for many pairs.</p>
      </div>
    </Modal>
  );
}

function TrackingDialog({ lead, onDone, onClose }) {
  const toast = useToast();
  const token = Number(lead.token_amount || 0);
  const [tracking, setTracking] = useState(lead.tracking_number || '');
  const [total, setTotal] = useState(String(lead.balance_amount ? Number(lead.balance_amount) + token : lead.suggested_total ?? ''));
  const [receipt, setReceipt] = useState(null);
  const [busy, setBusy] = useState(false);
  const rest = Number(total) - token;
  const send = async () => {
    setBusy(true);
    try {
      const form = new FormData();
      form.append('tracking_number', tracking);
      form.append('total', total);
      if (receipt) form.append('receipt', await compressImage(receipt));
      const r = await api.upload(`/wholesale-leads/${lead.id}/tracking`, form);
      if (!r.customer_told) toast(`Saved, but the customer was not told: ${r.reason}`, 'err');
      else if (r.receipt_sent === false) toast('Tracking ID and payment request sent, but the receipt photo could not be sent. Please send it in the chat.', 'err');
      else toast(`${r.receipt_sent ? 'Receipt, tracking ID' : 'Tracking ID'} and payment request sent.`);
      onDone();
    } catch (e) {
      toast(e.message, 'err');
      setBusy(false);
    }
  };
  return (
    <Modal title={`TCS bilty: ${who(lead)}`} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" disabled={busy || tracking.trim().length < 5 || !(rest > 0)} onClick={send}>{busy ? 'Sending…' : 'Send to customer'}</button>
      </>}>
      <div className="stack">
        <p>The customer gets the receipt and the tracking ID, and is asked to pay the remaining amount in full right away.</p>
        <Field label="Photo of the bilty receipt" hint="Sent to the customer only, without a public link.">
          <input className="input" type="file" accept="image/*" onChange={(e) => setReceipt(e.target.files[0] || null)} />
        </Field>
        <Field label="TCS tracking ID"><input className="input mono" value={tracking} onChange={(e) => setTracking(e.target.value)} /></Field>
        <Field label="Total price of the lot (PKR)" hint={lead.suggested_total ? `${lead.approx_quantity} pairs at the wholesale price = ${money(lead.suggested_total)}. Change it if the number of pairs changed.` : 'The full price, before the token is deducted.'}>
          <input className="input" type="number" min="1" value={total} onChange={(e) => setTotal(e.target.value)} />
        </Field>
        {rest > 0 && <div className="alert info">Token already paid: − {money(token)}<br /><strong>The customer is asked for {money(rest)}</strong></div>}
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
      else toast('Lot video saved. Wholesale buyers get it as a general look at the lot once their token is received.');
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
      <h2>General lot videos</h2>
      <p className="faint small">Optional. When you press “Token received”, the buyer gets the 3 newest of these as a general look at the lot. The video of the pairs you select for a buyer is sent from the buyer's row below.</p>
      <ErrorBox error={error} />
      {data?.length > 0 && (
        <div className="media-grid">
          {data.map((v, i) => (
            <div key={v.id} className="media-tile">
              <div className="frame"><video src={v.url} poster={still(v.thumbnail_url) || undefined} controls preload="none" playsInline /></div>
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
          <input type="file" accept={VIDEO_INPUT} hidden onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} />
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
  const [filming, setFilming] = useState(null);
  const [busy, setBusy] = useState(false);
  const decide = async () => {
    if (needsAmount && !(Number(amount) > 0)) { toast('Enter the token amount that arrived in the account.', 'err'); return; }
    setBusy(true);
    try {
      const r = await api.post(`/wholesale-leads/${asking.lead.id}/payment`, { stage: asking.stage, action: asking.action, ...(needsAmount ? { amount: Number(amount) } : {}) });
      toast(r.customer_told ? `Saved. The customer was told.${needsAmount ? ' Now select the pairs and send their video.' : ''}` : `Saved, but the customer was not told: ${r.reason}`, r.customer_told ? undefined : 'err');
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
      <PageHead title="Wholesale leads" sub="Bulk buyers: refundable token, video of the pairs you select, approval, TCS bilty, remaining payment." />
      <LotVideos />
      <div className="tabs">
        <button className={!status ? 'active' : ''} onClick={() => setStatus('')}>All</button>
        {STATUSES.map((s) => <button key={s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)}>{s}</button>)}
      </div>
      <ErrorBox error={error} />
      <div className="card pad0">
        {!data ? <Spinner /> : data.length === 0 ? <Empty icon="📦">No wholesale leads yet.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Business</th><th>Contact</th><th>City</th><th>Qty</th><th>Categories</th><th>Token</th><th>Bilty and remaining payment</th><th>Status</th><th>Notes</th><th /></tr></thead>
            <tbody>
              {data.map((l) => (
                <tr key={l.id}>
                  <td><strong>{l.business_name || '—'}</strong><div className="faint small">{dateTime(l.created_at)}</div><AccountBadge id={l.account_id} /></td>
                  <td>{l.contact_name || l.customer_name || l.profile_name || '—'}<div className="faint small">{l.contact_number || phone(l.wa_id)}</div></td>
                  <td>{l.city || '—'}</td>
                  <td>{l.approx_quantity ?? '—'}</td>
                  <td className="small">{l.categories || '—'}</td>
                  <td>
                    <PaymentCell lead={l} stage="token" onDecide={ask}>
                      {l.token_status === 'received' && l.balance_status === 'none' && <button className={`btn sm ${l.videos_sent_at ? '' : 'primary'}`} onClick={() => setFilming(l.id)}>🎥 {l.videos_sent_at ? 'Stock video sent' : 'Send stock video'}</button>}
                    </PaymentCell>
                  </td>
                  <td>
                    {l.tracking_number && <div className="mono small">TCS {l.tracking_number}</div>}
                    {(l.token_status === 'received' || l.balance_status !== 'none') && (
                      <PaymentCell lead={l} stage="balance" onDecide={ask}>
                        {['none', 'requested'].includes(l.balance_status) && <button className="btn sm" onClick={() => setTracking(l)}>{l.tracking_number ? 'Send again' : 'Enter bilty details'}</button>}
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
      {filming && data?.some((l) => l.id === filming) && <StockVideoDialog lead={data.find((l) => l.id === filming)} onChange={reload} onClose={() => setFilming(null)} />}
      {tracking && <TrackingDialog lead={tracking} onDone={() => { setTracking(null); reload(); }} onClose={() => setTracking(null)} />}
    </>
  );
}
