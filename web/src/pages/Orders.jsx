import { useState } from 'react';
import { api, qs } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { dateTime, NEXT_STATUSES, phone, pkr, STATUS_LABELS } from '../lib/format.js';
import { Empty, ErrorBox, Field, Modal, OrderStatus, PageHead, PaymentStatus, Spinner, Switch, useToast } from '../components/ui.jsx';

export default function Orders() {
  const [f, setF] = useState({ status: '', q: '' });
  const { data, error, reload } = useApi(`/orders${qs(f)}`, { interval: 15000, deps: [f.status, f.q] });
  const [open, setOpen] = useState(null);
  return (
    <>
      <PageHead title="Order management" sub="Orders created on WhatsApp. Stock is deducted only when an order is confirmed." />
      <div className="tabs">
        <button className={!f.status ? 'active' : ''} onClick={() => setF({ ...f, status: '' })}>All</button>
        {Object.entries(STATUS_LABELS).map(([k, v]) => <button key={k} className={f.status === k ? 'active' : ''} onClick={() => setF({ ...f, status: k })}>{v}</button>)}
      </div>
      <div className="toolbar"><input className="input" placeholder="Search order #, name, phone, city…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
      <ErrorBox error={error} />
      <div className="card pad0">
        {!data ? <Spinner /> : data.items.length === 0 ? <Empty icon="🧾">No orders.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Total</th><th>Payment</th><th>Status</th><th>Created</th></tr></thead>
            <tbody>
              {data.items.map((o) => (
                <tr key={o.id} className="click" onClick={() => setOpen(o.id)}>
                  <td className="mono">{o.order_number}<div className="faint small">{o.order_type}</div></td>
                  <td>{o.customer_name}<div className="faint small">{o.city} · {phone(o.phone)}</div></td>
                  <td className="small">{(o.items || []).map((i) => `${i.sku}${i.size ? ` (${i.size})` : ''} ×${i.quantity}`).join(', ')}</td>
                  <td className="nowrap">{pkr(o.total)}</td>
                  <td><div className="small">{o.payment_method === 'cod' ? 'COD' : 'Bank'}</div><PaymentStatus status={o.payment_status} /></td>
                  <td><OrderStatus status={o.status} /></td>
                  <td className="faint small nowrap">{dateTime(o.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {open && <OrderModal id={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

function OrderModal({ id, onClose }) {
  const toast = useToast();
  const { data: o, reload } = useApi(`/orders/${id}`);
  const [notify, setNotify] = useState(true);
  const [courier, setCourier] = useState('');
  const [tracking, setTracking] = useState('');
  const [delivery, setDelivery] = useState('');
  const [busy, setBusy] = useState(false);
  if (!o) return <Modal title="Order" onClose={onClose}><Spinner /></Modal>;

  const wrap = async (fn) => {
    setBusy(true);
    try {
      await fn();
      await reload();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const changeStatus = (status) => wrap(async () => {
    if (status === 'cancelled' && !confirm('Cancel this order? Deducted stock will be restored.')) return;
    const r = await api.post(`/orders/${id}/status`, {
      status, notify_customer: notify, courier: courier || undefined, tracking_number: tracking || undefined,
    });
    toast(`Order ${STATUS_LABELS[status].toLowerCase()}${notify ? (r.notification.ok ? ' · customer notified' : ` · customer NOT notified (${r.notification.reason})`) : ''}`, r.notification.ok || !notify ? 'ok' : 'err');
  });
  const setPayment = (payment_status) => wrap(async () => {
    if (payment_status === 'paid' && !confirm('Confirm that you have verified this payment in your bank account?')) return;
    await api.post(`/orders/${id}/payment`, { payment_status });
    toast('Payment status updated');
  });
  const saveDelivery = () => wrap(async () => {
    await api.patch(`/orders/${id}`, { delivery_charge: delivery === '' ? null : Number(delivery) });
    toast('Delivery charge saved');
  });

  const next = NEXT_STATUSES[o.status];
  return (
    <Modal wide title={`Order ${o.order_number}`} onClose={onClose}>
      <div className="row wrap" style={{ marginBottom: 14 }}>
        <OrderStatus status={o.status} /><PaymentStatus status={o.payment_status} />
        <span className="faint small">Created by {o.created_by} · {dateTime(o.created_at)}</span>
      </div>
      <div className="grid two">
        <div>
          <h3>Customer & delivery</h3>
          <dl className="kv" style={{ marginTop: 8 }}>
            <dt>Name</dt><dd>{o.customer_name}</dd>
            <dt>Phone</dt><dd>{phone(o.phone)}</dd>
            <dt>Address</dt><dd>{o.address}</dd>
            <dt>City</dt><dd>{o.city}</dd>
            <dt>Payment</dt><dd>{o.payment_method === 'cod' ? 'Cash on Delivery' : 'Bank transfer'}</dd>
            {o.courier && <><dt>Courier</dt><dd>{o.courier}</dd></>}
            {o.tracking_number && <><dt>Tracking</dt><dd className="mono">{o.tracking_number}</dd></>}
            {o.notes && <><dt>Notes</dt><dd>{o.notes}</dd></>}
          </dl>
        </div>
        <div>
          <h3>Items</h3>
          <table style={{ marginTop: 6 }}><tbody>
            {o.items.map((i) => (
              <tr key={i.id}><td>{i.product_name}<div className="faint small mono">{i.sku}{i.size ? ` · size ${i.size}` : ''}</div></td><td>×{i.quantity}</td><td className="right nowrap">{pkr(i.line_total)}</td></tr>
            ))}
            <tr><td colSpan={2} className="muted">Subtotal</td><td className="right">{pkr(o.subtotal)}</td></tr>
            <tr><td colSpan={2} className="muted">Delivery</td><td className="right">{o.delivery_charge == null ? 'not set' : pkr(o.delivery_charge)}</td></tr>
            <tr><td colSpan={2}><strong>Total</strong></td><td className="right"><strong>{pkr(o.total)}</strong></td></tr>
          </tbody></table>
          {!['delivered', 'cancelled'].includes(o.status) && (
            <div className="row" style={{ marginTop: 8 }}>
              <input className="input" type="number" min="0" placeholder="Delivery charge (PKR)" value={delivery} onChange={(e) => setDelivery(e.target.value)} />
              <button className="btn sm" disabled={busy} onClick={saveDelivery}>Set</button>
            </div>
          )}
        </div>
      </div>

      {next.length > 0 && (
        <div className="card" style={{ marginTop: 16, background: 'var(--panel-2)' }}>
          <h3>Update status</h3>
          {(next.includes('dispatched')) && (
            <div className="form-grid" style={{ marginTop: 10 }}>
              <Field label="Courier"><input className="input" placeholder="TCS, Leopards, M&P…" value={courier} onChange={(e) => setCourier(e.target.value)} /></Field>
              <Field label="Tracking number"><input className="input" value={tracking} onChange={(e) => setTracking(e.target.value)} /></Field>
            </div>
          )}
          <div className="row wrap" style={{ marginTop: 12 }}>
            {next.map((s) => (
              <button key={s} className={`btn ${s === 'cancelled' ? 'danger' : 'primary'}`} disabled={busy} onClick={() => changeStatus(s)}>
                Mark {STATUS_LABELS[s].toLowerCase()}
              </button>
            ))}
            <span style={{ marginLeft: 'auto' }}><Switch checked={notify} onChange={setNotify} label="Notify customer on WhatsApp" /></span>
          </div>
        </div>
      )}

      <div className="card" style={{ marginTop: 12, background: 'var(--panel-2)' }}>
        <h3>Payment verification</h3>
        <p className="faint small">Only mark as paid after checking your bank account. The AI can never mark payments as received.</p>
        <div className="row wrap">
          {['unpaid', 'awaiting_verification', 'paid', 'refunded'].map((s) => (
            <button key={s} className={`btn sm ${o.payment_status === s ? 'primary' : ''}`} disabled={busy || o.payment_status === s} onClick={() => setPayment(s)}>{s.replace(/_/g, ' ')}</button>
          ))}
        </div>
      </div>

      <h3 style={{ margin: '16px 0 6px' }}>History</h3>
      {o.history.map((h) => (
        <div key={h.id} className="small" style={{ padding: '3px 0' }}>
          <span className="faint">{dateTime(h.created_at)}</span> · {h.from_status ? `${h.from_status} → ` : ''}<strong>{h.to_status}</strong> · {h.changed_by}{h.note ? ` · ${h.note}` : ''}
        </div>
      ))}
    </Modal>
  );
}
