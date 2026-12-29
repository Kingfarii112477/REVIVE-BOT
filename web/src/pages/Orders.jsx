import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api, qs } from '../lib/api.js';
import { AccountBadge, useAccounts } from '../lib/accounts.jsx';
import { useApi } from '../lib/hooks.js';
import { useCan } from '../lib/admin.js';
import { dateTime, ORDER_GROUPS, phone, pkr, STATUS_LABELS } from '../lib/format.js';
import {
  AdvanceStatus, Badge, ConfirmDialog, Empty, ErrorBox, Field, Modal, OrderStatus, PageHead, PaymentStatus, Spinner, Switch, useToast,
} from '../components/ui.jsx';
import { NewOrder } from '../components/NewOrder.jsx';
import { OrderSummary } from '../components/OrderSummary.jsx';

export default function Orders() {
  const [f, setF] = useState({ group: 'open', q: '' });
  const { withAccount } = useAccounts();
  const canPay = useCan('approve_payments');
  const canOrders = useCan('orders');
  const [params, setParams] = useSearchParams();
  const writing = canOrders && params.has('new'); // ?new, or ?new=<customer id> from a chat
  const { data, error, reload } = useApi(withAccount(`/orders${qs(f)}`), { interval: 15000, deps: [f.group, f.q] });
  const { data: counts, reload: reloadCounts } = useApi(withAccount('/orders/counts'), { interval: 15000 });
  const { data: queue } = useApi(canPay ? withAccount('/orders/payment-queue') : null, { interval: 15000 });
  const [open, setOpen] = useState(null);
  return (
    <>
      <PageHead title="Orders"
        sub="Every order: details → PKR advance delivery charge → team verifies the payment → summary → customer taps CONFIRM → dispatch. Stock is reserved only when the customer confirms.">
        {canOrders && <button className="btn primary" onClick={() => setParams({ new: '' })}><Plus aria-hidden="true" />New order</button>}
      </PageHead>
      {canPay && queue?.length > 0 && (
        <div className="alert warn" style={{ marginBottom: 12 }}>
          <strong>{queue.length} payment{queue.length > 1 ? 's' : ''} waiting for verification</strong> — check each transaction in the Easypaisa account, then verify or reject it.{' '}
          <button className="btn sm" onClick={() => setF({ ...f, group: 'payments' })}>Show</button>
        </div>
      )}
      <div className="tabs">
        {ORDER_GROUPS.map((g) => (
          <button key={g.key} title={g.hint} className={f.group === g.key ? 'active' : ''} onClick={() => setF({ ...f, group: g.key })}>
            {g.label}{g.key && counts?.groups?.[g.key] ? ` (${counts.groups[g.key]})` : ''}
          </button>
        ))}
      </div>
      <div className="toolbar">
        <input className="input" placeholder="Search order #, name, phone, city, transaction ID…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
      </div>
      <ErrorBox error={error} />
      <div className="card pad0">
        {!data ? <Spinner /> : data.items.length === 0 ? <Empty icon="🧾">No orders here.</Empty> : (
          <>
          <div className="order-cards">
            {data.items.map((o) => (
              <button key={o.id} className="o-card" onClick={() => setOpen(o.id)}>
                <div className="spread"><span className="row"><strong className="mono">{o.order_number}</strong><AccountBadge id={o.account_id} /></span><OrderStatus status={o.status} /></div>
                <div>{o.customer_name || o.profile_name || phone(o.wa_id)} <span className="faint small">{o.city || ''}</span></div>
                <div className="small muted">{(o.items || []).map((i) => `${i.sku}${i.size ? ` (${i.size})` : ''} ×${i.quantity}`).join(', ') || 'No product yet'}</div>
                <div className="spread small">
                  <span>{pkr(o.subtotal)} {o.payment_method === 'cod_advance' && <span className="faint">+ {pkr(o.advance_amount)} advance</span>}</span>
                  <span className="faint nowrap">{dateTime(o.created_at)}</span>
                </div>
                {o.advance_status && <div><AdvanceStatus status={o.advance_status} />{o.proof_count > 0 && <span className="faint small"> 📎 {o.proof_count}</span>}</div>}
              </button>
            ))}
          </div>
          <div className="table-wrap order-table"><table>
            <thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Product price</th><th>Advance</th><th>Status</th><th>Created</th></tr></thead>
            <tbody>
              {data.items.map((o) => (
                <tr key={o.id} className="click" onClick={() => setOpen(o.id)}>
                  <td className="mono">{o.order_number}<div className="faint small">{o.order_type}</div><AccountBadge id={o.account_id} /></td>
                  <td>{o.customer_name || o.profile_name || phone(o.wa_id)}<div className="faint small">{[o.city, phone(o.phone || o.wa_id)].filter(Boolean).join(' · ')}</div></td>
                  <td className="small">{(o.items || []).map((i) => `${i.sku}${i.size ? ` (${i.size})` : ''} ×${i.quantity}`).join(', ') || '—'}</td>
                  <td className="nowrap">{pkr(o.subtotal)}</td>
                  <td className="nowrap">
                    {o.payment_method === 'cod_advance' ? (
                      <>
                        <div className="small">{pkr(o.advance_amount)}</div>
                        {o.advance_status ? <AdvanceStatus status={o.advance_status} /> : <span className="faint small">not requested</span>}
                        {o.proof_count > 0 && <div className="faint small">📎 {o.proof_count} screenshot{o.proof_count > 1 ? 's' : ''}</div>}
                      </>
                    ) : <PaymentStatus status={o.payment_status} />}
                  </td>
                  <td><OrderStatus status={o.status} /></td>
                  <td className="faint small nowrap">{dateTime(o.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          </>
        )}
      </div>
      {writing && (
        <NewOrder customerId={params.get('new')} onClose={() => setParams({}, { replace: true })}
          onSaved={(o) => { setParams({}, { replace: true }); setOpen(o.id); reload(); reloadCounts(); }} />
      )}
      {open && <OrderModal id={open} onClose={() => { setOpen(null); reload(); reloadCounts(); }} />}
    </>
  );
}

const STEPS = [
  ['Details complete', (o) => o.terms_sent_at],
  ['Terms agreed', (o) => o.terms_accepted_at],
  ['Payment details sent', (o) => o.payment_details_sent_at],
  ['Proof received', (o) => o.payment?.submitted_at || o.proofs?.[0]?.created_at],
  ['Advance verified', (o) => o.payment_verified_at],
  ['Summary sent', (o) => o.summary_sent_at],
  ['Customer confirmed', (o) => o.approved_at],
  ['Dispatched', (o) => o.dispatched_at],
  ['Delivered', (o) => o.delivered_at],
];

/** The team may have settled terms and payment on the phone: steps it passed over are not shown as open. */
function stepsOf(o) {
  if (o.created_by !== 'admin') return STEPS;
  const reached = STEPS.findLastIndex(([, at]) => at(o));
  return [['Order written', () => o.created_at], ...STEPS.slice(1).filter(([, at], i) => at(o) || i + 1 > reached)];
}

function Steps({ o }) {
  if (o.payment_method !== 'cod_advance') return null;
  const steps = stepsOf(o);
  const firstOpen = steps.findIndex(([, at]) => !at(o));
  return (
    <ol className="steps" aria-label="Order progress">
      {steps.map(([label, at], i) => {
        const t = at(o);
        const state = t ? 'done' : i === firstOpen && !['cancelled', 'returned'].includes(o.status) ? 'now' : '';
        return (
          <li key={label} className={state} title={t ? dateTime(t) : ''}>
            <span className="dot">{t ? '✓' : i + 1}</span>
            <span className="small">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function OrderModal({ id, onClose }) {
  const toast = useToast();
  const { data: o, error, reload } = useApi(`/orders/${id}`);
  const canOrders = useCan('orders');
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(null);
  if (error) return <Modal title="Order" onClose={onClose}><ErrorBox error={error} /></Modal>;
  if (!o) return <Modal title="Order" onClose={onClose}><Spinner /></Modal>;

  const run = async (fn) => {
    setBusy(true);
    try {
      await fn();
      await reload();
      return true;
    } catch (e) {
      toast(e.message, 'err');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const confirm = () => run(async () => {
    await api.post(`/orders/${id}/confirm`, { note: agreed });
    setAgreed(null);
    toast('Order confirmed. The pairs are out of stock now.');
  });
  const byTeam = o.created_by === 'admin';
  const canConfirm = canOrders && byTeam && ['payment_verified', 'summary_sent', 'awaiting_approval'].includes(o.status);

  return (
    <Modal wide title={`Order ${o.order_number}`} onClose={onClose}>
      <div style={{ marginBottom: 10 }}><AccountBadge id={o.account_id} full /></div>
      <div className="row wrap" style={{ marginBottom: 10 }}>
        <OrderStatus status={o.status} />
        {o.payment ? <AdvanceStatus status={o.payment.status} /> : <PaymentStatus status={o.payment_status} />}
        {o.payment_status === 'refunded' && <Badge tone="bad">Refunded</Badge>}
        <span className="faint small">Created by {byTeam ? 'the team' : o.created_by} · {dateTime(o.created_at)}</span>
        {o.conversation_id && <Link className="btn sm" to={`/conversations/${o.conversation_id}`}>Open chat</Link>}
      </div>
      <Steps o={o} />

      <OrderSummary order={o} onChange={reload} />

      <div className="grid two" style={{ marginTop: 12 }}>
        <Delivery o={o} busy={busy} run={run} />
        <Items o={o} />
      </div>

      {o.payment_method === 'cod_advance' && <PaymentPanel o={o} busy={busy} run={run} />}

      {(o.summary_version > 0 || o.approved_at || canConfirm) && (
        <div className="card" style={{ marginTop: 12, background: 'var(--panel-2)' }}>
          <div className="spread wrap"><h3>Customer approval</h3>
            {canConfirm && <button className="btn sm" disabled={busy} onClick={() => setAgreed('Agreed on the phone')}>Customer agreed on the phone…</button>}
          </div>
          <dl className="kv" style={{ marginTop: 8 }}>
            <dt>Summary</dt><dd>{o.summary_version ? `version ${o.summary_version}, sent ${dateTime(o.summary_sent_at)}` : 'not sent'}</dd>
            {o.changes_requested_at && <><dt>Changes requested</dt><dd>{dateTime(o.changes_requested_at)}</dd></>}
            <dt>Approval</dt><dd>{o.approved_at ? `${dateTime(o.approved_at)} · ${o.approval_channel === 'button' ? 'CONFIRM ORDER button' : o.approval_channel === 'text' ? 'typed confirmation' : o.approval_channel === 'admin' ? 'written down by the team' : o.approval_channel}` : 'waiting for the customer'}</dd>
            <dt>Stock</dt><dd>{o.stock_deducted ? 'Reserved (deducted)' : 'Not reserved yet — reserved when the customer confirms'}</dd>
          </dl>
        </div>
      )}

      <StatusPanel o={o} busy={busy} run={run} />

      <History o={o} />
      {agreed !== null && (
        <ConfirmDialog title={`Confirm order ${o.order_number}?`} confirmLabel="Confirm order" busy={busy || agreed.trim().length < 3} onCancel={() => setAgreed(null)} onConfirm={confirm}>
          <p>Only when the customer really said yes. The pairs are taken out of stock and the order is ready to dispatch. The customer gets no message until you press “Notify customer”.</p>
          <Field label="How did the customer agree?"><input className="input" value={agreed} maxLength={300} onChange={(e) => setAgreed(e.target.value)} /></Field>
        </ConfirmDialog>
      )}
    </Modal>
  );
}

const EDITABLE = ['new_inquiry', 'product_selected', 'details_pending', 'payment_pending', 'payment_verification', 'payment_verified',
  'summary_sent', 'awaiting_approval', 'confirmed', 'preparing_dispatch'];

function Delivery({ o, busy, run }) {
  const toast = useToast();
  const canOrders = useCan('orders');
  const [edit, setEdit] = useState(null);
  const startEdit = () => setEdit({
    customer_name: o.customer_name || '', phone: o.phone || '', whatsapp_number: o.whatsapp_number || '', address: o.address || '',
    city: o.city || '', province: o.province || '', postal_code: o.postal_code || '', notes: o.notes || '',
  });
  const save = () => run(async () => {
    const patch = Object.fromEntries(Object.entries(edit).filter(([k, v]) => (o[k] || '') !== v).map(([k, v]) => [k, k === 'postal_code' || k === 'notes' ? v || null : v]));
    if (!Object.keys(patch).length) return setEdit(null);
    const r = await api.patch(`/orders/${o.id}`, patch);
    setEdit(null);
    toast(r.status === 'payment_verified' && o.status !== 'payment_verified' ? 'Saved. The customer must approve a fresh summary — send it below.' : 'Delivery details saved');
  });
  if (edit) {
    const f = (k, label, props = {}) => (
      <Field label={label}><input className="input" value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} {...props} /></Field>
    );
    return (
      <div className="stack">
        <h3>Edit delivery details</h3>
        <div className="form-grid">
          {f('customer_name', 'Full name')}{f('phone', 'Contact number', { inputMode: 'tel' })}
          {f('whatsapp_number', 'WhatsApp number', { inputMode: 'tel' })}{f('city', 'City')}
          {f('province', 'Province')}{f('postal_code', 'Postal code (optional)', { inputMode: 'numeric' })}
        </div>
        <Field label="Complete address"><textarea className="textarea" rows={2} value={edit.address} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></Field>
        <Field label="Team notes"><textarea className="textarea" rows={2} value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
        {['summary_sent', 'awaiting_approval'].includes(o.status) && <div className="alert info">Changing name, phone or address now means the customer must approve a fresh summary.</div>}
        <div className="row"><button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button><button className="btn" onClick={() => setEdit(null)}>Cancel</button></div>
      </div>
    );
  }
  return (
    <div>
      <div className="spread"><h3>Customer &amp; delivery</h3>
        {canOrders && EDITABLE.includes(o.status) && <button className="btn sm" onClick={startEdit}>Edit</button>}
      </div>
      <dl className="kv" style={{ marginTop: 8 }}>
        <dt>Name</dt><dd>{o.customer_name || '—'}</dd>
        <dt>Contact</dt><dd>{o.phone ? phone(o.phone) : '—'}</dd>
        <dt>WhatsApp</dt><dd>{o.whatsapp_number ? phone(o.whatsapp_number) : '—'}</dd>
        <dt>Address</dt><dd>{o.address || '—'}</dd>
        <dt>City</dt><dd>{o.city || '—'}</dd>
        <dt>Province</dt><dd>{o.province || '—'}</dd>
        {o.postal_code && <><dt>Postal code</dt><dd>{o.postal_code}</dd></>}
        {o.courier && <><dt>Courier</dt><dd>{o.courier}</dd></>}
        {o.tracking_number && <><dt>Tracking</dt><dd className="mono">{o.tracking_number}</dd></>}
        {o.notes && <><dt>Notes</dt><dd>{o.notes}</dd></>}
      </dl>
    </div>
  );
}

function Items({ o }) {
  const advance = o.payment_method === 'cod_advance';
  return (
    <div>
      <h3>Items</h3>
      <table style={{ marginTop: 6 }}><tbody>
        {o.items.length === 0 && <tr><td className="faint">No product chosen yet.</td></tr>}
        {o.items.map((i) => (
          <tr key={i.id}><td>{i.product_name}<div className="faint small mono">{i.sku}{i.size ? ` · size ${i.size}` : ''}</div></td><td>×{i.quantity}</td><td className="right nowrap">{pkr(i.line_total)}</td></tr>
        ))}
        <tr><td colSpan={2} className="muted">Product price</td><td className="right">{pkr(o.subtotal)}</td></tr>
        {Number(o.bundle_discount) > 0 && (
          <tr><td colSpan={2} className="muted">🎁 Bundle offer{o.bundle_percent ? ` (${Number(o.bundle_percent)}%)` : ''}</td><td className="right">−{pkr(o.bundle_discount)}</td></tr>
        )}
        {advance ? (
          <>
            <tr><td colSpan={2} className="muted">Delivery charge (paid in advance)</td><td className="right">{pkr(o.advance_amount)}</td></tr>
            <tr><td colSpan={2}><strong>Cash on delivery</strong></td><td className="right"><strong>{pkr(o.cod_amount)}</strong></td></tr>
            <tr><td colSpan={2} className="muted">Order total</td><td className="right">{pkr(o.total)}</td></tr>
          </>
        ) : (
          <>
            <tr><td colSpan={2} className="muted">Delivery</td><td className="right">{o.delivery_charge == null ? 'not set' : pkr(o.delivery_charge)}</td></tr>
            <tr><td colSpan={2}><strong>Total</strong></td><td className="right"><strong>{pkr(o.total)}</strong></td></tr>
          </>
        )}
      </tbody></table>
    </div>
  );
}

const HINT_LABELS = {
  app: 'App', amount: 'Amount', transaction_id: 'Transaction ID', receiver_name: 'Sent to (name)', receiver_account: 'Sent to (account)',
  sender_name: 'Sender', date: 'Date', looks_edited: 'Looks edited',
};

function PaymentPanel({ o, busy, run }) {
  const toast = useToast();
  const canPay = useCan('approve_payments');
  const p = o.payment;
  const [form, setForm] = useState(null);
  const [reject, setReject] = useState(null);
  const [zoom, setZoom] = useState(null);
  const byTeam = o.created_by === 'admin'; // the customer may have paid after a phone call, without the bot asking for it
  const expected = Number(p?.expected_amount ?? o.advance_amount);
  const canVerify = canPay && p?.status !== 'verified' && (byTeam || (p && o.payment_details_sent_at))
    && ['payment_pending', 'payment_verification'].includes(o.status);
  const startVerify = () => setForm({ transaction_ref: p?.transaction_ref || '', amount: String(expected), note: '', checked: false });
  const verify = () => run(async () => {
    const r = await api.post(`/orders/${o.id}/payment/verify`, { transaction_ref: form.transaction_ref, amount: Number(form.amount), note: form.note || undefined });
    setForm(null);
    toast(r.summary?.sent ? `Payment verified. Summary v${r.summary.version} sent to the customer.` : r.summary?.queued ? 'Payment verified. The summary will be sent when the customer writes next (24-hour window).' : `Payment verified. Summary not sent: ${r.summary?.reason || 'unknown reason'}`, r.summary?.sent || r.summary?.queued ? 'ok' : 'err');
  });
  const doReject = () => run(async () => {
    const r = await api.post(`/orders/${o.id}/payment/reject`, { reason: reject });
    setReject(null);
    toast(r.notification?.ok ? 'Payment rejected. The customer was told why and asked to send it again.' : `Payment rejected. Customer NOT notified (${r.notification?.reason || 'unknown'})`, r.notification?.ok ? 'ok' : 'err');
  });
  const refund = () => run(async () => {
    if (!window.confirm('Mark the advance as refunded? Do this only after you have sent the money back.')) return;
    await api.post(`/orders/${o.id}/payment`, { payment_status: 'refunded' });
    toast('Marked as refunded');
  });
  const short = form && Number(form.amount) < expected;

  return (
    <div className="card" style={{ marginTop: 12, background: 'var(--panel-2)' }}>
      <div className="spread"><h3>Advance payment</h3>{p && <AdvanceStatus status={p.status} />}</div>
      {!p ? (
        <p className="faint small">Not requested yet: {pkr(expected)}. The bot sends the payment account only after the customer agrees to the advance + cash-on-delivery terms.{byTeam ? ' If the customer has paid already, verify it here with the transaction ID.' : ''}</p>
      ) : (
        <>
          <dl className="kv" style={{ marginTop: 8 }}>
            <dt>Expected</dt><dd>{pkr(p.expected_amount)} delivery charge (advance) · {pkr(o.cod_amount)} cash on delivery</dd>
            <dt>Account shown</dt><dd>{[p.account_snapshot?.method, p.account_snapshot?.bank, p.account_snapshot?.title, p.account_snapshot?.number].filter(Boolean).join(' · ') || '—'}</dd>
            <dt>Transaction ID</dt><dd className="mono">{p.transaction_ref || <span className="faint">not given yet</span>}{p.ref_source && <span className="faint small"> ({p.ref_source === 'customer' ? 'typed by customer' : p.ref_source === 'screenshot' ? 'read from screenshot' : 'entered by team'})</span>}</dd>
            {p.submitted_at && <><dt>Submitted</dt><dd>{dateTime(p.submitted_at)}</dd></>}
            {p.status === 'verified' && <><dt>Verified</dt><dd>{pkr(p.verified_amount)} by {p.verified_by_name || 'team'} · {dateTime(p.verified_at)}{p.verification_note ? ` · ${p.verification_note}` : ''}</dd></>}
            {p.rejected_at && <><dt>Last rejection</dt><dd>{p.rejection_reason} — {p.rejected_by_name || 'team'} · {dateTime(p.rejected_at)}</dd></>}
          </dl>

          {o.warnings?.length > 0 && (
            <div className="alert warn" style={{ marginTop: 10 }}>
              <strong>Check carefully:</strong>
              <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>{o.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            </div>
          )}

          {o.proofs.length > 0 && (
            <>
              <div className="small muted" style={{ marginTop: 10 }}>Screenshots from the customer — the AI reading below is only a hint. A screenshot is never proof of payment: check the Easypaisa account.</div>
              <div className="proof-grid">
                {o.proofs.map((pr) => (
                  <div key={pr.id} className={`proof ${pr.status !== 'received' ? 'flag' : ''}`}>
                    {pr.has_image ? (
                      <button className="proof-img" onClick={() => setZoom(pr.id)} aria-label="Open screenshot">
                        <img src={`/api/orders/${o.id}/proofs/${pr.id}/image`} alt={`Payment screenshot ${pr.id}`} loading="lazy" />
                      </button>
                    ) : <div className="proof-img faint small">Deleted after the retention period</div>}
                    <div className="small">
                      <div className="faint">{dateTime(pr.created_at)}</div>
                      {pr.status === 'duplicate' && <Badge tone="bad">Re-used from {pr.duplicate_of_order_number || 'another order'}</Badge>}
                      {pr.status === 'not_a_receipt' && <Badge tone="gray">Not a receipt</Badge>}
                      {pr.extracted && Object.entries(HINT_LABELS).filter(([k]) => pr.extracted[k] !== undefined && pr.extracted[k] !== null && pr.extracted[k] !== '').map(([k, label]) => (
                        <div key={k}><span className="faint">{label}:</span> {k === 'looks_edited' ? (pr.extracted[k] ? '⚠ yes' : 'no') : String(pr.extracted[k])}</div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

        </>
      )}

          {canVerify && !form && reject === null && (
            <div className="row wrap" style={{ marginTop: 12 }}>
              <button className="btn primary" disabled={busy} onClick={startVerify}>Verify payment…</button>
              {p && <button className="btn danger" disabled={busy} onClick={() => setReject('')}>Reject…</button>}
            </div>
          )}
          {!canPay && p?.status === 'submitted' && <p className="faint small" style={{ marginTop: 8 }}>A team member with the “approve payments” permission must verify this payment.</p>}

          {form && (
            <div className="stack" style={{ marginTop: 12 }}>
              <div className="form-grid">
                <Field label="Transaction ID (from your Easypaisa account)" hint="Must match the transaction you see in the account. A TID can be used for one order only.">
                  <input className="input mono" autoFocus value={form.transaction_ref} onChange={(e) => setForm({ ...form, transaction_ref: e.target.value })} />
                </Field>
                <Field label="Amount received (PKR)">
                  <input className="input" type="number" min="0" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
                </Field>
              </div>
              <Field label={short ? 'Note (required: why a smaller amount is accepted)' : 'Note (optional)'}>
                <input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
              </Field>
              <label className="check-row"><input type="checkbox" checked={form.checked} onChange={(e) => setForm({ ...form, checked: e.target.checked })} />
                I checked the Easypaisa account and this transaction ({pkr(form.amount || 0)}) has been received.</label>
              <div className="row">
                <button className="btn primary" disabled={busy || !form.checked || form.transaction_ref.trim().length < 6 || (short && !form.note.trim())} onClick={verify}>
                  {busy ? 'Verifying…' : 'Verify & send order summary'}
                </button>
                <button className="btn" onClick={() => setForm(null)}>Cancel</button>
              </div>
            </div>
          )}
          {reject !== null && (
            <div className="stack" style={{ marginTop: 12 }}>
              <Field label="Reason (sent to the customer)" hint="e.g. “No payment received in the account” or “Amount is PKR 300, PKR 520 needed”.">
                <input className="input" autoFocus value={reject} onChange={(e) => setReject(e.target.value)} />
              </Field>
              <div className="row">
                <button className="btn danger solid" disabled={busy || reject.trim().length < 3} onClick={doReject}>{busy ? 'Rejecting…' : 'Reject payment'}</button>
                <button className="btn" onClick={() => setReject(null)}>Cancel</button>
              </div>
            </div>
          )}
          {canPay && p?.status === 'verified' && ['cancelled', 'returned'].includes(o.status) && o.payment_status !== 'refunded' && (
            <button className="btn sm" style={{ marginTop: 10 }} disabled={busy} onClick={refund}>Mark advance refunded</button>
          )}
      {zoom && (
        <Modal title="Payment screenshot" onClose={() => setZoom(null)}>
          <div className="lightbox"><img src={`/api/orders/${o.id}/proofs/${zoom}/image`} alt="Payment screenshot" /></div>
        </Modal>
      )}
    </div>
  );
}

const DISPATCH_HINT = {
  preparing_dispatch: 'Packing the order',
  dispatched: 'Handed to the courier',
  in_transit: 'On the way',
  delivered: 'Customer received it',
  returned: 'Came back to the shop',
  cancelled: 'Stops the order; reserved stock is restored',
};

function StatusPanel({ o, busy, run }) {
  const toast = useToast();
  const [notify, setNotify] = useState(true);
  const [courier, setCourier] = useState(o.courier || '');
  const [tracking, setTracking] = useState(o.tracking_number || '');
  const [note, setNote] = useState('');
  const next = o.transitions || [];
  if (!next.length) return null;
  const paid = ['submitted', 'verified'].includes(o.payment?.status);
  const needsCourier = next.some((s) => ['dispatched', 'in_transit'].includes(s));
  const change = (status) => run(async () => {
    if (status === 'cancelled' && !window.confirm(`Cancel order ${o.order_number}?${o.stock_deducted ? ' Reserved stock will be restored.' : ''}`)) return;
    const r = await api.post(`/orders/${o.id}/status`, {
      status, notify_customer: notify, courier: courier || undefined, tracking_number: tracking || undefined, note: note || undefined,
    });
    setNote('');
    const n = r.notification;
    toast(`${STATUS_LABELS[status]}${notify ? (n.ok ? ' · customer notified' : ` · customer NOT notified (${n.reason})`) : ''}`, n.ok || !notify ? 'ok' : 'err');
  });
  return (
    <div className="card" style={{ marginTop: 12, background: 'var(--panel-2)' }}>
      <h3>{['confirmed', 'preparing_dispatch', 'dispatched', 'in_transit', 'delivered'].includes(o.status) ? 'Dispatch & delivery' : 'Order actions'}</h3>
      {needsCourier && (
        <div className="form-grid" style={{ marginTop: 10 }}>
          <Field label="Courier"><input className="input" placeholder="TCS, Leopards, M&P, Trax…" value={courier} onChange={(e) => setCourier(e.target.value)} /></Field>
          <Field label="Tracking number" hint="Enter it from the courier's booking. Customers only get tracking you enter here.">
            <input className="input mono" value={tracking} onChange={(e) => setTracking(e.target.value)} />
          </Field>
        </div>
      )}
      <Field label={next.includes('cancelled') && paid ? 'Note (required to cancel a paid order: reason and refund plan)' : 'Note (optional, kept in the history)'}>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="row wrap" style={{ marginTop: 10 }}>
        {next.map((s) => (
          <button key={s} title={DISPATCH_HINT[s]} className={`btn ${s === 'cancelled' || s === 'returned' ? 'danger' : 'primary'}`}
            disabled={busy || (s === 'cancelled' && paid && !note.trim())} onClick={() => change(s)}>
            {s === 'cancelled' ? 'Cancel order' : `Mark ${STATUS_LABELS[s].toLowerCase()}`}
          </button>
        ))}
        <span style={{ marginLeft: 'auto' }}><Switch checked={notify} onChange={setNotify} label="Notify customer on WhatsApp" /></span>
      </div>
    </div>
  );
}

const EVENT_LABELS = {
  payment_requested: 'Payment account sent to the customer',
  proof_received: 'Screenshot received',
  reference_submitted: 'Transaction ID submitted',
  duplicate_proof_blocked: 'Re-used screenshot blocked',
  duplicate_reference_blocked: 'Re-used transaction ID blocked',
  verified: 'Payment verified',
  rejected: 'Payment rejected',
  refunded: 'Advance refunded',
};

function History({ o }) {
  const rows = [
    ...o.history.map((h) => ({ at: h.created_at, key: `h${h.id}`, text: <>{h.from_status ? `${STATUS_LABELS[h.from_status] || h.from_status} → ` : ''}<strong>{STATUS_LABELS[h.to_status] || h.to_status}</strong></>, who: h.changed_by, note: h.note })),
    ...(o.payment_events || []).map((e) => ({
      at: e.created_at, key: `p${e.id}`, text: <>💳 {EVENT_LABELS[e.event] || e.event}{e.detail?.used_by ? ` (already used for ${e.detail.used_by})` : ''}{e.detail?.reference ? ` · ${e.detail.reference}` : ''}</>,
      who: e.actor, note: e.detail?.reason || e.detail?.note,
    })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));
  return (
    <>
      <h3 style={{ margin: '16px 0 6px' }}>History</h3>
      {rows.map((r) => (
        <div key={r.key} className="small" style={{ padding: '3px 0' }}>
          <span className="faint">{dateTime(r.at)}</span> · {r.text} · <span className="muted">{r.who}</span>{r.note ? ` · ${r.note}` : ''}
        </div>
      ))}
    </>
  );
}
