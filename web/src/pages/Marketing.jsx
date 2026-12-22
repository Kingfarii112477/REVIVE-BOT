import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../lib/api.js';
import { downloadText } from '../lib/csv.js';
import { useAccounts } from '../lib/accounts.jsx';
import { useApi } from '../lib/hooks.js';
import { dateTime, pkr } from '../lib/format.js';
import { thumb } from '../lib/media.js';
import { ConfirmDialog, Empty, ErrorBox, Field, PageHead, Segmented, Skeleton, Switch, useToast } from '../components/ui.jsx';

const PLATFORMS = [{ value: 'facebook', label: 'Facebook' }, { value: 'instagram', label: 'Instagram' }, { value: 'whatsapp', label: 'WhatsApp' }];
const LANGS = [{ value: 'roman_urdu', label: 'Roman Urdu' }, { value: 'english', label: 'English' }, { value: 'urdu', label: 'اردو' }];
const AUDIENCES = [{ value: 'retail', label: 'Retail' }, { value: 'wholesale', label: 'Wholesale' }, { value: 'general', label: 'General' }];
const STYLE_LABEL = {
  professional: 'Professional', premium: 'Premium', catchy: 'Catchy', emotional: 'Emotional', sales_focused: 'Sales focused',
  interactive: 'Interactive', wholesale_focused: 'Wholesale focused', retail_focused: 'Retail focused',
};

const fullText = (v) => [v.body, v.call_to_action && !v.body.includes(v.call_to_action) ? v.call_to_action : '', v.hashtags?.join(' ')].filter(Boolean).join('\n\n');
const scriptText = (s) => (s || []).map((x, i) => `Scene ${i + 1} (${x.seconds})\nVisual: ${x.visual}\nOn screen: ${x.on_screen_text}\nVoice: ${x.voiceover}`).join('\n\n');

async function copy(text, toast) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied');
  } catch {
    toast('Copy failed: select the text and copy it manually', 'err');
  }
}

export default function Marketing() {
  const [tab, setTab] = useState('create');
  return (
    <>
      <PageHead title="Marketing agent" sub="Posts, ads and scripts written from your real inventory. Prices and stock come from the database, never invented." />
      <div className="tabs">
        <button className={tab === 'create' ? 'active' : ''} onClick={() => setTab('create')}>✍️ Create</button>
        <button className={tab === 'saved' ? 'active' : ''} onClick={() => setTab('saved')}>📁 Saved content</button>
      </div>
      {tab === 'create' ? <Create /> : <Saved />}
    </>
  );
}

function Create() {
  const toast = useToast();
  const [params] = useSearchParams();
  const { data: options } = useApi('/marketing/options');
  const { accounts } = useAccounts();
  const numbers = accounts.filter((a) => a.display_phone);
  const [input, setInput] = useState({
    content_type: 'marketing_post', platform: 'facebook', language: 'roman_urdu', style: 'catchy', audience: 'retail',
    variations: 2, include_price: true, instructions: '',
  });
  const [picked, setPicked] = useState([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [out, setOut] = useState(null);
  const [number, setNumber] = useState('');
  const resultsRef = useRef(null);
  const set = (k, v) => setInput((x) => ({ ...x, [k]: v }));
  const type = options?.content_types.find((t) => t.value === input.content_type);
  const audience = type?.audience || input.audience;
  const purpose = audience === 'wholesale' ? 'wholesale' : audience === 'retail' ? 'retail' : '';
  const { data: list } = useApi(`/products${qs({ q, stock_status: 'available', purpose, limit: 30 })}`, { deps: [q, purpose] });

  useEffect(() => {
    const id = params.get('product');
    if (id) api.get(`/products/${id}`).then((p) => setPicked([p])).catch(() => {});
  }, [params]);
  useEffect(() => {
    if (type?.audience) set('audience', type.audience);
  }, [type?.audience]);

  const togglePick = (p) => setPicked((x) => (x.some((y) => y.id === p.id) ? x.filter((y) => y.id !== p.id) : x.length >= 10 ? x : [...x, p]));

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post('/marketing/generate', { ...input, audience, product_ids: picked.map((p) => Number(p.id)), instructions: input.instructions || undefined, account_id: input.account_id || null });
      setOut({ ...r, request: { ...input, audience, product_ids: picked.map((p) => Number(p.id)) } });
      // On phones the results are below the form: bring them into view.
      if (window.innerWidth <= 960) setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const saveNumber = async () => {
    try {
      await api.patch('/settings', { public_whatsapp_number: number.replace(/\D/g, '') });
      toast('WhatsApp number saved. Generate again to include the link.');
      setOut((o) => ({ ...o, whatsapp_number_missing: false }));
    } catch (e) {
      toast(e.message, 'err');
    }
  };

  return (
    <div className="layout-2">
      <div className="card stack">
        <Field label="What to write">
          <select className="select" value={input.content_type} onChange={(e) => set('content_type', e.target.value)}>
            {(options?.content_types || []).map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </Field>
        <Field label="Platform"><Segmented value={input.platform} onChange={(v) => set('platform', v)} options={PLATFORMS} /></Field>
        <Field label="Audience" hint={type?.audience ? 'Set by the content type' : undefined}>
          <Segmented value={audience} onChange={(v) => !type?.audience && set('audience', v)} options={AUDIENCES} />
        </Field>
        <Field label="Language"><Segmented value={input.language} onChange={(v) => set('language', v)} options={LANGS} /></Field>
        <div className="form-grid">
          <Field label="Style">
            <select className="select" value={input.style} onChange={(e) => set('style', e.target.value)}>
              {(options?.styles || []).map((s) => <option key={s} value={s}>{STYLE_LABEL[s] || s}</option>)}
            </select>
          </Field>
          <Field label="Variations">
            <Segmented value={input.variations} onChange={(v) => set('variations', v)} options={[1, 2, 3].map((n) => ({ value: n, label: String(n) }))} />
          </Field>
        </div>
        {numbers.length > 1 && (
          <Field label="WhatsApp number for the order link">
            <select className="select" value={input.account_id || ''} onChange={(e) => set('account_id', Number(e.target.value) || null)}>
              <option value="">Main number</option>
              {numbers.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.display_phone}</option>)}
            </select>
          </Field>
        )}
        <Switch checked={input.include_price} onChange={(v) => set('include_price', v)} label="Show prices from inventory" />

        <Field label={`Products ${type?.needs_products ? '(required)' : '(optional)'} · ${picked.length}/10`} hint="Only in-stock, published products are listed">
          {picked.length > 0 && (
            <div className="chips" style={{ marginBottom: 6 }}>
              {picked.map((p) => <span key={p.id} className="chip">{p.sku} <button onClick={() => togglePick(p)} aria-label={`Remove ${p.sku}`}>✕</button></span>)}
            </div>
          )}
          <input className="input" placeholder="Search inventory…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="pick-list" style={{ marginTop: 6 }}>
            {!list ? <div style={{ padding: 10 }}><Skeleton rows={3} /></div> : list.items.length === 0 ? <div className="faint small" style={{ padding: 10 }}>No available products match.</div> : list.items.map((p) => (
              <div key={p.id} className={`pick-item ${picked.some((x) => x.id === p.id) ? 'on' : ''}`} onClick={() => togglePick(p)}>
                {p.images[0] ? <img src={thumb(p.images[0].url, 80)} alt="" loading="lazy" /> : <div className="ph" />}
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="ellipsis"><strong>{p.name}</strong></div>
                  <div className="faint small">{p.sku} · {audience === 'wholesale' ? `WS ${pkr(p.wholesale_price)}` : pkr(p.price)} · qty {p.quantity}</div>
                </div>
                <input type="checkbox" className="check" readOnly checked={picked.some((x) => x.id === p.id)} aria-label={`Pick ${p.sku}`} />
              </div>
            ))}
          </div>
        </Field>
        <Field label="Extra instructions (optional)" hint="e.g. Eid collection, mention free box, keep it short">
          <textarea className="textarea" style={{ minHeight: 60 }} maxLength={1000} value={input.instructions} onChange={(e) => set('instructions', e.target.value)} />
        </Field>
        <button className="btn primary block" disabled={busy || (type?.needs_products && !picked.length)} onClick={generate}>
          {busy ? 'Writing…' : out ? '↻ Regenerate' : '✨ Generate'}
        </button>
      </div>

      <div className="stack" ref={resultsRef}>
        <ErrorBox error={error} />
        {busy && <div className="card"><div className="row muted"><span className="spinner" /> Writing from your inventory…</div><div style={{ marginTop: 12 }}><Skeleton rows={4} /></div></div>}
        {!busy && !out && <div className="card empty"><div className="big">📣</div>Pick a content type and products, then press Generate.</div>}
        {!busy && out && (
          <>
            {out.whatsapp_number_missing && (
              <div className="alert warn stack">
                <span>No WhatsApp number for the order link. Add the number customers should message:</span>
                <div className="row wrap"><input className="input" style={{ maxWidth: 220 }} placeholder="03xx xxxxxxx" value={number} onChange={(e) => setNumber(e.target.value)} />
                  <button className="btn sm" disabled={number.replace(/\D/g, '').length < 10} onClick={saveNumber}>Save number</button></div>
              </div>
            )}
            {out.whatsapp_link && <div className="small muted">Order link: <a className="mono" href={out.whatsapp_link} target="_blank" rel="noreferrer">{out.whatsapp_link}</a></div>}
            {out.variations.map((v, i) => <Variation key={`${i}-${v.title}`} v={v} request={out.request} />)}
            {out.products.some((p) => p.images.length || p.videos.length) && (
              <div className="card stack">
                <h3>Media to post with it</h3>
                <p className="faint small" style={{ margin: 0 }}>Tap to open full size, then save it to your phone.</p>
                <div className="img-grid">
                  {out.products.flatMap((p) => p.images.map((u) => (
                    <a key={u} className="img-tile" href={u} target="_blank" rel="noreferrer" title={p.sku}><img src={thumb(u)} alt={p.sku} loading="lazy" /></a>
                  )))}
                  {out.products.flatMap((p) => p.videos.map((u) => (
                    <a key={u} className="img-tile" href={u} target="_blank" rel="noreferrer" title={`${p.sku} video`} style={{ display: 'grid', placeItems: 'center' }}>🎥 {p.sku}</a>
                  )))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Variation({ v, request }) {
  const toast = useToast();
  const [body, setBody] = useState(v.body);
  const [tags, setTags] = useState(v.hashtags.join(' '));
  const [saved, setSaved] = useState(false);
  const current = { ...v, body, hashtags: tags.split(/\s+/).filter(Boolean) };
  const text = fullText(current) + (v.video_script.length ? `\n\n---\nVIDEO SCRIPT\n${scriptText(v.video_script)}` : '');
  const save = async () => {
    try {
      await api.post('/marketing/contents', {
        title: v.title, platform: request.platform, content_type: request.content_type, language: request.language, style: request.style,
        audience: request.audience, product_ids: request.product_ids, body: v.video_script.length ? `${body}\n\n---\nVIDEO SCRIPT\n${scriptText(v.video_script)}` : body,
        hashtags: current.hashtags, call_to_action: v.call_to_action,
      });
      setSaved(true);
      toast('Saved to Saved content');
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  return (
    <div className="card stack lift">
      <div className="spread wrap"><h3>{v.title}</h3><span className="faint small">{request.platform} · {request.language.replace('_', ' ')}</span></div>
      {v.warnings.length > 0 && <div className="alert warn"><strong>Check before posting:</strong><ul className="tight">{v.warnings.map((w) => <li key={w}>{w}</li>)}</ul></div>}
      <textarea className="textarea" style={{ minHeight: 160 }} value={body} onChange={(e) => setBody(e.target.value)} aria-label="Post text" />
      <Field label="Hashtags"><input className="input" value={tags} onChange={(e) => setTags(e.target.value)} /></Field>
      {v.call_to_action && <div className="small"><span className="faint">Call to action:</span> {v.call_to_action}</div>}
      {v.video_script.length > 0 && (
        <div className="table-wrap"><table>
          <thead><tr><th>Time</th><th>Visual</th><th>On screen</th><th>Voice-over</th></tr></thead>
          <tbody>{v.video_script.map((s, i) => <tr key={i}><td className="nowrap">{s.seconds}</td><td className="small">{s.visual}</td><td className="small">{s.on_screen_text}</td><td className="small">{s.voiceover}</td></tr>)}</tbody>
        </table></div>
      )}
      <div className="row wrap">
        <button className="btn sm" onClick={() => copy(text, toast)}>📋 Copy</button>
        <button className="btn sm" onClick={() => downloadText(`${v.title.replace(/[^\w-]+/g, '-').toLowerCase() || 'post'}.txt`, text, 'text/plain;charset=utf-8')}>⬇ Download</button>
        <button className="btn sm primary" disabled={saved} onClick={save}>{saved ? '✓ Saved' : '💾 Save'}</button>
      </div>
    </div>
  );
}

function Saved() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [platform, setPlatform] = useState('');
  const { data, error, reload } = useApi(`/marketing/contents${qs({ q, platform })}`, { deps: [q, platform] });
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const remove = async () => {
    try {
      await api.del(`/marketing/contents/${deleting.id}`);
      toast('Deleted');
      setDeleting(null);
      reload();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  const saveEdit = async () => {
    try {
      await api.patch(`/marketing/contents/${editing.id}`, { body: editing.body, title: editing.title, hashtags: editing.tags.split(/\s+/).filter(Boolean) });
      toast('Saved');
      setEditing(null);
      reload();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  const items = useMemo(() => data?.items || [], [data]);
  return (
    <div className="stack">
      <div className="toolbar">
        <input className="input" placeholder="Search saved content…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="select" value={platform} onChange={(e) => setPlatform(e.target.value)}>
          <option value="">All platforms</option>{PLATFORMS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
      </div>
      <ErrorBox error={error} />
      {!data ? <Skeleton rows={3} /> : items.length === 0 ? <div className="card"><Empty icon="📁">Nothing saved yet. Generate content and press Save.</Empty></div> : items.map((m) => {
        const unavailable = m.products.filter((p) => !p.active || p.quantity <= 0);
        const isEditing = editing?.id === m.id;
        const text = fullText({ body: isEditing ? editing.body : m.body, call_to_action: m.call_to_action, hashtags: m.hashtags });
        return (
          <div key={m.id} className="card stack">
            <div className="spread wrap">
              <div><h3>{m.title}</h3><div className="faint small">{m.platform} · {m.content_type.replace(/_/g, ' ')} · {m.language.replace('_', ' ')} · {dateTime(m.created_at)}</div></div>
              <div className="chips">{m.products.map((p) => <span key={p.id} className="chip">{p.sku}</span>)}</div>
            </div>
            {unavailable.length > 0 && <div className="alert warn">{unavailable.map((p) => p.sku).join(', ')} is now archived or sold out. Don't post this until you update it.</div>}
            {isEditing ? (
              <>
                <input className="input" value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
                <textarea className="textarea" style={{ minHeight: 160 }} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
                <input className="input" value={editing.tags} onChange={(e) => setEditing({ ...editing, tags: e.target.value })} />
              </>
            ) : <div className="copy-block">{m.body}{m.hashtags.length ? `\n\n${m.hashtags.join(' ')}` : ''}</div>}
            <div className="row wrap">
              {isEditing ? (
                <><button className="btn sm primary" onClick={saveEdit}>Save changes</button><button className="btn sm" onClick={() => setEditing(null)}>Cancel</button></>
              ) : (
                <>
                  <button className="btn sm" onClick={() => copy(text, toast)}>📋 Copy</button>
                  <button className="btn sm" onClick={() => downloadText(`${m.title.replace(/[^\w-]+/g, '-').toLowerCase()}.txt`, text, 'text/plain;charset=utf-8')}>⬇ Download</button>
                  <button className="btn sm" onClick={() => setEditing({ id: m.id, title: m.title, body: m.body, tags: m.hashtags.join(' ') })}>✎ Edit</button>
                  <button className="btn sm danger" onClick={() => setDeleting(m)}>Delete</button>
                </>
              )}
            </div>
          </div>
        );
      })}
      {deleting && (
        <ConfirmDialog title="Delete saved content?" danger confirmLabel="Delete" onCancel={() => setDeleting(null)} onConfirm={remove}>
          <p>“{deleting.title}” will be removed.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
