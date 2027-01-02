import { useState } from 'react';
import { api } from '../../lib/api.js';
import { useAdmin, useCan } from '../../lib/admin.js';
import { timeAgo } from '../../lib/format.js';
import { useApi } from '../../lib/hooks.js';
import { Badge, ConfirmDialog, ErrorBox, Field, Modal, Skeleton, Switch } from '../ui.jsx';
import { useRun } from './useRun.js';

const SWITCHES = [
  ['statistics', 'Count visits', 'How often pairs, videos and pages are opened. No names, no phone numbers.'],
  ['stylist', 'Ask for a shoe', 'Customers write what they want. Most wishes are answered without AI.'],
  ['photo_search', 'Search with a photo', 'The photo stays on the customer’s phone.'],
  ['quiz', 'Find my match', 'Five questions, then pairs in stock that fit.'],
  ['battle', 'Sneaker battle', 'Five battles a day from pairs in stock.'],
  ['reviews', 'Reviews', 'From customers with a delivered order, after you have read them.'],
  ['login', 'Log in with WhatsApp', 'Customers see their own orders. Needed for reviews and the club.'],
  ['alerts', 'Alerts', 'In the app: a saved pair got cheaper, or a new pair fits a saved search.'],
  ['earlier_price', 'Earlier price', 'Shows the real earlier price when you lower one.'],
];
const LEVELS = ['Trendsetter', 'Insider', 'REVIVE Elite'];

/** Every new part of the shop can be switched off here without an update. */
export function Features() {
  const { data, error, reload } = useApi('/shop-manage/features');
  const admin = useAdmin();
  if (!data) return error ? <ErrorBox error={error} /> : <Skeleton rows={6} />;
  return (
    <div className="stack">
      <Switches key={JSON.stringify(data)} data={data} reload={reload} />
      {admin.role === 'owner' && <Hooks />}
    </div>
  );
}

function Switches({ data, reload }) {
  const [f, setF] = useState(data);
  const [saving, setSaving] = useState(false);
  const money = useCan('pricing');
  const run = useRun(reload);
  const set = (k, v) => setF({ ...f, [k]: v });
  const number = (k, props) => <input className="input" type="number" disabled={!money && k !== 'stylist_daily'} value={f[k]} onChange={(e) => set(k, Number(e.target.value))} {...props} />;
  const save = async () => { setSaving(true); await run(() => api.put('/shop-manage/features', f), 'Saved. Customers see it within a few minutes.'); setSaving(false); };
  return (
    <>
      <section className="card stack">
        <div><h2>Parts of the shop</h2><p className="faint small">A part that is off disappears from the shop. Nothing is deleted.</p></div>
        {SWITCHES.map(([k, label, about]) => <div key={k} className="spread"><div><strong>{label}</strong><div className="faint small">{about}</div></div><Switch checked={f[k]} onChange={(v) => set(k, v)} label={<span className="sr">{label}</span>} /></div>)}
        {f.stylist && <Field label="AI answers a day for “Ask for a shoe”" hint="Only for wishes the shop cannot read itself. They use the same free Gemini quota as the WhatsApp agent. 0 switches the AI off here.">{number('stylist_daily', { min: 0, max: 400 })}</Field>}
      </section>
      <section className="card stack">
        <div className="spread"><div><h2>REVIVE Club</h2><p className="faint small">Points for delivered orders, levels and rewards. Every discount costs you money, so decide the values first.</p></div><Switch checked={f.club} onChange={(v) => money && set('club', v)} label={<span className="sr">REVIVE Club</span>} /></div>
        {!money && <p className="faint small">Changing the club needs the permission for prices.</p>}
        {f.club && !f.login && <div className="alert warn">The club needs “Log in with WhatsApp”.</div>}
        <div className="grid two">
          <Field label="Points for PKR 1,000 of shoes">{number('points_per_1000', { min: 1, max: 1000 })}</Field>
          <Field label="Points stay for (months)">{number('points_months', { min: 1, max: 60 })}</Field>
          <Field label="Points for inviting a friend" hint="Given when the friend’s first pair was delivered. 0 switches it off.">{number('referral_points', { min: 0, max: 10000 })}</Field>
          {LEVELS.map((name, i) => <Field key={name} label={`${name} from (points)`}><input className="input" type="number" min={1} disabled={!money} value={f.level_points[i]} onChange={(e) => set('level_points', f.level_points.map((n, at) => (at === i ? Number(e.target.value) : n)))} /></Field>)}
        </div>
      </section>
      <div className="row"><button className="btn primary" disabled={saving || JSON.stringify(f) === JSON.stringify(data)} onClick={save}>{saving ? 'Saving…' : 'Save'}</button></div>
    </>
  );
}

const EVENTS = { 'product.created': 'New product', 'product.stock': 'Stock changed', 'product.price': 'Price changed', 'order.created': 'New order', 'order.status': 'Order status changed', 'enquiry.created': 'New customer chat', 'review.created': 'New review' };

/** Signed messages to n8n, Make or any other tool. Optional: without one the shop works the same. */
function Hooks() {
  const { data, error, reload } = useApi('/shop-manage/hooks');
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [secret, setSecret] = useState(null);
  const run = useRun(reload);
  const save = async (h) => {
    const r = await run(() => (h.id ? api.put(`/shop-manage/hooks/${h.id}`, h) : api.post('/shop-manage/hooks', h)), 'Saved');
    if (r) { setEditing(null); if (r.secret) setSecret(r.secret); }
  };
  return (
    <section className="card stack">
      <div className="spread wrap"><div><h2>Messages to other tools</h2><p className="faint small">Tells n8n, Make or your own tool when something happens. Optional. Orders and chats carry the customer’s number, so only you can set this up.</p></div>
        <button className="btn" onClick={() => setEditing({ name: '', url: '', events: ['order.created'], active: true })}>+ Add a tool</button></div>
      <ErrorBox error={error} />
      {data?.hooks.map((h) => (
        <div key={h.id} className="spread wrap">
          <div style={{ minWidth: 0 }}><strong>{h.name}</strong> {!h.active && <Badge tone="gray" plain>Off</Badge>}{h.last_error && <Badge tone="warn">{h.last_error}</Badge>}
            <div className="faint small" style={{ overflowWrap: 'anywhere' }}>{h.url}</div><div className="small muted">{h.events.map((e) => EVENTS[e]).join(', ')}</div>
            <div className="faint small">{h.last_ok_at ? `Last message arrived ${timeAgo(h.last_ok_at)}` : 'No message arrived yet'}{h.waiting ? `, ${h.waiting} waiting` : ''}{h.failed ? `, ${h.failed} given up` : ''}</div></div>
          <div className="row"><button className="btn sm" onClick={() => setEditing(h)}>Edit</button><button className="btn sm danger" onClick={() => setRemoving(h)}>Delete</button></div>
        </div>
      ))}
      {data?.hooks.length > 0 && <div><button className="btn sm" onClick={async () => { const r = await run(() => api.post('/shop-manage/hooks/send')); if (r) setEditing(null); }}>Send waiting messages now</button><span className="faint small"> They go out by themselves every 30 minutes.</span></div>}
      {editing && <HookForm hook={editing} onClose={() => setEditing(null)} onSave={save} />}
      {secret && <Modal title="Signing key" onClose={() => setSecret(null)}><div className="stack"><p>Put this key into your tool, so it can check that a message really comes from here. It is shown only now.</p><input className="input mono" readOnly value={secret} onFocus={(e) => e.target.select()} aria-label="Signing key" />
        <p className="faint small">Header x-revive-signature is “sha256=” and the HMAC-SHA256 of x-revive-time, a dot and the body.</p><button className="btn primary" onClick={() => setSecret(null)}>I have saved it</button></div></Modal>}
      {removing && <ConfirmDialog title={`Delete “${removing.name}”?`} danger confirmLabel="Delete" onCancel={() => setRemoving(null)} onConfirm={async () => { await run(() => api.del(`/shop-manage/hooks/${removing.id}`), 'Deleted'); setRemoving(null); }}><p>Messages that are still waiting for it are deleted too.</p></ConfirmDialog>}
    </section>
  );
}

function HookForm({ hook, onClose, onSave }) {
  const [h, setH] = useState(hook);
  const flip = (e) => setH({ ...h, events: h.events.includes(e) ? h.events.filter((x) => x !== e) : [...h.events, e] });
  return (
    <Modal title={h.id ? 'Edit tool' : 'Add a tool'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); onSave({ ...(h.id ? { id: h.id } : {}), name: h.name, url: h.url, events: h.events, active: h.active }); }}>
        <Field label="Name"><input className="input" required maxLength={60} value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} placeholder="n8n" /></Field>
        <Field label="Address" hint="The webhook address from your tool, starting with https://"><input className="input" type="url" required maxLength={500} value={h.url} onChange={(e) => setH({ ...h, url: e.target.value })} placeholder="https://" /></Field>
        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}><legend className="small muted">Tell it about</legend>{Object.entries(EVENTS).map(([e, label]) => <label key={e} className="row"><input type="checkbox" checked={h.events.includes(e)} onChange={() => flip(e)} /> {label}</label>)}</fieldset>
        <Switch checked={h.active} onChange={(active) => setH({ ...h, active })} label="On" />
        <div className="row"><button className="btn primary" disabled={!h.events.length}>Save</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}
