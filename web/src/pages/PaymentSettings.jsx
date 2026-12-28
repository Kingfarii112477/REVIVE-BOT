import { Fragment, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { useCan } from '../lib/admin.js';
import { dateTime } from '../lib/format.js';
import { ErrorBox, Field, Modal, PageHead, Segmented, Spinner, useToast } from '../components/ui.jsx';

const PAYMENT = ['payment_method_name', 'payment_bank_name', 'payment_account_title', 'payment_account_number', 'advance_delivery_charge', 'wholesale_price', 'wholesale_advertised_price', 'wholesale_token_small', 'wholesale_token_large', 'payment_instructions'];
const ORDER = ['dispatch_whatsapp_number', 'order_abandon_days', 'payment_proof_retention_days', 'photo_max_per_product'];
const LABELS = {
  payment_method_name: 'Payment method', payment_bank_name: 'Bank', payment_account_title: 'Account title', payment_account_number: 'Account number',
  advance_delivery_charge: 'Advance delivery charge per pair', wholesale_token_amount: 'Wholesale token', wholesale_price: 'Wholesale price per pair', wholesale_advertised_price: 'Advertised price per pair', wholesale_token_small: 'Wholesale token (smaller)', wholesale_token_large: 'Wholesale token (larger)', payment_instructions: 'Extra instructions',
};

export default function PaymentSettings() {
  const toast = useToast();
  const canPay = useCan('payment_settings');
  const canAi = useCan('ai_settings');
  const [all, setAll] = useState(null);
  const [draft, setDraft] = useState({});
  const [error, setError] = useState(null);
  const [ask, setAsk] = useState(false);
  const [saving, setSaving] = useState(false);
  const audit = useApi(canPay ? '/settings/audit?group=payment' : null);

  useEffect(() => {
    api.get('/settings').then((d) => { setAll(d); setDraft(Object.fromEntries([...PAYMENT, ...ORDER].map((k) => [k, d.settings[k]]))); }).catch(setError);
  }, []);
  if (error) return <ErrorBox error={error} />;
  if (!all) return <Spinner />;

  const changed = (keys) => keys.filter((k) => JSON.stringify(all.settings[k]) !== JSON.stringify(draft[k]));
  const payChanged = changed(PAYMENT);
  const orderChanged = changed(ORDER);
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));

  const save = async (keys, password) => {
    setSaving(true);
    try {
      const patch = Object.fromEntries(keys.map((k) => [k, draft[k]]));
      if (password) patch.confirm_password = password;
      const r = await api.patch('/settings', patch);
      setAll({ ...all, settings: r.settings });
      setDraft((d) => ({ ...d, ...Object.fromEntries(keys.map((k) => [k, r.settings[k]])) }));
      setAsk(false);
      toast(password ? 'Payment details saved. New orders use them; earlier orders keep what they were shown.' : 'Saved');
      audit.reload();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const d = draft;
  const ready = d.payment_method_name && d.payment_account_title && d.payment_account_number;
  const ro = !canPay;
  return (
    <>
      <PageHead title="Payment & order settings" sub="The account customers pay the advance delivery charge into, and how orders are handled." />
      <div className="stack">
        <div className="card stack">
          <div className="spread wrap">
            <h2>Advance payment account</h2>
            {canPay && <button className="btn primary" disabled={!payChanged.length || saving} onClick={() => setAsk(true)}>Save payment details…</button>}
          </div>
          {!ready && <div className="alert warn">Payment details are not set. Until they are, the bot hands orders to your team instead of asking for payment.</div>}
          {ro && <div className="alert info">Only the owner (or a member with the “payment settings” permission) can change these.</div>}
          <div className="form-grid">
            <Field label="Payment method" hint="Shown to the customer, e.g. Easypaisa">
              <input className="input" disabled={ro} value={d.payment_method_name} onChange={(e) => set('payment_method_name', e.target.value)} />
            </Field>
            <Field label="Bank"><input className="input" disabled={ro} value={d.payment_bank_name} onChange={(e) => set('payment_bank_name', e.target.value)} /></Field>
            <Field label="Account title"><input className="input" disabled={ro} value={d.payment_account_title} onChange={(e) => set('payment_account_title', e.target.value)} /></Field>
            <Field label="Account number"><input className="input mono" disabled={ro} inputMode="numeric" value={d.payment_account_number} onChange={(e) => set('payment_account_number', e.target.value)} /></Field>
            <Field label="Advance delivery charge per pair (PKR)" hint="Paid in advance for every pair: 2 pairs pay it twice, 3 pairs three times. The product price is paid in cash on delivery.">
              <input className="input" disabled={ro} type="number" min="0" max="10000" value={d.advance_delivery_charge} onChange={(e) => set('advance_delivery_charge', e.target.value === '' ? '' : Number(e.target.value))} />
            </Field>
            <Field label="Wholesale price per pair (PKR)" hint="The AI tells wholesale buyers this price. 0 = your team gives the rate.">
              <input className="input" disabled={ro} type="number" min="0" value={d.wholesale_price} onChange={(e) => set('wholesale_price', e.target.value === '' ? '' : Number(e.target.value))} />
            </Field>
            <Field label="Advertised price per pair (PKR)" hint="Mentioned next to the wholesale price. It must be a price you really advertised. 0 = not mentioned.">
              <input className="input" disabled={ro} type="number" min="0" value={d.wholesale_advertised_price} onChange={(e) => set('wholesale_advertised_price', e.target.value === '' ? '' : Number(e.target.value))} />
            </Field>
            <Field label="Wholesale token: smaller amount (PKR)" hint="Refundable. The first step for a wholesale buyer, who chooses one of the two amounts or agrees another one with you.">
              <input className="input" disabled={ro} type="number" min="100" value={d.wholesale_token_small} onChange={(e) => set('wholesale_token_small', e.target.value === '' ? '' : Number(e.target.value))} />
            </Field>
            <Field label="Wholesale token: larger amount (PKR)" hint="Enter the same number twice to suggest one amount.">
              <input className="input" disabled={ro} type="number" min="100" value={d.wholesale_token_large} onChange={(e) => set('wholesale_token_large', e.target.value === '' ? '' : Number(e.target.value))} />
            </Field>
          </div>
          <Field label="Extra payment instructions (optional)" hint="Added under the account details, e.g. “Send the screenshot in this chat”.">
            <textarea className="textarea" rows={2} disabled={ro} value={d.payment_instructions} onChange={(e) => set('payment_instructions', e.target.value)} />
          </Field>
          <Preview d={d} />
          <p className="faint small">Saving asks for your password again. Each change is recorded below and sent as an alert. Orders that already received the details keep them.</p>
        </div>

        {canPay && (
          <div className="card">
            <h2>Change history</h2>
            {!audit.data ? <Spinner /> : audit.data.length === 0 ? <p className="faint small">No changes yet.</p> : (
              <div className="table-wrap"><table>
                <thead><tr><th>When</th><th>Setting</th><th>Before</th><th>After</th><th>By</th></tr></thead>
                <tbody>{audit.data.map((a) => (
                  <tr key={a.id}><td className="nowrap small">{dateTime(a.created_at)}</td><td>{LABELS[a.key] || a.key}</td>
                    <td className="mono small">{String(a.old_value ?? '—')}</td><td className="mono small">{String(a.new_value ?? '—')}</td><td className="small">{a.changed_by_email || a.changed_by_name || '—'}</td></tr>
                ))}</tbody>
              </table></div>
            )}
          </div>
        )}

        <div className="card stack">
          <div className="spread wrap">
            <h2>Orders, dispatch and photos</h2>
            {canAi && <button className="btn primary" disabled={!orderChanged.length || saving} onClick={() => save(orderChanged)}>{saving ? 'Saving…' : 'Save'}</button>}
          </div>
          <div className="form-grid">
            <Field label="Dispatch WhatsApp number (optional)" hint="Gets the dispatch slip of every confirmed order. Free-form messages arrive only if this number wrote to the business in the last 24 hours.">
              <input className="input" disabled={!canAi} placeholder="03XX XXXXXXX" value={d.dispatch_whatsapp_number} onChange={(e) => set('dispatch_whatsapp_number', e.target.value)} />
            </Field>
            <Field label="Cancel unpaid orders after (days)" hint="Only orders with no payment and no customer message for this long.">
              <input className="input" disabled={!canAi} type="number" min="1" max="30" value={d.order_abandon_days} onChange={(e) => set('order_abandon_days', Number(e.target.value))} />
            </Field>
            <Field label="Keep payment screenshots (days)" hint="After this the image is deleted; its fingerprint is kept so it can never be re-used.">
              <input className="input" disabled={!canAi} type="number" min="7" max="365" value={d.payment_proof_retention_days} onChange={(e) => set('payment_proof_retention_days', Number(e.target.value))} />
            </Field>
            <Field label="Photos per product sent at once" hint="All photos of the chosen product are sent in this batch size; the customer can ask for more.">
              <input className="input" disabled={!canAi} type="number" min="1" max="20" value={d.photo_max_per_product} onChange={(e) => set('photo_max_per_product', Number(e.target.value))} />
            </Field>
          </div>
        </div>
      </div>
      {ask && <PasswordModal changed={payChanged} draft={draft} current={all.settings} saving={saving} onCancel={() => setAsk(false)} onConfirm={(pw) => save(payChanged, pw)} />}
    </>
  );
}

function PasswordModal({ changed, draft, current, saving, onCancel, onConfirm }) {
  const [pw, setPw] = useState('');
  return (
    <Modal title="Confirm payment details" onClose={onCancel}
      footer={<><button className="btn" onClick={onCancel} disabled={saving}>Cancel</button>
        <button className="btn primary" disabled={!pw || saving} onClick={() => onConfirm(pw)}>{saving ? 'Saving…' : 'Save'}</button></>}>
      <div className="stack">
        <p className="small">Customers will send money to these details. Check every digit.</p>
        <dl className="kv">{changed.map((k) => (
          <Fragment key={k}><dt>{LABELS[k]}</dt><dd><span className="faint">{String(current[k] ?? '—') || '—'}</span> → <strong className="mono">{String(draft[k] ?? '—') || '—'}</strong></dd></Fragment>
        ))}</dl>
        <Field label="Your password">
          <input className="input" type="password" autoComplete="current-password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && pw && onConfirm(pw)} />
        </Field>
      </div>
    </Modal>
  );
}

/** The real customer message, rendered by the server from the values in the form (nothing is saved). */
function Preview({ d }) {
  const [lang, setLang] = useState('en');
  const [text, setText] = useState('');
  const [err, setErr] = useState(null);
  const body = {
    method: d.payment_method_name || '', bank: d.payment_bank_name || '', title: d.payment_account_title || '', number: d.payment_account_number || '',
    amount: Number(d.advance_delivery_charge) || 0, instructions: d.payment_instructions || '', language: lang,
  };
  const key = JSON.stringify(body);
  useEffect(() => {
    const t = setTimeout(() => {
      api.post('/settings/payment-preview', JSON.parse(key)).then((r) => { setText(r.text); setErr(null); }).catch(setErr);
    }, 300);
    return () => clearTimeout(t);
  }, [key]);
  return (
    <div>
      <div className="spread wrap" style={{ marginBottom: 6 }}>
        <span className="small muted">What the customer receives after tapping I AGREE (sample order, PKR 5,500 product). The AI never types these details itself.</span>
        <Segmented size="sm" value={lang} onChange={setLang} options={[{ value: 'en', label: 'English' }, { value: 'roman_urdu', label: 'Roman Urdu' }, { value: 'ur', label: 'اردو' }]} />
      </div>
      {err ? <ErrorBox error={err} /> : <div className="copy-block small" dir={lang === 'ur' ? 'rtl' : 'ltr'}>{text || '…'}</div>}
    </div>
  );
}
