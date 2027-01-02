import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Bot } from 'lucide-react';
import { api, qs } from '../lib/api.js';
import { useAdmin, useCan } from '../lib/admin.js';
import { AccountBadge, useAccounts } from '../lib/accounts.jsx';
import { useApi } from '../lib/hooks.js';
import { customerName, dateTime, LANGUAGE_NAMES, phone, pkr, timeAgo } from '../lib/format.js';
import { Badge, ConfirmDialog, Empty, ErrorBox, ModeBadge, OrderStatus, PageHead, Segmented, Spinner, useToast } from '../components/ui.jsx';

const STATUS_ICON = { queued: '🕓', sent: '✓', delivered: '✓✓', read: '✓✓', failed: '⚠', received: '' };

export default function Conversations() {
  const { id } = useParams();
  const { withAccount } = useAccounts();
  const [filter, setFilter] = useState({ mode: '', q: '', unread: '', assigned: '' });
  const [inMessages, setInMessages] = useState(false);
  const words = filter.q.trim();
  const { data: list, error, reload } = useApi(withAccount(`/conversations${qs(inMessages ? { ...filter, q: '' } : filter)}`), { interval: 6000, deps: [JSON.stringify(filter)] });
  const { data: found } = useApi(inMessages && words.length >= 2 ? withAccount(`/messages/search${qs({ q: words })}`) : null, { deps: [words] });
  return (
    <>
      <PageHead title="Live WhatsApp conversations" sub="Every customer chat. The AI answers automatically unless a human takes over.">
        <ResumeAll onDone={reload} />
      </PageHead>
      <ErrorBox error={error} />
      <div className={`card pad0 chat-layout with-side ${id ? 'has-active' : ''}`}>
        <div className="chat-list">
          <div style={{ padding: 10, borderBottom: '1px solid var(--line)' }} className="stack">
            <input className="input" aria-label="Search" placeholder={inMessages ? 'Search in messages…' : 'Search name or number…'} value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
            <Segmented size="sm" value={inMessages} onChange={setInMessages} options={[{ value: false, label: 'Customers' }, { value: true, label: 'Messages' }]} />
            <div className="row wrap">
              {[['', 'All'], ['ai', 'AI'], ['human', 'Human']].map(([v, l]) => (
                <button key={v} className={`btn sm ${filter.mode === v ? 'primary' : ''}`} onClick={() => setFilter({ ...filter, mode: v })}>{l}</button>
              ))}
              <button className={`btn sm ${filter.unread ? 'primary' : ''}`} aria-pressed={Boolean(filter.unread)} onClick={() => setFilter({ ...filter, unread: filter.unread ? '' : 'true' })}>Unread</button>
              <button className={`btn sm ${filter.assigned === 'me' ? 'primary' : ''}`} aria-pressed={filter.assigned === 'me'} onClick={() => setFilter({ ...filter, assigned: filter.assigned === 'me' ? '' : 'me' })}>Mine</button>
            </div>
          </div>
          {inMessages && words.length >= 2 ? (!found ? <Spinner /> : !found.length ? <Empty icon="🔎">No message contains “{words}”.</Empty> : found.map((m) => (
            <Link key={m.id} to={`/conversations/${m.conversation_id}`} className="chat-item">
              <div className="spread"><strong className="ellipsis">{customerName(m)}</strong><span className="faint small nowrap">{timeAgo(m.created_at)}</span></div>
              <div className="small muted clamp-2">{m.direction === 'outbound' ? '↪ ' : ''}{m.body}</div>
              <AccountBadge id={m.account_id} />
            </Link>
          ))) : !list ? <Spinner /> : list.length === 0 ? <Empty icon="💬">No conversations yet. They appear when customers message your WhatsApp number.</Empty> :
            list.map((c) => (
              <Link key={c.id} to={`/conversations/${c.id}`} className={`chat-item ${String(c.id) === id ? 'active' : ''}`}>
                <div className="row">
                  <div className="avatar">{(customerName(c) || '?').replace('+', '').slice(0, 1).toUpperCase()}</div>
                  <div className="grow">
                    <div className="spread">
                      <strong className="ellipsis">{customerName(c)}</strong>
                      <span className="faint small nowrap">{timeAgo(c.last_message_at)}</span>
                    </div>
                    <div className="spread">
                      <span className="muted small ellipsis">{c.last_message ? `${c.last_message.direction === 'outbound' ? '↪ ' : ''}${c.last_message.body || `[${c.last_message.type}]`}` : '—'}</span>
                      {c.unread_count > 0 && <span className="unread">{c.unread_count}</span>}
                    </div>
                    <div className="row wrap" style={{ marginTop: 4, gap: 5 }}>
                      <AccountBadge id={c.account_id} />
                      <ModeBadge mode={c.mode} />
                      {c.needs_attention && <Badge tone="warn">Needs attention</Badge>}
                      {c.intent && <Badge tone="violet" plain>{c.intent}</Badge>}
                      {c.assigned_name && <span className="faint small">→ {c.assigned_name}</span>}
                    </div>
                  </div>
                </div>
              </Link>
            ))}
        </div>
        {id ? <ChatPane id={id} /> : <div className="chat-pane"><Empty icon="👈">Select a conversation</Empty></div>}
      </div>
    </>
  );
}

const chats = (n) => `${n} ${n === 1 ? 'chat' : 'chats'}`;

/** Gives every paused chat (of the chosen account) back to the AI, after a confirmation with the real numbers. */
function ResumeAll({ onDone }) {
  const toast = useToast();
  const { withAccount, selected, byId } = useAccounts();
  const { data, reload } = useApi(withAccount('/conversations/paused'), { interval: 6000 });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const n = data?.paused || 0;
  const where = selected ? ` of ${byId(selected)?.name || `WhatsApp ${selected}`}` : '';
  const resume = async () => {
    setBusy(true);
    try {
      const r = await api.post(withAccount('/conversations/resume-all'), {});
      toast(r.resumed ? `AI resumed in ${chats(r.resumed)}` : 'No chat was paused');
      setOpen(false);
      await Promise.all([reload(), onDone()]);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button className="btn primary" disabled={!n} title={data && !n ? 'The AI is already on in every chat' : undefined} onClick={() => setOpen(true)}>
        <Bot size={18} aria-hidden="true" /> Resume AI in all chats{n > 0 && ` (${n})`}
      </button>
      {open && (
        <ConfirmDialog title="Resume AI in all chats?" confirmLabel={`Resume AI in ${chats(n)}`} busy={busy} onConfirm={resume} onCancel={() => setOpen(false)}>
          <p>The AI takes over {chats(n)}{where} that your team is handling now, including complaints and payment questions.</p>
          <p>Nothing is sent right away. The AI answers when a customer writes again, and automatic follow-ups (if switched on) can reach these customers too.</p>
          {data.unanswered > 0 && <div className="alert warn">In {chats(data.unanswered)} the customer wrote last and has no answer yet. Reply there yourself, or the customer waits until they write again.</div>}
        </ConfirmDialog>
      )}
    </>
  );
}

function ChatPane({ id }) {
  const canOrders = useCan('orders');
  const toast = useToast();
  const nav = useNavigate();
  const { data, error, reload } = useApi(`/conversations/${id}`, { interval: 4000 });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [showTpl, setShowTpl] = useState(false);
  const end = useRef(null);
  const count = data?.messages?.length;

  useEffect(() => { api.post(`/conversations/${id}/read`).catch(() => {}); }, [id, count]);
  useEffect(() => { const el = end.current?.parentElement; if (el) el.scrollTop = el.scrollHeight; }, [count, id]);

  if (error) return <div className="chat-pane"><ErrorBox error={error} /></div>;
  if (!data) return <div className="chat-pane"><Spinner /></div>;
  const { conversation: conv, customer, messages, orders, within24h, handover, account, notes, assignments } = data;
  const canSend = account.configured && account.enabled;

  const act = async (fn, ok) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast(ok);
      await reload();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const send = () => act(async () => {
    await api.post(`/conversations/${id}/messages`, { text });
    setText('');
  });

  return (
    <>
      <div className="chat-pane">
        <div className="chat-head">
          <button className="btn sm ghost" onClick={() => nav('/conversations')} aria-label="Back">←</button>
          <div className="avatar">{customerName(customer).replace('+', '').slice(0, 1).toUpperCase()}</div>
          <div className="grow">
            <div className="row wrap"><strong>{customerName(customer)}</strong><AccountBadge id={account.id} full /></div>
            <div className="faint small">{phone(customer.wa_id)} · {within24h ? '🟢 24h window open' : '⚪ 24h window closed (templates only)'}</div>
          </div>
          <ModeBadge mode={conv.mode} />
          {conv.mode === 'ai' ? (
            <button className="btn sm" disabled={busy} onClick={() => act(() => api.post(`/conversations/${id}/takeover`), 'You took over this chat. AI paused.')}>👤 Take over</button>
          ) : (
            <button className="btn sm primary" disabled={busy} onClick={() => act(() => api.post(`/conversations/${id}/resume`, { reply_now: false }), 'AI automation resumed')}>🤖 Resume AI</button>
          )}
        </div>
        {handover && (
          <div className="alert warn" style={{ margin: 10 }}>
            <strong>Human needed</strong> ({handover.category.replace(/_/g, ' ')}): {handover.reason}
          </div>
        )}
        <div className="chat-msgs">
          {messages.map((m) => <Bubble key={m.id} m={m} convId={id} />)}
          <div ref={end} />
        </div>
        {!canSend && <div className="alert err" style={{ margin: 10 }}>{account.name} is {account.enabled ? 'not connected' : 'switched off'}. Replies to this customer can only leave from this number.</div>}
        <div className="composer">
          {within24h ? (
            <>
              <textarea className="textarea grow" rows={1} placeholder={conv.mode === 'ai' ? `Reply from ${account.name} (AI stays on)…` : `Reply from ${account.name}…`}
                value={text} onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && text.trim()) { e.preventDefault(); send(); } }} />
              <button className="btn primary" disabled={busy || !canSend || !text.trim()} onClick={send}>Send</button>
            </>
          ) : (
            <div className="spread grow">
              <span className="muted small">The customer has not messaged in 24 hours. WhatsApp only allows approved templates now.</span>
              <button className="btn" disabled={!canSend} onClick={() => setShowTpl(true)}>Send template</button>
            </div>
          )}
        </div>
      </div>
      <aside className="side-info stack">
        <Assign conv={conv} accountId={account.id} history={assignments} onDone={reload} />
        <div>
          <h3>Customer</h3>
          <dl className="kv" style={{ marginTop: 8 }}>
            <dt>Name</dt><dd>{customer.name || '—'}</dd>
            <dt>WhatsApp name</dt><dd>{customer.profile_name || '—'}</dd>
            <dt>Type</dt><dd>{customer.customer_type}</dd>
            <dt>City</dt><dd>{customer.city || '—'}</dd>
            <dt>Address</dt><dd>{customer.address || '—'}</dd>
            <dt>Language</dt><dd>{customer.language || '—'}</dd>
            <dt>Follow-ups</dt><dd>{customer.opted_out ? <Badge tone="bad">Opted out</Badge> : 'Allowed'}</dd>
          </dl>
          <div style={{ marginTop: 8 }}>{customer.tags.map((t) => <span key={t} className="tag">{t}</span>)}</div>
        </div>
        <div>
          <div className="spread"><h3>AI summary</h3>
            <button className="btn sm" disabled={busy} onClick={() => act(() => api.post(`/conversations/${id}/summarize`), 'Summary updated')}>Summarise</button>
          </div>
          <p className="muted small" style={{ whiteSpace: 'pre-wrap' }}>{conv.summary || 'No summary yet.'}</p>
        </div>
        <div>
          <div className="spread"><h3>Orders</h3>
            {canOrders && <Link className="btn sm" to={`/orders?new=${customer.id}`}>New order</Link>}
          </div>
          {orders.length ? orders.map((o) => (
            <div key={o.id} className="spread" style={{ padding: '6px 0' }}>
              <span className="mono">{o.order_number}</span><span className="small">{pkr(o.total)}</span><OrderStatus status={o.status} />
            </div>
          )) : <p className="faint small">No orders.</p>}
        </div>
        <Recommend id={id} onPick={(line) => setText((x) => (x ? `${x}\n${line}` : line))} />
        <Notes id={id} notes={notes} onDone={reload} />
      </aside>
      {showTpl && <TemplateModal id={id} account={account} onClose={() => setShowTpl(false)} onSent={() => { setShowTpl(false); reload(); }} />}
    </>
  );
}

function Assign({ conv, accountId, history, onDone }) {
  const toast = useToast();
  const { data: people } = useApi(`/conversations/assignees?account_id=${accountId}`);
  const change = async (e) => {
    try {
      await api.post(`/conversations/${conv.id}/assign`, { admin_id: Number(e.target.value) || null });
      onDone();
    } catch (err) { toast(err.message, 'err'); }
  };
  return (
    <div>
      <h3>Assigned to</h3>
      <select className="select" style={{ marginTop: 8, width: '100%' }} aria-label="Assigned to" value={conv.assigned_to || ''} onChange={change}>
        <option value="">Nobody</option>
        {conv.assigned_to && !people?.some((p) => p.id === conv.assigned_to) && <option value={conv.assigned_to}>{conv.assigned_name}</option>}
        {people?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {history.length > 0 && (
        <details className="small faint" style={{ marginTop: 6 }}><summary>History</summary>
          {history.map((h) => <div key={h.id}>{dateTime(h.created_at)}: {h.assigned_name || 'nobody'} (by {h.assigned_by_name || '—'})</div>)}
        </details>
      )}
    </div>
  );
}

function Notes({ id, notes, onDone }) {
  const toast = useToast();
  const me = useAdmin();
  const [text, setText] = useState('');
  const run = async (fn) => { try { await fn(); onDone(); } catch (e) { toast(e.message, 'err'); } };
  return (
    <div>
      <h3>Internal notes</h3>
      <p className="faint small" style={{ margin: '2px 0 8px' }}>Only your team sees these.</p>
      <textarea className="textarea" rows={2} placeholder="Write a note…" value={text} onChange={(e) => setText(e.target.value)} />
      {text.trim() && <button className="btn sm" style={{ marginTop: 6 }} onClick={() => run(async () => { await api.post(`/conversations/${id}/notes`, { body: text }); setText(''); })}>Save note</button>}
      {notes.map((n) => (
        <div key={n.id} className="note">
          <div style={{ whiteSpace: 'pre-wrap' }}>{n.body}</div>
          <div className="spread faint small"><span>{n.author_name} · {dateTime(n.created_at)}</span>
            {(n.author_id === me.id || me.role === 'owner') && <button className="btn ghost sm" aria-label="Delete note" onClick={() => window.confirm('Delete this note?') && run(() => api.del(`/conversations/${id}/notes/${n.id}`))}>✕</button>}</div>
        </div>
      ))}
    </div>
  );
}

function Recommend({ id, onPick }) {
  const { data } = useApi(`/conversations/${id}/recommendations`, { deps: [id] });
  if (!data?.items.length) return null;
  const why = [data.based_on.size && `size ${data.based_on.size}`, data.based_on.brand].filter(Boolean).join(', ');
  return (
    <div>
      <h3>Suggested products</h3>
      <p className="faint small" style={{ margin: '2px 0 8px' }}>{why ? `In stock, looking at ${why}` : 'In stock now'}. Tap to add to your reply.</p>
      {data.items.map((p) => (
        <button key={p.id} type="button" className="rec" onClick={() => onPick(`${p.name} (${p.sku})${p.sizes?.length ? `, size ${p.sizes.join(', ')}` : ''}${p.price ? `: ${pkr(p.price)}` : ''}`)}>
          {p.image ? <img src={p.image} alt="" loading="lazy" /> : <span className="rec-ph">👟</span>}
          <span className="grow"><span className="ellipsis" style={{ display: 'block' }}>{p.name}</span><span className="faint small">{p.sku} · {p.sizes?.join(', ') || 'no size'} · {pkr(p.price)}</span></span>
        </button>
      ))}
    </div>
  );
}

function VoiceNote({ m, convId }) {
  const [play, setPlay] = useState(false);
  const out = m.direction === 'outbound';
  // Customer notes keep transcription info in metadata.voice; our replies keep the speech details at the top level.
  const v = out ? m.metadata || {} : m.metadata?.voice || {};
  const lang = LANGUAGE_NAMES[v.language];
  return (
    <div className="voice-note">
      <div className="small faint">
        {out ? '🔊 Voice reply' : '🎤 Voice note'}{v.duration_sec ? ` · ${Math.round(v.duration_sec)}s` : ''}{lang ? ` · ${lang}` : ''}{out && v.voice_name ? ` · ${v.voice_name}` : ''}
        {!out && v.confidence === 'low' && ' · low confidence'}
      </div>
      {m.media_id && (play
        ? <audio controls autoPlay preload="none" src={`/api/conversations/${convId}/messages/${m.id}/media`} />
        : <button className="btn sm" onClick={() => setPlay(true)}>▶ Play</button>)}
      {m.body ? <div>{!out && <span className="faint small">Transcript: </span>}{m.body}</div>
        : !out && <div className="faint small">{v.transcribed === false ? 'Could not be transcribed' : 'Not transcribed'}{v.error ? ` (${v.error})` : ''}</div>}
    </div>
  );
}

function Bubble({ m, convId }) {
  const out = m.direction === 'outbound';
  const buttons = m.metadata?.buttons;
  const cat = m.metadata?.catalogue;
  if (m.type === 'audio') {
    return (
      <div className={`bubble ${out ? `out ${m.sender}` : 'in'} ${m.status === 'failed' ? 'failed' : ''}`}>
        <VoiceNote m={m} convId={convId} />
        <div className="bubble-meta">
          {out && <span>{m.sender === 'ai' ? '🤖 AI' : '⚙ Auto'}</span>}
          <span>{dateTime(m.created_at)}</span>
          {out && <span title={m.status}>{STATUS_ICON[m.status]}</span>}
        </div>
        {m.status === 'failed' && <div className="small" style={{ color: 'var(--t-bad)' }}>Not delivered: {m.error}</div>}
      </div>
    );
  }
  return (
    <div className={`bubble ${out ? `out ${m.sender}` : 'in'} ${m.status === 'failed' ? 'failed' : ''}`}>
      {m.type === 'image' && m.media_url && <img src={m.media_url} alt="" loading="lazy" />}
      {m.type === 'image' && !m.media_url && m.media_id && <img src={`/api/conversations/${convId}/messages/${m.id}/media`} alt="Customer photo" loading="lazy" />}
      {m.type === 'image' && !out && <div className="faint small">📷 Photo</div>}
      {cat && <div className="faint small">{cat.cart ? '🛒 Cart from the WhatsApp catalogue' : '🏷 About this catalogue item'}: {[...cat.items.map((i) => `${i.name} (${i.sku})${cat.cart ? ` × ${i.quantity}` : ''}`), cat.unknown && `${cat.unknown} not in the inventory`].filter(Boolean).join(', ')}</div>}
      {m.body || (!cat && m.type !== 'text' && m.type !== 'image' && !m.media_url ? <span className="faint">[{m.type}]</span> : null)}
      {buttons && <div className="bubble-btns">{buttons.map((b) => <span key={b.id}>{b.title}</span>)}</div>}
      <div className="bubble-meta">
        {out && <span>{m.sender === 'ai' ? '🤖 AI' : m.sender === 'admin' ? (m.metadata?.source === 'whatsapp_business_app' ? '📱 You (phone)' : '👤 Team') : '⚙ Auto'}</span>}
        <span>{dateTime(m.created_at)}</span>
        {out && <span title={m.status}>{STATUS_ICON[m.status]}</span>}
      </div>
      {m.status === 'failed' && <div className="small" style={{ color: 'var(--t-bad)' }}>Not delivered: {m.error}</div>}
    </div>
  );
}

function TemplateModal({ id, account, onClose, onSent }) {
  const toast = useToast();
  const { data } = useApi(`/accounts/${account.id}/templates`);
  const [name, setName] = useState('');
  const [lang, setLang] = useState('en');
  const [params, setParams] = useState('');
  const approved = (data?.templates || []).filter((t) => t.status === 'APPROVED');
  const send = async () => {
    try {
      await api.post(`/conversations/${id}/messages`, {
        template_name: name, template_language: lang,
        template_params: params ? params.split('|').map((s) => s.trim()) : [],
      });
      toast('Template sent');
      onSent();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-head"><h2>Send template from {account.name}</h2><button className="btn ghost sm" onClick={onClose}>✕</button></div>
        <div className="modal-body stack">
          {data && !data.ok && <div className="alert warn">{data.error}</div>}
          <div className="field"><label>Template</label>
            <select className="select" value={name} onChange={(e) => { setName(e.target.value); const t = approved.find((x) => x.name === e.target.value); if (t) setLang(t.language); }}>
              <option value="">Select…</option>
              {approved.map((t) => <option key={`${t.name}-${t.language}`} value={t.name}>{t.name} ({t.language}, {t.category})</option>)}
            </select>
          </div>
          <div className="field"><label>Body parameters</label>
            <input className="input" placeholder="value 1 | value 2" value={params} onChange={(e) => setParams(e.target.value)} />
            <div className="hint">Separate {'{{1}}'}, {'{{2}}'}… values with |</div>
          </div>
        </div>
        <div className="modal-foot"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!name} onClick={send}>Send</button></div>
      </div>
    </div>
  );
}
