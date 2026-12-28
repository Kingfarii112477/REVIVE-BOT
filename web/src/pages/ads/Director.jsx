import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Empty, ErrorBox, Field, Modal, Segmented, Skeleton, useToast } from '../../components/ui.jsx';
import { Bars } from '../../components/ads/charts.jsx';
import { AdsLink, Change, fmt, label, niceDay, niceRange, Unknown, useKeep, Val } from '../../components/ads/kit.jsx';
import { api } from '../../lib/api.js';
import { dateTime, timeAgo } from '../../lib/format.js';
import { useApi } from '../../lib/hooks.js';
import { applyTheme } from '../../lib/theme.js';
import { Block, Loaded, useAds } from './shared.jsx';
import { Finding } from './Tracker.jsx';

const LANGS = [{ value: 'roman_urdu', label: 'Roman Urdu' }, { value: 'urdu', label: 'اردو' }, { value: 'english', label: 'English' }];
const savedLanguage = () => { try { return localStorage.getItem('revive-ads-language') || 'roman_urdu'; } catch { return 'roman_urdu'; } };
function useLanguage() {
  const [language, set] = useState(savedLanguage);
  return [language, (v) => { set(v); try { localStorage.setItem('revive-ads-language', v); } catch { /* private mode */ } }];
}
const scope = (filters) => ({ from: filters.from, to: filters.to, account: filters.account === 'all' ? undefined : filters.account });

/* ---------------------------------------------------------------- questions */

const QUESTIONS = {
  roman_urdu: ['Kal ads par kitna kharch hua?', 'Sab se acha ad kaunsa hai aur kyun?', 'Kis number par zyada orders aaye?', 'Ab mujhe pehle kya karna chahiye?'],
  urdu: ['کل اشتہارات پر کتنا خرچ ہوا؟', 'سب سے اچھا اشتہار کون سا ہے؟', 'مجھے پہلے کیا کرنا چاہیے؟'],
  english: ['How much did ads cost yesterday?', 'Which ad works best, and why?', 'Which number got the most orders?', 'What should I do first?'],
};
function Chat({ filters, language }) {
  const [talk, setTalk] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef(null);
  useEffect(() => { if (talk.length) end.current?.scrollIntoView({ block: 'nearest' }); }, [talk]);
  const send = async (question) => {
    const q = question.trim();
    if (!q || busy) return;
    const history = talk.filter((m) => !m.error).slice(-6).map((m) => ({ role: m.role, text: m.text.slice(0, 2000) }));
    setTalk((t) => [...t, { role: 'user', text: q }]);
    setText('');
    setBusy(true);
    try {
      const r = await api.post('/ads/ask', { question: q, language, history, ...scope(filters) });
      setTalk((t) => [...t, { role: 'ai', text: r.answer, ...r }]);
    } catch (e) { setTalk((t) => [...t, { role: 'ai', text: e.message, error: true }]); }
    setBusy(false);
  };
  return (
    <div className="ads-chat">
      <div className="ads-chat-log" aria-live="polite">
        {!talk.length && <div className="muted small">Ask about spend, chats, orders or profit, in any of the three languages. Answers use only your real numbers. A sentence with a number that is not in your data is taken out before you see it.</div>}
        {talk.map((m, i) => (
          <div key={i} className={`ads-msg ${m.role} ${m.error ? 'err' : ''}`} dir="auto">
            <div className="pre">{m.text}</div>
            {m.role === 'ai' && !m.error && <div className="faint small" dir="ltr">{niceRange(...m.period.split(' to '))}{m.estimate && <> · <Badge tone="warn" plain>Estimate</Badge></>}{m.calculations.map((c) => <div key={c.expression} className="mono">{c.label}: {c.expression} = {fmt.dec(c.result ?? c.value)}</div>)}</div>}
          </div>
        ))}
        {busy && <div className="ads-msg ai faint">Reading the numbers…</div>}
        <span ref={end} />
      </div>
      {!talk.length && <div className="chips">{QUESTIONS[language].map((q) => <button key={q} type="button" className="chip" onClick={() => send(q)}>{q}</button>)}</div>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <input className="input" maxLength="500" placeholder="Ask about your ads…" aria-label="Your question" dir="auto" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn primary" disabled={busy || text.trim().length < 2}>Ask</button>
      </form>
    </div>
  );
}

/* ---------------------------------------------------------------- suggestions */

const STATUS = { open: ['blue', 'New'], trying: ['violet', 'Trying it'], worked: ['good', 'Worked'], did_not_work: ['bad', 'Did not work'], dismissed: ['gray', 'Not now'] };
function Suggestion({ r, reload }) {
  const toast = useToast();
  const [ask, setAsk] = useState(null);
  const [outcome, setOutcome] = useState('');
  const set = async (status, text) => {
    try { await api.patch(`/ads/recommendations/${r.id}`, { status, outcome: text || null }); toast(['worked', 'did_not_work'].includes(status) ? 'Saved in the learning memory' : 'Saved'); setAsk(null); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  const done = ['worked', 'did_not_work', 'dismissed'].includes(r.status);
  return (
    <article className={`ads-suggestion ${done ? 'done' : ''}`}>
      <div className="spread"><strong dir="auto">{r.issue}</strong><Badge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Badge></div>
      <div className="faint small">{r.ad_name ? <>Ad: <AdsLink to={`/ads/ads/${r.ad_id}`}><u>{r.ad_name}</u></AdsLink></> : r.campaign_name && <>Campaign: <AdsLink to={`/ads/campaigns/${r.campaign_id}`}><u>{r.campaign_name}</u></AdsLink></>} · {timeAgo(r.updated_at)} · {r.confidence} confidence</div>
      <dl className="kv">
        <dt>Proof</dt><dd>{r.evidence}</dd>
        <dt>Maybe why</dt><dd dir="auto">{r.possible_cause}</dd>
        <dt>Try this</dt><dd dir="auto"><strong>{r.improvement}</strong></dd>
        {r.expected_impact && <><dt>May bring</dt><dd dir="auto">{r.expected_impact} <Badge tone="warn" plain>Estimate</Badge></dd></>}
        <dt>It worked if</dt><dd dir="auto">{r.success_measurement}</dd>
        {r.outcome && <><dt>What happened</dt><dd dir="auto">{r.outcome}</dd></>}
      </dl>
      {!done && <div className="row wrap">
        {r.status === 'open' && <button className="btn sm" onClick={() => set('trying')}>I am trying it</button>}
        <button className="btn sm" onClick={() => setAsk('worked')}>It worked</button><button className="btn sm" onClick={() => setAsk('did_not_work')}>Did not work</button>
        <button className="btn ghost sm" onClick={() => set('dismissed')}>Not now</button>
      </div>}
      {ask && <Modal title={ask === 'worked' ? 'It worked' : 'It did not work'} onClose={() => setAsk(null)} footer={<><button className="btn" onClick={() => setAsk(null)}>Cancel</button><button className="btn primary" onClick={() => set(ask, outcome)}>Save</button></>}>
        <Field label="What did you see?" hint="Goes into the learning memory, so the next report knows it."><textarea className="textarea" autoFocus maxLength="500" value={outcome} onChange={(e) => setOutcome(e.target.value)} /></Field></Modal>}
    </article>
  );
}

export function Director({ filters }) {
  const state = useAds('/director', filters, 0);
  const [language, setLanguage] = useLanguage();
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();
  const keep = useKeep();
  const analyse = async () => {
    setBusy(true);
    try { const r = await api.post('/ads/reports', { language, ...scope(filters) }); navigate(keep(`/ads/reports/${r.id}`)); } catch (e) { toast(e.message, 'err'); setBusy(false); }
  };
  return (
    <>
      <div className="card ads-director">
        <div><strong>It advises, you decide.</strong><div className="muted small">Nothing at Meta is ever paused, started or given more money from here.</div></div>
        <div className="row wrap"><Segmented size="sm" value={language} onChange={setLanguage} options={LANGS} /><button className="btn primary" onClick={analyse} disabled={busy}>{busy ? 'Writing the report…' : 'Analyse this period'}</button></div>
      </div>
      <Loaded state={state}>{(d) => {
        const list = d.recommendations.filter((r) => all || ['open', 'trying'].includes(r.status));
        return (
          <div className="ads-grid director">
            <Block title="Ask about your ads"><Chat filters={filters} language={language} /></Block>
            <Block title="What stands out now" tip="Found with fixed rules on your own numbers, not by the AI. Nothing is concluded from too little data.">
              {d.findings.length ? <div className="stack">{d.findings.slice(0, 8).map((f) => <div key={f.code + f.id}><div className="faint small">{f.name}</div><Finding f={f} /></div>)}</div> : <div className="empty small">Nothing unusual in this period, or not enough data yet.</div>}
            </Block>
            <Block wide title="Suggestions" action={<button className="btn ghost sm" onClick={() => setAll(!all)}>{all ? 'Only open ones' : 'Show finished too'}</button>}>
              {list.length ? <div className="ads-suggestions">{list.map((r) => <Suggestion key={r.id} r={r} reload={state.reload} />)}</div> : <div className="empty small">No open suggestions. Press "Analyse this period" to get some.</div>}
            </Block>
          </div>
        );
      }}</Loaded>
    </>
  );
}

/* ---------------------------------------------------------------- learning memory */

const KINDS = [['worked', '✅', 'What worked'], ['failed', '❌', 'What failed'], ['learned', '💡', 'What we learned'], ['test_next', '🧪', 'Test next'], ['avoid', '🚫', 'Avoid']];
export function Memory() {
  const state = useApi('/ads/learnings');
  const toast = useToast();
  const [form, setForm] = useState(null);
  const act = async (work, text) => { try { await work(); toast(text); setForm(null); state.reload(); } catch (e) { toast(e.message, 'err'); } };
  return <Loaded state={state}>{(rows) => (
    <>
      <div className="spread ads-memory-head"><p className="muted">Reports read this memory, so the same mistake is not suggested twice.</p><button className="btn primary sm" onClick={() => setForm({ kind: 'learned', body: '', evidence: '' })}>+ Add</button></div>
      <div className="ads-memory">{KINDS.map(([k, icon, title]) => {
        const list = rows.filter((r) => r.kind === k);
        return (
          <section key={k} className="card"><h2>{icon} {title} <span className="faint small">{list.length}</span></h2>
            {list.map((l) => (
              <div key={l.id} className="ads-learning"><div dir="auto">{l.body}</div>{l.evidence && <div className="muted small" dir="auto">{l.evidence}</div>}
                <div className="spread faint small"><span>{niceDay(l.created_at.slice(0, 10), true)} · {l.source === 'ai' ? 'from a report' : l.created_by || 'your team'}{l.period_from ? ` · ${niceRange(l.period_from, l.period_to)}` : ''}</span><button className="btn ghost sm" aria-label="Delete this learning" onClick={() => window.confirm('Delete this learning?') && act(() => api.del(`/ads/learnings/${l.id}`), 'Deleted')}>✕</button></div></div>
            ))}
            {!list.length && <div className="faint small">Nothing yet.</div>}
          </section>
        );
      })}</div>
      {form && <Modal title="Add a learning" onClose={() => setForm(null)} footer={<><button className="btn" onClick={() => setForm(null)}>Cancel</button><button className="btn primary" disabled={form.body.trim().length < 3} onClick={() => act(() => api.post('/ads/learnings', { ...form, evidence: form.evidence || null }), 'Saved')}>Save</button></>}>
        <div className="stack"><Field label="Kind"><select className="select" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{KINDS.map(([k, , t]) => <option key={k} value={k}>{t}</option>)}</select></Field>
          <Field label="What is it?"><textarea className="textarea" maxLength="1000" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></Field>
          <Field label="Proof" hint="Numbers or what you saw"><input className="input" maxLength="1000" value={form.evidence} onChange={(e) => setForm({ ...form, evidence: e.target.value })} /></Field></div></Modal>}
    </>
  )}</Loaded>;
}

/* ---------------------------------------------------------------- reports */

const KIND = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', on_demand: 'On request' };
export function Reports({ filters }) {
  const state = useApi('/ads/reports');
  const [kind, setKind] = useState('');
  const file = (type, format) => `/api/ads/export?type=${type}&format=${format}&${filters.query}`;
  return (
    <>
      <Block wide title="Download the numbers" sub={niceRange(filters.from, filters.to)}>
        <div className="row wrap"><a className="btn primary sm" href={file('all', 'xlsx')} download>Excel, everything</a>{[['campaigns', 'Campaigns'], ['ad-sets', 'Ad sets'], ['ads', 'Ads'], ['days', 'Days']].map(([t, name]) => <a key={t} className="btn sm" href={file(t, 'csv')} download>{name} CSV</a>)}</div>
        <p className="faint small">For a PDF, open a report below and press "Save as PDF".</p>
      </Block>
      <Loaded state={state}>{(rows) => {
        const list = rows.filter((r) => !kind || r.kind === kind);
        return (
          <Block wide title="Reports" action={<Segmented size="sm" value={kind} onChange={setKind} options={[{ value: '', label: 'All' }, ...Object.entries(KIND).map(([value, l]) => ({ value, label: l }))]} />}>
            {list.length ? <ul className="ads-alerts">{list.map((r) => (
              <li key={r.id}><Badge tone={r.kind === 'monthly' ? 'violet' : r.kind === 'weekly' ? 'blue' : 'gray'} plain>{KIND[r.kind]}</Badge>
                <div className="grow"><AdsLink to={`/ads/reports/${r.id}`}><strong>{niceRange(r.from, r.to)}</strong></AdsLink><div className="muted small" dir="auto">{r.headline || (r.error ? 'Numbers only: the AI could not write this one.' : '')}</div></div><span className="faint small nowrap">{timeAgo(r.created_at)}</span></li>
            ))}</ul> : <Empty icon="🗒️">No report yet. They are written every morning, every Monday and on the 1st, once ads have run. You can also ask for one in the <AdsLink to="/ads/director"><u>AI director</u></AdsLink>.</Empty>}
          </Block>
        );
      }}</Loaded>
    </>
  );
}

const FIGURES = [
  ['spend', 'Ad spend', fmt.rs, null], ['meta_conversations', 'Chats started (Meta)', fmt.num, 'up'], ['app_people_who_wrote', 'People who wrote (app)', fmt.num, 'up'], ['app_qualified_leads', 'Qualified leads', fmt.num, 'up'],
  ['confirmed_orders', 'Confirmed orders', fmt.num, 'up'], ['delivered_orders', 'Delivered orders', fmt.num, 'up'], ['delivered_revenue', 'Delivered revenue from ads', fmt.rs, 'up'], ['roas', 'ROAS', fmt.x, 'up'],
  ['cost_per_conversation', 'Cost per chat', fmt.rs, 'down'], ['cost_per_qualified_lead', 'Cost per lead', fmt.rs, 'down'], ['cost_per_confirmed_order', 'Cost per confirmed order', fmt.rs, 'down'], ['profit_after_ads', 'Profit after ads', fmt.rs, 'up'],
];
const BUSINESS = [['delivered_revenue', 'Delivered revenue, all orders'], ['gross_profit', 'Gross profit'], ['profit_after_ads', 'After ads'], ['other_expenses', 'Other expenses'], ['true_net_profit', 'True net profit'], ['wholesale_payments_received', 'Wholesale payments received']];

export function ReportPage({ id }) {
  const { data: r, error } = useApi(`/ads/reports/${id}`);
  // Paper is white: a report is always printed in day mode, also from the browser's own menu.
  useEffect(() => {
    const light = () => { document.documentElement.dataset.theme = 'light'; };
    window.addEventListener('beforeprint', light);
    window.addEventListener('afterprint', applyTheme);
    return () => { window.removeEventListener('beforeprint', light); window.removeEventListener('afterprint', applyTheme); applyTheme(); };
  }, []);
  if (!r) return error ? <ErrorBox error={error} /> : <Skeleton />;
  const [now, before] = [r.metrics.period, r.metrics.period_before];
  const c = r.content;
  const ads = r.metrics.ads.filter((a) => a.rank);
  const List = ({ title, items }) => (items?.length ? <div><h2>{title}</h2><ul className="tight">{items.map((x) => <li key={x} dir="auto">{x}</li>)}</ul></div> : null);
  return (
    <article className="ads-report">
      <div className="spread noprint"><AdsLink className="small muted" to="/ads/reports">← Reports</AdsLink><button className="btn primary sm" onClick={() => window.print()}>Save as PDF</button></div>
      <header><div className="brand-name">REVIVE <span>PK</span></div><h1>{r.kind === 'on_demand' ? 'Ads report' : `${KIND[r.kind]} ads report`}</h1><p className="muted">{niceRange(r.from, r.to)} · written {dateTime(r.created_at)}</p></header>
      {c ? <section className="card"><h2 dir="auto">{c.headline}</h2><p dir="auto" className="pre">{c.summary}</p><div className="ads-two"><List title="Good" items={c.good} /><List title="Keep an eye on" items={c.watch} /></div>
        {c.removed_sentences > 0 && <p className="faint small">{c.removed_sentences} sentence{c.removed_sentences === 1 ? ' was' : 's were'} removed because the numbers in {c.removed_sentences === 1 ? 'it' : 'them'} are not in your data.</p>}</section>
        : <div className="alert warn">The AI could not write this report{r.error ? `: ${r.error}` : ''}. The numbers below are real and complete.</div>}
      <section className="card"><h2>Ads</h2>{now.ads ? <table><thead><tr><th>Number</th><th className="right">This period</th><th className="right">Change</th></tr></thead><tbody>{FIGURES.map(([k, t, f, good]) => <tr key={k}><td>{t}</td><td className="right"><strong><Val v={now.ads[k]} f={f} /></strong></td><td className="right small"><Change now={now.ads[k]} before={before.ads?.[k]} good={good} /></td></tr>)}</tbody></table> : <p>No numbers from Meta for this period.</p>}
        {now.ads?.delivered_orders_without_purchase_price > 0 && <p className="ads-unknown small">Profit is incomplete: delivered orders without a purchase price: {now.ads.delivered_orders_without_purchase_price}.</p>}
        {now.coverage.tracking !== 'full' && <p className="faint small">Orders are linked to ads only since {now.coverage.tracking_since}.</p>}</section>
      <section className="card"><h2>Whole business</h2><table><tbody>{BUSINESS.map(([k, t]) => <tr key={k}><td>{t}</td><td className="right"><strong><Val v={now.whole_business[k]} f={fmt.rs} /></strong></td><td className="right small"><Change now={now.whole_business[k]} before={before.whole_business[k]} good={k === 'other_expenses' ? 'down' : 'up'} /></td></tr>)}</tbody></table></section>
      {r.metrics.campaigns.length > 0 && <section className="card"><h2>Campaigns</h2><table><thead><tr><th>Campaign</th><th className="right">Spend</th><th className="right">Chats</th><th className="right">Cost / chat</th><th className="right">Orders</th><th className="right">Profit</th></tr></thead><tbody>{r.metrics.campaigns.slice(0, 12).map((x) => <tr key={x.campaign}><td>{x.campaign}</td><td className="right"><Val v={x.spend} f={fmt.rs} /></td><td className="right">{x.meta_conversations}</td><td className="right"><Val v={x.cost_per_conversation} f={fmt.rs} why="No chats" /></td><td className="right">{x.confirmed_orders}</td><td className="right"><Val v={x.profit_after_ads} f={fmt.rs} /></td></tr>)}</tbody></table></section>}
      {ads.length > 0 && <section className="card"><h2>Ads by cost per chat</h2><p className="faint small">Best first. Only ads with at least one chat.</p><Bars rows={ads.filter((a) => a.cost_per_conversation).sort((a, b) => a.cost_per_conversation - b.cost_per_conversation).slice(0, 10).map((a, i) => ({ id: i, name: a.ad, value: a.cost_per_conversation }))} f={fmt.rs} /></section>}
      {r.metrics.findings.length > 0 && <section className="card"><h2>What to do next</h2><div className="stack">{r.metrics.findings.map((f, i) => {
        const ai = c?.recommendations.find((x) => x.finding === i + 1);
        return <div key={f.code + f.id} className="ads-finding"><strong dir="auto">{ai?.issue || f.issue}</strong><div className="faint small">{f.name} · {label(f.code)} · {f.confidence} confidence</div><p><b>Proof:</b> {f.evidence}</p><p dir="auto"><b>Try:</b> {ai?.improvement || f.improvement}</p><p className="small muted" dir="auto">Maybe why (a guess): {ai?.possible_cause || f.possible_cause}</p></div>;
      })}</div></section>}
      {c?.learnings.length > 0 && <section className="card"><h2>What this period taught</h2><ul className="tight">{c.learnings.map((l) => <li key={l.body} dir="auto">{l.body} <span className="muted">({l.evidence})</span></li>)}</ul></section>}
      <footer className="faint small">Spend and chats as reported by Meta. Leads, orders and revenue counted in the REVIVE PK app; revenue counts on the day of delivery. <Unknown>Unknown</Unknown> means there is no real number, not zero.</footer>
    </article>
  );
}
