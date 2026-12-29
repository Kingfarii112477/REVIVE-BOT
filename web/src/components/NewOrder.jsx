import { useEffect, useRef, useState } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { api, qs } from '../lib/api.js';
import { useAccounts } from '../lib/accounts.jsx';
import { dateTime, phone, pkr } from '../lib/format.js';
import { useApi } from '../lib/hooks.js';
import { thumb } from '../lib/media.js';
import { ErrorBox, Field, Modal, useToast } from './ui.jsx';

const PROVINCES = ['Punjab', 'Sindh', 'Khyber Pakhtunkhwa', 'Balochistan', 'Islamabad Capital Territory', 'Gilgit-Baltistan', 'Azad Jammu and Kashmir'];
const EMPTY = { whatsapp_number: '', customer_name: '', phone: '', address: '', city: '', province: '', postal_code: '', notes: '' };
const digits = (v) => v.replace(/\D/g, '');

/** The value, once it has not changed for a moment. */
function useSettled(value, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** An order the team writes itself. customerId: start with the details of this customer. */
export function NewOrder({ customerId, onClose, onSaved }) {
  const toast = useToast();
  const { accounts, selected, many } = useAccounts();
  const usable = accounts.filter((a) => a.enabled && a.configured);
  const [f, setF] = useState(EMPTY);
  const [account, setAccount] = useState(null); // chosen by hand
  const [lines, setLines] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  // A customer we know: fill in what is still empty.
  const number = useSettled(digits(f.whatsapp_number));
  const lookup = number.length >= 10 ? `/orders/customer${qs({ phone: number })}` : customerId && !f.whatsapp_number ? `/orders/customer${qs({ customer_id: customerId })}` : null;
  const { data: found } = useApi(lookup, { deps: [lookup] });
  const known = lookup ? found?.items || [] : [];
  const sender = account || known[0]?.account_id || selected || usable[0]?.id || null;
  const customer = known.find((c) => c.account_id === sender) || known[0];
  const filled = useRef(null);
  useEffect(() => {
    if (!customer || filled.current === customer.id) return;
    filled.current = customer.id;
    const same = customer.phone && customer.phone !== customer.wa_id ? phone(customer.phone) : '';
    const have = {
      whatsapp_number: phone(customer.wa_id), customer_name: customer.name, phone: same, address: customer.address,
      city: customer.city, province: customer.province, postal_code: customer.postal_code,
    };
    setF((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v || have[k] || ''])));
  }, [customer]);

  const items = lines.map((l) => ({ sku: l.product.sku, size: l.size || null, quantity: l.quantity, unit_price: l.price === '' ? null : Number(l.price) }));
  const settled = useSettled(JSON.stringify(items));
  useEffect(() => {
    let live = true;
    if (settled === '[]') setQuote(null);
    else api.post('/orders/quote', { items: JSON.parse(settled) }).then((q) => live && setQuote(q)).catch((e) => live && setQuote({ problems: [{ message: e.message }] }));
    return () => { live = false; };
  }, [settled]);

  const add = (p) => setLines((l) => {
    const size = p.sizes.length === 1 ? p.sizes[0] : '';
    return [...l, { key: Math.random(), product: p, size, quantity: 1, price: p.price == null ? '' : String(Number(p.price)) }];
  });
  const change = (key, patch) => setLines((l) => l.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const order = await api.post('/orders', { ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim()])), account_id: sender, items, language: 'roman_urdu' });
      toast(`Order ${order.order_number} saved. Nothing was sent to the customer yet.`);
      onSaved(order);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  const current = settled === JSON.stringify(items) ? quote : null;
  const ready = lines.length > 0 && current && !current.problems.length && sender && ['whatsapp_number', 'customer_name', 'address', 'city'].every((k) => f[k].trim());
  const input = (k, label, props = {}, hint) => <Field label={label} hint={hint}><input className="input" value={f[k]} onChange={set(k)} {...props} /></Field>;

  return (
    <Modal wide title="New order" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!ready || busy} onClick={save}>{busy ? 'Saving…' : 'Save order'}</button>
    </>}>
      <div className="stack new-order">
        <section className="stack">
          <h3>Customer</h3>
          <div className="form-grid">
            {input('whatsapp_number', 'WhatsApp number', { inputMode: 'tel', autoFocus: true, placeholder: '03XX XXXXXXX' })}
            {input('customer_name', 'Full name')}
            {input('phone', 'Contact number (if different)', { inputMode: 'tel' })}
            {many && (
              <Field label="Send from">
                <select className="select" value={sender || ''} onChange={(e) => setAccount(Number(e.target.value))}>
                  {usable.map((a) => <option key={a.id} value={a.id}>{a.name}{a.display_phone ? ` · ${a.display_phone}` : ''}</option>)}
                </select>
              </Field>
            )}
          </div>
          {customer && (customer.open_order
            ? <div className="alert warn">This customer already has an open order: {customer.open_order}. Finish or cancel it before you write a new one.</div>
            : <div className="small muted">Known customer. {customer.window_open ? 'Wrote in the last 24 hours, so the summary can go out right away.' : customer.last_inbound_at ? `Last wrote ${dateTime(customer.last_inbound_at)}.` : 'Has not written to this WhatsApp yet.'}</div>)}
          <div className="form-grid">
            <Field label="Complete address" full><textarea className="textarea" rows={2} placeholder="House, street, area" value={f.address} onChange={set('address')} /></Field>
            {input('city', 'City')}
            <Field label="Province">
              <select className="select" value={f.province} onChange={set('province')}>
                <option value="">From the city</option>
                {PROVINCES.map((p) => <option key={p}>{p}</option>)}
              </select>
            </Field>
            {input('postal_code', 'Postal code (optional)', { inputMode: 'numeric' })}
          </div>
        </section>

        <section className="stack">
          <h3>Shoes</h3>
          <PickShoe onPick={add} />
          {lines.map((l) => (
            <div key={l.key} className="order-line">
              {l.product.images?.[0] ? <img className="thumb" src={thumb(l.product.images[0].url, 128)} alt="" /> : <div className="thumb" />}
              <div className="name">{l.product.name}<div className="faint small mono">{l.product.sku}{l.product.sizes.length === 1 ? ` · size ${l.size}` : ''}</div></div>
              {l.product.sizes.length > 1 && (
                <select className="select" aria-label="Size" value={l.size} onChange={(e) => change(l.key, { size: e.target.value })}>
                  <option value="">Size?</option>
                  {l.product.sizes.map((s) => <option key={s}>{s}</option>)}
                </select>
              )}
              <div className="qty" role="group" aria-label="Pairs">
                <button type="button" className="btn sm" aria-label="One pair less" disabled={l.quantity <= 1} onClick={() => change(l.key, { quantity: l.quantity - 1 })}><Minus /></button>
                <b>{l.quantity}</b>
                <button type="button" className="btn sm" aria-label="One pair more" disabled={l.quantity >= l.product.quantity} onClick={() => change(l.key, { quantity: l.quantity + 1 })}><Plus /></button>
              </div>
              <label className="price"><span className="small muted">Price per pair, Rs.</span>
                <input className="input" type="number" min="1" inputMode="numeric" value={l.price} onChange={(e) => change(l.key, { price: e.target.value })} /></label>
              <button type="button" className="btn sm ghost" aria-label={`Remove ${l.product.name}`} onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))}><Trash2 /></button>
            </div>
          ))}
          {quote?.problems.length > 0 && lines.length > 0 && <div className="alert warn">{quote.problems.map((p) => <div key={p.message}>{p.message}</div>)}</div>}
        </section>

        {input('notes', 'Note for the team (the customer does not see it)')}

        {lines.length > 0 && current && !current.problems.length && (
          <dl className="order-total">
            <div><dt>Shoes ({current.pairs} pair{current.pairs > 1 ? 's' : ''})</dt><dd>{pkr(current.subtotal)}</dd></div>
            {current.bundle_discount > 0 && <div><dt>Bundle offer</dt><dd>−{pkr(current.bundle_discount)}</dd></div>}
            <div><dt>Delivery charge, paid in advance</dt><dd>{pkr(current.advance_amount)}</dd></div>
            <div className="sum"><dt>Cash on delivery</dt><dd>{pkr(current.cod_amount)}</dd></div>
          </dl>
        )}
        <ErrorBox error={error} />
        <p className="small muted">Saving sends nothing. The next screen shows the order summary with the “Notify customer” button.</p>
      </div>
    </Modal>
  );
}

function PickShoe({ onPick }) {
  const [q, setQ] = useState('');
  const words = useSettled(q.trim());
  const { data, error } = useApi(words.length >= 2 ? `/products${qs({ q: words, purpose: 'retail', stock_status: 'available', limit: 8 })}` : null, { deps: [words] });
  const open = q.trim().length >= 2 && words.length >= 2;
  return (
    <div className="pick-shoe">
      <input className="input" type="search" aria-label="Find a shoe" placeholder="Find a shoe by name or SKU, then tap it" value={q} onChange={(e) => setQ(e.target.value)} />
      <ErrorBox error={error} />
      {open && data && (data.items.length ? (
        <div className="pick-list">
          {data.items.map((p) => (
            <button key={p.id} type="button" onClick={() => { onPick(p); setQ(''); }}>
              {p.images?.[0] ? <img className="thumb" src={thumb(p.images[0].url, 128)} alt="" /> : <div className="thumb" />}
              <span className="name">{p.name}<span className="faint small mono">{p.sku} · {p.sizes.length ? `size ${p.sizes.join(', ')}` : 'no size'} · {p.quantity} in stock</span></span>
              <span className="nowrap">{pkr(p.price)}</span>
            </button>
          ))}
        </div>
      ) : <p className="small muted">No pair in stock matches “{words}”.</p>)}
    </div>
  );
}
