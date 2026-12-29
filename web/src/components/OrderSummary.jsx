import { useState } from 'react';
import { Copy, MessageCircle, Send } from 'lucide-react';
import { api } from '../lib/api.js';
import { useCan } from '../lib/admin.js';
import { dateTime, phone } from '../lib/format.js';
import { useApi } from '../lib/hooks.js';
import { Segmented, Spinner, useToast } from './ui.jsx';

const LANGUAGES = [{ value: 'en', label: 'English' }, { value: 'roman_urdu', label: 'Roman Urdu' }, { value: 'ur', label: 'اردو' }];
const LAST = { queued: 'being sent', sent: 'sent', delivered: 'delivered', read: 'read by the customer', failed: 'NOT delivered' };

/** WhatsApp shows *words* in bold. */
const bold = (text) => text.split(/(\*[^*\n]+\*)/).map((s, i) => (/^\*[^*\n]+\*$/.test(s) ? <strong key={i}>{s.slice(1, -1)}</strong> : s));

/** The order in words: to read, to copy, and to send to the customer. */
export function OrderSummary({ order, onChange }) {
  const toast = useToast();
  const canSend = useCan('orders');
  const [lang, setLang] = useState('');
  const [busy, setBusy] = useState(false);
  const { data, error, reload } = useApi(`/orders/${order.id}/message${lang ? `?lang=${lang}` : ''}`, { deps: [order.updated_at], interval: 15000 });
  if (!data) return error ? <div className="alert err">{error.message}</div> : <Spinner />;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data.text);
      toast('Order summary copied');
    } catch {
      toast('Copy failed: select the text and copy it yourself', 'err');
    }
  };
  const notify = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/orders/${order.id}/notify`, { lang: data.language });
      if (r.sent) toast(`Order summary sent to ${phone(data.to)}${r.note ? `. ${r.note}` : ''}`);
      else if (r.queued) toast(`Not sent yet. ${r.nudged ? 'Your approved template went out, and the' : 'The'} summary follows as soon as the customer writes.`, 'err');
      else toast(`NOT sent: ${r.reason}`, 'err');
    } catch (e) {
      toast(`NOT sent: ${e.message}`, 'err');
    } finally {
      setBusy(false);
      reload();
      onChange?.();
    }
  };
  const { last } = data;
  return (
    <section className="card order-summary" aria-label="Order summary">
      <div className="spread wrap">
        <h3>Order summary</h3>
        <Segmented size="sm" value={data.language} onChange={setLang} options={LANGUAGES} />
      </div>
      <div className="summary-text" dir={data.language === 'ur' ? 'rtl' : 'ltr'}>{bold(data.text)}</div>
      {canSend && !data.window_open && (
        <div className="alert info">
          This customer has not written in the last 24 hours, so WhatsApp takes no message from the system now.{' '}
          {data.waiting ? 'The summary is waiting and goes out as soon as they write.' : `“Notify customer” ${data.template ? 'sends your approved template and ' : ''}lets the summary go out as soon as they write.`}{' '}
          To reach them now, send it yourself with “Open WhatsApp”.
        </div>
      )}
      <div className="row wrap">
        {canSend && <button className="btn primary" disabled={busy || (!data.window_open && data.waiting)} onClick={notify}><Send aria-hidden="true" />{busy ? 'Sending…' : 'Notify customer'}</button>}
        <button className="btn" onClick={copy}><Copy aria-hidden="true" />Copy</button>
        {canSend && !data.window_open && (
          <a className="btn" href={`https://wa.me/${data.to}?text=${encodeURIComponent(data.text)}`} target="_blank" rel="noreferrer"><MessageCircle aria-hidden="true" />Open WhatsApp</a>
        )}
      </div>
      <div className="small muted">
        {last ? <span className={last.status === 'failed' ? 'bad-text' : ''}>Last message: {LAST[last.status] || last.status} · {dateTime(last.created_at)}{last.error ? ` · ${last.error}` : ''}</span> : 'Nothing sent to the customer yet.'}
        {data.buttons.length > 0 && <div>On WhatsApp it also has the buttons {data.buttons.join(' and ')}.</div>}
      </div>
    </section>
  );
}
