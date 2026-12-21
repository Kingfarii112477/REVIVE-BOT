import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { customerName, dateTime, phone, pkr, timeAgo } from '../lib/format.js';
import { Badge, Empty, ErrorBox, Field, Modal, ModeBadge, OrderStatus, PageHead, Spinner, Switch, useToast } from '../components/ui.jsx';

export default function Customers() {
  const [f, setF] = useState({ q: '', type: '', tag: '' });
  const { data, error, reload } = useApi(`/customers${qs(f)}`, { deps: [f.q, f.type, f.tag] });
  const [open, setOpen] = useState(null);
  return (
    <>
      <PageHead title="Customers CRM" sub="Everyone who has messaged REVIVE PK, with orders, tags and notes." />
      <div className="toolbar">
        <input className="input" placeholder="Search name, number, city…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <select className="select" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
          <option value="">All types</option><option value="retail">Retail</option><option value="wholesale">Wholesale</option>
          <option value="general">General</option><option value="unknown">Unknown</option>
        </select>
        <input className="input" placeholder="Tag" value={f.tag} onChange={(e) => setF({ ...f, tag: e.target.value })} />
      </div>
      <ErrorBox error={error} />
      <div className="card pad0">
        {!data ? <Spinner /> : data.items.length === 0 ? <Empty icon="👥">No customers found.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Customer</th><th>Type</th><th>City</th><th>Tags</th><th>Orders</th><th>Value</th><th>Last chat</th></tr></thead>
            <tbody>
              {data.items.map((c) => (
                <tr key={c.id} className="click" onClick={() => setOpen(c.id)}>
                  <td><strong>{customerName(c)}</strong><div className="faint small">{phone(c.wa_id)}</div></td>
                  <td><Badge tone={c.customer_type === 'wholesale' ? 'violet' : c.customer_type === 'retail' ? 'blue' : 'gray'} plain>{c.customer_type}</Badge>{c.opted_out && <> <Badge tone="bad" plain>opted out</Badge></>}</td>
                  <td>{c.city || '—'}</td>
                  <td>{c.tags.slice(0, 4).map((t) => <span key={t} className="tag">{t}</span>)}</td>
                  <td>{c.order_count}</td>
                  <td className="nowrap">{pkr(c.lifetime_value)}</td>
                  <td className="faint small nowrap">{timeAgo(c.last_message_at)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {data && <p className="faint small">{data.total} customers</p>}
      {open && <CustomerModal id={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

function CustomerModal({ id, onClose }) {
  const toast = useToast();
  const { data, reload } = useApi(`/customers/${id}`);
  const [edit, setEdit] = useState(null);
  if (!data) return <Modal title="Customer" onClose={onClose}><Spinner /></Modal>;
  const c = edit || data.customer;
  const set = (k, v) => setEdit({ ...c, [k]: v });
  const save = async () => {
    try {
      await api.patch(`/customers/${id}`, {
        name: c.name || null, city: c.city || null, address: c.address || null, customer_type: c.customer_type,
        notes: c.notes || null, tags: c.tags, opted_out: c.opted_out,
      });
      toast('Customer saved');
      setEdit(null);
      reload();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  return (
    <Modal title={customerName(data.customer)} onClose={onClose} wide
      footer={<>{data.conversation && <Link className="btn" to={`/conversations/${data.conversation.id}`}>Open chat</Link>}<button className="btn primary" disabled={!edit} onClick={save}>Save</button></>}>
      <div className="row wrap" style={{ marginBottom: 12 }}>
        <span className="mono">{phone(data.customer.wa_id)}</span>
        {data.conversation && <ModeBadge mode={data.conversation.mode} />}
        <span className="faint small">Customer since {dateTime(data.customer.created_at)}</span>
      </div>
      <div className="form-grid">
        <Field label="Name"><input className="input" value={c.name || ''} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="City"><input className="input" value={c.city || ''} onChange={(e) => set('city', e.target.value)} /></Field>
        <Field label="Type">
          <select className="select" value={c.customer_type} onChange={(e) => set('customer_type', e.target.value)}>
            {['unknown', 'retail', 'wholesale', 'general'].map((t) => <option key={t}>{t}</option>)}
          </select>
        </Field>
        <Field label="Follow-up messages"><Switch checked={!c.opted_out} onChange={(v) => set('opted_out', !v)} label={c.opted_out ? 'Opted out' : 'Allowed'} /></Field>
        <Field label="Address" full><input className="input" value={c.address || ''} onChange={(e) => set('address', e.target.value)} /></Field>
        <Field label="Tags (comma separated)" full>
          <input className="input" value={c.tags.join(', ')} onChange={(e) => set('tags', e.target.value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))} />
        </Field>
        <Field label="Internal notes" full><textarea className="textarea" value={c.notes || ''} onChange={(e) => set('notes', e.target.value)} /></Field>
      </div>
      <h3 style={{ margin: '18px 0 8px' }}>Orders</h3>
      {data.orders.length ? (
        <div className="table-wrap card pad0"><table><tbody>
          {data.orders.map((o) => (
            <tr key={o.id}><td className="mono">{o.order_number}</td><td>{pkr(o.total)}</td><td><OrderStatus status={o.status} /></td><td className="faint small">{dateTime(o.created_at)}</td></tr>
          ))}
        </tbody></table></div>
      ) : <p className="faint small">No orders yet.</p>}
      {data.leads.length > 0 && (
        <>
          <h3 style={{ margin: '18px 0 8px' }}>Wholesale leads</h3>
          {data.leads.map((l) => <div key={l.id} className="small">{l.business_name || '—'} · {l.approx_quantity || '?'} pairs · <Badge tone="violet" plain>{l.status}</Badge></div>)}
        </>
      )}
    </Modal>
  );
}
