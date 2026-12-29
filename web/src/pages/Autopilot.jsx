import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Heart, MessageCircle, Send, TriangleAlert } from 'lucide-react';
import { ColumnChart } from '../components/Charts.jsx';
import { Badge, ConfirmDialog, Empty, ErrorBox, Field, PageHead, Segmented, Skeleton, Stat, Switch, useToast } from '../components/ui.jsx';
import { api, qs } from '../lib/api.js';
import { can, timeAgo } from '../lib/format.js';
import { useApi } from '../lib/hooks.js';

const TABS = [['', 'Overview'], ['calendar', 'Calendar'], ['studio', 'AI studio'], ['inbox', 'Comments'], ['settings', 'Settings']];
const KIND = { product: 'Product post', engagement: 'A or B question', campaign: 'Collection', reel: 'Reel' };
const PLATFORM = { facebook: 'Facebook', instagram: 'Instagram' };
const STATE = {
  planned: ['blue', 'planned'], publishing: ['warn', 'being published'], published: ['good', 'published'],
  partly: ['warn', 'only partly published'], failed: ['bad', 'not published'], cancelled: ['gray', 'cancelled'],
};
const shown = (n) => (n === null || n === undefined ? 'unknown' : Number(n).toLocaleString('en-PK'));
const inPk = (options) => (d) => new Date(d).toLocaleString('en-PK', { timeZone: 'Asia/Karachi', ...options });
const clock = inPk({ hour: 'numeric', minute: '2-digit' });
const whenPk = inPk({ day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const dayOf = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
const dayName = inPk({ weekday: 'long', day: 'numeric', month: 'long' });
const noonOf = (day) => new Date(`${day}T12:00:00+05:00`);
const shift = (day, n) => dayOf(noonOf(day).getTime() + n * 86400000);

/** Runs an action, says what happened and never leaves a button stuck. */
function useAction(after) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const run = async (key, fn, done) => {
    setBusy(key);
    try {
      const r = await fn();
      if (done) toast(done);
      after?.(r);
      return r;
    } catch (e) {
      toast(e.message, 'err');
      return null;
    } finally {
      setBusy('');
    }
  };
  return [busy, run];
}

function useConnect() {
  const [busy, run] = useAction();
  return [busy === 'connect', () => run('connect', async () => window.location.assign((await api.post('/social/connect', { posting: true })).url))];
}

function PostCard({ post, reload }) {
  const [busy, run] = useAction(reload);
  const [text, setText] = useState(null);
  const [asking, setAsking] = useState('');
  const [tone, label] = STATE[post.status];
  const planned = post.status === 'planned';
  const picture = post.products[0]?.image;
  return (
    <article className="card ap-post">
      {post.video_url ? <video className="ap-photo" src={`${post.video_url}#t=0.5`} muted playsInline preload="metadata" /> : picture ? <img className="ap-photo" src={picture} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="ap-photo" />}
      <div className="ap-body">
        <div className="row wrap">
          <strong>{clock(post.publish_at)}</strong><span>{KIND[post.kind]}</span><Badge tone={tone}>{label}</Badge>
          {post.source === 'manual' && <Badge tone="gray" plain>by hand</Badge>}
        </div>
        {text === null ? <p className="ap-hook" dir="auto">{post.hook}</p> : (
          <textarea className="textarea" aria-label="Text above the facts" dir="auto" rows={4} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        )}
        {post.products.length > 0 && <div className="small muted">{post.products.map((p) => `${p.sku}${p.quantity > 0 || !planned ? '' : ' (sold)'}`).join(', ')}</div>}
        {post.note && <div className="small muted">{post.note}</div>}
        {post.targets.filter((t) => post.status !== 'cancelled' && t.status !== 'waiting' || t.error).map((t) => (
          <div key={t.platform} className="ap-target small">
            <strong>{PLATFORM[t.platform]}</strong>
            {t.status === 'published' ? <>
              {t.permalink ? <a href={t.permalink} target="_blank" rel="noreferrer">Open the post</a> : <span className="muted">published</span>}
              {t.likes !== null && <span className="row" title="Likes and reactions"><Heart aria-label="Likes" />{shown(t.likes)}</span>}
              {t.comments !== null && <span className="row" title="Comments"><MessageCircle aria-label="Comments" />{shown(t.comments)}</span>}
              {t.reach !== null && <span className="muted">{shown(t.reach)} reached</span>}
            </> : <span className={t.status === 'failed' ? 'ap-bad' : 'muted'}>{t.error || 'being published'}{t.status === 'waiting' ? ' (it is tried again)' : ''}</span>}
          </div>
        ))}
        {planned && (text === null ? (
          <div className="row wrap">
            <button className="btn sm" onClick={() => setText(post.hook)}>Edit text</button>
            <button className="btn sm" disabled={!!busy} onClick={() => setAsking('now')}>Publish now</button>
            <button className="btn sm ghost" disabled={!!busy} onClick={() => setAsking('cancel')}>Cancel post</button>
          </div>
        ) : (
          <div className="row wrap">
            <button className="btn sm primary" disabled={!!busy || !text.trim()} onClick={async () => { if (await run('save', () => api.patch(`/autopilot/posts/${post.id}`, { hook: text }), 'Text saved')) setText(null); }}>Save text</button>
            <button className="btn sm" onClick={() => setText(null)}>Close</button>
          </div>
        ))}
        {['failed', 'partly'].includes(post.status) && <div className="row"><button className="btn sm" disabled={!!busy} onClick={() => run('retry', () => api.post(`/autopilot/posts/${post.id}/retry`), 'It is tried again now')}>Try again</button></div>}
      </div>
      {asking && (
        <ConfirmDialog title={asking === 'now' ? 'Publish now?' : 'Cancel this post?'} confirmLabel={asking === 'now' ? 'Publish now' : 'Cancel post'} danger={asking === 'cancel'} busy={!!busy}
          onCancel={() => setAsking('')}
          onConfirm={async () => { await run(asking, () => api.post(`/autopilot/posts/${post.id}/${asking}`), asking === 'now' ? 'It is being published' : 'Post cancelled'); setAsking(''); }}>
          <p>{asking === 'now' ? `Everyone can see it on ${post.targets.map((t) => PLATFORM[t.platform]).join(' and ')} in a few minutes.` : 'It will not be published. The other posts stay as planned.'}</p>
        </ConfirmDialog>
      )}
    </article>
  );
}

/* ---------------------------------------------------------------- overview */

function Overview({ data, reload, go, admin }) {
  const [connecting, connect] = useConnect();
  const [busy, run] = useAction(reload);
  const { settings: s, counts, report, next } = data;
  const people = Object.entries(PLATFORM).map(([key, label]) => ({ label, rows: data.followers.filter((f) => f.platform === key) })).filter((p) => p.rows.length > 1);
  const b = report?.body;
  return (
    <>
      <div className="card ap-switch">
        <div className="grow">
          <h3>{s.enabled ? 'The autopilot is on' : 'The autopilot is off'}</h3>
          <p className="muted">{s.enabled ? `It posts ${s.slots.length} times a day without asking you. Next: ${next[0] ? `${KIND[next[0].kind]}, ${whenPk(next[0].publish_at)}` : 'the plan is made every morning at 9'}.` : 'Nothing is posted. When you switch it on, posts go out without asking you first.'}</p>
        </div>
        {data.problem && !s.enabled ? <button className="btn primary" disabled={connecting || !data.configured || !can(admin, 'inventory')} onClick={connect}>{connecting ? 'Opening Facebook…' : 'Connect for posting'}</button>
          : <Switch checked={s.enabled} label={busy ? 'Saving…' : 'Post automatically'} onChange={(enabled) => run('on', () => api.patch('/autopilot/settings', { enabled }), enabled ? 'The autopilot is on' : 'The autopilot is off')} />}
      </div>
      {data.problem && <div className="alert warn">{data.problem} {data.accounts.some((a) => a.can_post) && <button className="btn sm" onClick={() => go('settings')}>Open settings</button>}</div>}
      <div className="grid stats">
        <Stat label="Published" value={counts.published} sub="last 7 days" />
        <Stat label="With a problem" value={counts.failed} sub="last 7 days" />
        <Stat label="Comments for you" value={counts.comments_waiting} sub="waiting for an answer" />
        <Stat label="Answered by the autopilot" value={counts.answered} sub="last 7 days" />
      </div>
      <div className="grid two">
        <div className="card">
          <div className="card-head"><h3>Daily report</h3>{report && <span className="small muted">{dayName(noonOf(report.day))}</span>}</div>
          {!b ? <p className="muted">The first report comes on the first evening the autopilot is on.</p> : (
            <dl className="ap-report">
              <dt>Posts</dt><dd>{b.published} published{b.failed ? `, ${b.failed} with a problem` : ''}</dd>
              <dt>Comments</dt><dd>{b.comments.received} new, {b.comments.answered} answered, {b.comments.waiting} waiting</dd>
              {Object.entries(b.followers).map(([p, f]) => <div key={p} className="ap-pair"><dt>{PLATFORM[p]} followers</dt><dd>{shown(f.now)}{f.change !== null && f.change !== undefined && ` (${f.change >= 0 ? '+' : ''}${f.change} in 7 days)`}</dd></div>)}
              <dt>Last 7 days</dt><dd>{shown(b.week.likes)} likes, {shown(b.week.comments)} comments, {shown(b.week.reach)} reached on Instagram</dd>
              {b.best && <><dt>Best post</dt><dd dir="auto">{b.best.permalink ? <a href={b.best.permalink} target="_blank" rel="noreferrer">{b.best.hook}</a> : b.best.hook}</dd></>}
              <dt>What works</dt><dd>{b.advice}</dd>
            </dl>
          )}
          <p className="small muted">Facebook gives no reach here, so it is shown as unknown.</p>
        </div>
        {people.map((p) => (
          <div key={p.label} className="card">
            <h3>{p.label} followers</h3>
            <ColumnChart data={p.rows.map((r) => ({ ...r, label: inPk({ day: 'numeric', month: 'short' })(noonOf(r.day)) }))} valueKey="followers" labelKey="label" format={shown} ariaLabel={`${p.label} followers per day`} tone={p.label === 'Facebook' ? 'blue' : 'violet'} height={170} />
          </div>
        ))}
      </div>
      <h3>Next posts</h3>
      {next.length ? <div className="ap-list">{next.map((p) => <PostCard key={p.id} post={p} reload={reload} />)}</div> : <Empty icon="🗓️">Nothing is planned. You can make a post yourself in the AI studio.<div className="ap-gap"><button className="btn" onClick={() => go('studio')}>Open AI studio</button></div></Empty>}
    </>
  );
}

/* ---------------------------------------------------------------- calendar */

function Calendar({ reload }) {
  const [start, setStart] = useState(() => shift(dayOf(Date.now()), -1));
  const { data, error, reload: again } = useApi(`/autopilot/posts${qs({ from: start, to: shift(start, 6) })}`, { interval: 30000 });
  const all = () => { again(); reload(); };
  const days = Array.from({ length: 7 }, (_, i) => shift(start, i));
  const now = dayOf(Date.now());
  return (
    <>
      <div className="spread wrap">
        <strong>{dayName(noonOf(days[0]))} to {dayName(noonOf(days[6]))}</strong>
        <div className="row">
          <button className="btn sm" onClick={() => setStart(shift(start, -7))}>Week before</button>
          <button className="btn sm" onClick={() => setStart(shift(now, -1))}>Today</button>
          <button className="btn sm" onClick={() => setStart(shift(start, 7))}>Week after</button>
        </div>
      </div>
      <ErrorBox error={error} />
      {!data ? !error && <Skeleton rows={5} /> : days.map((d) => {
        const list = data.filter((p) => dayOf(p.publish_at) === d);
        return (
          <section key={d} className="ap-day">
            <h3 className={d === now ? 'ap-today' : ''}>{d === now ? 'Today, ' : ''}{dayName(noonOf(d))}</h3>
            {list.length ? <div className="ap-list">{list.map((p) => <PostCard key={p.id} post={p} reload={all} />)}</div>
              : <p className="small muted">{d > now ? 'Planned in the morning of this day.' : 'No posts.'}</p>}
          </section>
        );
      })}
    </>
  );
}

/* ---------------------------------------------------------------- AI studio */

function Studio({ data, reload, go }) {
  const toast = useToast();
  const [busy, run] = useAction();
  const [kind, setKind] = useState('product');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState([]);
  const [video, setVideo] = useState(null);
  const [draft, setDraft] = useState(null);
  const [hook, setHook] = useState('');
  const [side, setSide] = useState('instagram');
  const [on, setOn] = useState({ facebook: true, instagram: true });
  const [when, setWhen] = useState('');
  const { data: found } = useApi(`/products${qs({ q, stock_status: 'available', purpose: 'retail', limit: 12 })}`, { deps: [q] });
  const { data: videos } = useApi(kind === 'reel' ? '/autopilot/videos' : null, { deps: [kind] });
  const most = kind === 'product' || kind === 'reel' ? 1 : kind === 'engagement' ? 2 : 5;
  const least = kind === 'engagement' ? 2 : 1;
  const start = (k) => { setKind(k); setPicked([]); setVideo(null); setDraft(null); };
  const pick = (p) => { setDraft(null); setPicked((l) => (l.some((x) => x.id === p.id) ? l.filter((x) => x.id !== p.id) : [...l.slice(most === 1 ? 1 : 0), p].slice(0, most))); };
  const what = () => ({ kind, product_ids: picked.map((p) => p.id), video_url: video });
  const enough = kind === 'reel' ? !!video : picked.length >= least;
  const write = async (own) => {
    const r = await run(own ? 'preview' : 'write', () => api.post('/autopilot/write', { ...(draft ? { kind: draft.kind, product_ids: draft.product_ids, video_url: draft.video_url } : what()), ...(own ? { hook } : {}) }));
    if (r) { setDraft(r); setHook(r.hook); }
  };
  const platforms = Object.keys(on).filter((k) => on[k]);
  const publish = async () => {
    const r = await run('publish', () => api.post('/autopilot/posts', { kind: draft.kind, product_ids: draft.product_ids, video_url: draft.video_url, hook, platforms, publish_at: when ? new Date(`${when}:00+05:00`).toISOString() : undefined }));
    if (!r) return;
    toast(when ? 'Post planned' : 'It is being published');
    setDraft(null); setPicked([]); setVideo(null); setWhen(''); reload(); go('calendar');
  };
  return (
    <div className="ap-studio">
      <div className="card stack">
        <h3>What should the post show?</h3>
        <Segmented value={kind} onChange={start} options={Object.entries(KIND).map(([value, label]) => ({ value, label }))} />
        {kind === 'reel' ? (videos && !videos.length ? <Empty icon="🎬">There is no video yet. Add videos in <Link to="/shop-admin">Online shop</Link>.</Empty> : (
          <div className="ap-videos">
            {(videos || []).map((v) => (
              <button key={v.url} type="button" className={`ap-video ${video === v.url ? 'on' : ''}`} aria-pressed={video === v.url} onClick={() => { setVideo(v.url); setPicked(v.product_id ? [{ id: v.product_id, sku: v.sku }] : []); setDraft(null); }}>
                {v.poster ? <img src={v.poster} alt="" loading="lazy" /> : <video src={`${v.url}#t=0.5`} muted playsInline preload="metadata" />}
                <span>{v.sku || v.caption || 'Video'}{v.used ? ' (posted before)' : ''}</span>
              </button>
            ))}
          </div>
        )) : <>
          <input className="input" type="search" aria-label="Search a pair" placeholder="Search by name, brand or product ID" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="ap-pick">
            {(found?.items || []).map((p) => (
              <button key={p.id} type="button" className={picked.some((x) => x.id === p.id) ? 'on' : ''} aria-pressed={picked.some((x) => x.id === p.id)} onClick={() => pick(p)}>
                {p.images?.[0] ? <img src={p.images[0].url} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="ap-none" />}
                <span><strong>{p.name}</strong><span className="small muted">{p.sku}</span></span>
              </button>
            ))}
          </div>
          <div className="small muted">{most === 1 ? 'Choose one pair.' : `Choose ${least === most ? most : `up to ${most}`} pairs. Chosen: ${picked.length}`}</div>
        </>}
        <div className="row wrap">
          <button className="btn primary" disabled={!!busy || !enough} onClick={() => { setDraft(null); write(false); }}>{busy === 'write' ? 'Writing…' : 'Write with AI'}</button>
          <button className="btn" disabled={!!busy} onClick={async () => { const r = await run('any', () => api.post('/autopilot/write', { kind })); if (r) { setDraft(r); setHook(r.hook); } }}>{busy === 'any' ? 'Choosing…' : 'Let the autopilot choose'}</button>
        </div>
      </div>
      <div className="card stack">
        <h3>Preview</h3>
        {!draft ? <p className="muted">The AI writes only the first lines. Name, size, price and product ID always come from your inventory.</p> : <>
          <Field label="Text above the facts"><textarea className="textarea" dir="auto" rows={4} maxLength={1000} value={hook} onChange={(e) => setHook(e.target.value)} /></Field>
          <div className="row wrap">
            <button className="btn sm" disabled={!!busy} onClick={() => write(false)}>{busy === 'write' ? 'Writing…' : 'Write another one'}</button>
            {hook !== draft.hook && <button className="btn sm" disabled={!!busy || !hook.trim()} onClick={() => write(true)}>Update the preview</button>}
          </div>
          <Segmented size="sm" value={side} onChange={setSide} options={Object.entries(PLATFORM).map(([value, label]) => ({ value, label }))} />
          {draft.video_url ? <video className="ap-movie" src={draft.video_url} controls playsInline preload="metadata" /> : <div className="ap-strip">{draft.pictures.map((u) => <img key={u} src={u} alt="" loading="lazy" />)}</div>}
          <pre className="ap-caption" dir="auto">{draft.preview[side]}</pre>
          <div className="row wrap">{Object.entries(PLATFORM).map(([k, label]) => <Switch key={k} label={label} checked={on[k]} onChange={(v) => setOn({ ...on, [k]: v })} />)}</div>
          <Field label="Time (Pakistan)" hint="Leave it empty to publish right away."><input className="input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
          {data.problem && <div className="alert warn">{data.problem}</div>}
          <button className="btn primary" disabled={!!busy || !hook.trim() || !platforms.length || !!data.problem} onClick={publish}><Send aria-hidden="true" /> {busy === 'publish' ? 'Sending…' : when ? 'Plan this post' : `Publish on ${platforms.map((p) => PLATFORM[p]).join(' and ') || '…'}`}</button>
        </>}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- comments */

function Comment({ c, reload }) {
  const [busy, run] = useAction(reload);
  const [text, setText] = useState(c.suggested || '');
  const open = ['new', 'review'].includes(c.status);
  return (
    <article className="card stack">
      <div className="spread wrap">
        <div className="row wrap"><strong dir="auto">{c.author || 'Name not given'}</strong><Badge tone="gray" plain>{PLATFORM[c.platform]}</Badge>{c.sku && <span className="small muted">{c.sku}</span>}</div>
        <span className="small muted">{timeAgo(c.commented_at)}</span>
      </div>
      <p className="ap-said" dir="auto">{c.body}</p>
      {c.note && open && <div className="small muted">{c.note}</div>}
      {c.reply && <p className="ap-reply" dir="auto"><span className="small muted">Answer by {c.replied_by === 'autopilot' ? 'the autopilot' : c.replied_by}</span>{c.reply}</p>}
      {open && <textarea className="textarea" aria-label={`Answer to ${c.author || 'this comment'}`} placeholder="Write an answer" dir="auto" rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />}
      <div className="row wrap">
        {open && <button className="btn sm primary" disabled={!!busy || !text.trim()} onClick={() => run('reply', () => api.post(`/autopilot/comments/${c.id}/reply`, { text }), 'Answer sent')}>{busy === 'reply' ? 'Sending…' : 'Send answer'}</button>}
        {open && <button className="btn sm" disabled={!!busy} onClick={() => run('ignore', () => api.post(`/autopilot/comments/${c.id}/ignore`), 'Closed without an answer')}>No answer needed</button>}
        {c.permalink && <a className="btn sm ghost" href={c.permalink} target="_blank" rel="noreferrer">Open the post</a>}
      </div>
    </article>
  );
}

function Inbox({ data, reload }) {
  const [status, setStatus] = useState('review');
  const { data: list, error, reload: again } = useApi(`/autopilot/comments${qs({ status })}`, { interval: 60000, deps: [status] });
  const [busy, run] = useAction(reload);
  const s = data.settings;
  return (
    <>
      <div className="card ap-switch">
        <div className="grow"><h3>Automatic answers</h3><p className="muted">Questions about price, size and stock are answered from your inventory. Complaints, returns, "is it original?" and anything unclear always wait for you.</p></div>
        <Switch checked={s.auto_reply} label={busy ? 'Saving…' : 'Answer automatically'} onChange={(auto_reply) => run('auto', () => api.patch('/autopilot/settings', { auto_reply }), auto_reply ? 'New comments are answered from now on' : 'Automatic answers are off')} />
      </div>
      <div className="alert info">Private messages on Facebook and Instagram are not part of this yet. Meta has to approve the app for them first. Please answer those in the Meta Business Suite.</div>
      <Segmented value={status} onChange={setStatus} options={[{ value: 'review', label: `For you${data.counts.comments_waiting ? ` (${data.counts.comments_waiting})` : ''}` }, { value: 'replied', label: 'Answered' }, { value: 'ignored', label: 'Closed' }]} />
      <ErrorBox error={error} />
      {!list ? !error && <Skeleton rows={4} /> : list.items.length ? <div className="ap-comments">{list.items.map((c) => <Comment key={c.id} c={c} reload={() => { again(); reload(); }} />)}</div>
        : <Empty icon="💬">{status === 'review' ? 'No comment is waiting for you. New ones are collected every half hour while posting or answering is on.' : 'Nothing here yet.'}</Empty>}
    </>
  );
}

/* ---------------------------------------------------------------- settings */

const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const nice = (t) => clock(`2026-01-01T${t}:00+05:00`);
const TimeSelect = ({ value, onChange, label, from = '00:00' }) => <select className="select" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{TIMES.filter((t) => t >= from || t === value).map((t) => <option key={t} value={t}>{nice(t)}</option>)}</select>;

function Settings({ data, reload, admin }) {
  const [connecting, connect] = useConnect();
  const [busy, run] = useAction(reload);
  const s = data.settings;
  const [f, setF] = useState(() => ({ page_id: s.page_id || data.page_id || '', facebook: s.facebook, instagram: s.instagram, language: s.language, show_price: s.show_price, slots: s.slots, report_time: s.report_time }));
  const set = (patch) => setF({ ...f, ...patch });
  const slot = (i, patch) => set({ slots: f.slots.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const pages = useMemo(() => [...new Map(data.accounts.filter((a) => a.can_post).map((a) => [a.page_id, (data.accounts.find((x) => x.page_id === a.page_id && x.platform === 'facebook') || a).name])).entries()], [data.accounts]);
  const free = TIMES.find((t) => t >= '12:00' && !f.slots.some((x) => x.time === t));
  return (
    <div className="stack">
      <div className="card stack">
        <div className="spread wrap"><h3>Accounts</h3>
          <button className="btn" disabled={connecting || !data.configured || !can(admin, 'inventory')} onClick={connect}>{connecting ? 'Opening Facebook…' : data.accounts.length ? 'Connect again' : 'Connect Facebook and Instagram'}</button></div>
        {!data.configured && <div className="alert warn">The Meta app is not set up on the server yet. See <Link to="/social">Social media import</Link>.</div>}
        {data.accounts.map((a) => (
          <div key={a.id} className="ap-account">
            <strong>{a.name || a.username}</strong><span className="small muted">{PLATFORM[a.platform]}</span>
            <Badge tone={a.can_post ? 'good' : 'gray'}>{a.can_post ? 'can post' : 'cannot post yet'}</Badge>
            <Badge tone={a.can_reply ? 'good' : 'gray'}>{a.can_reply ? 'can answer comments' : 'cannot answer yet'}</Badge>
            {a.last_error && <span className="small ap-bad"><TriangleAlert aria-hidden="true" /> {a.last_error}</span>}
            {a.missing.length > 0 && <span className="small muted ap-wide">Allow these when you connect: <code>{a.missing.join(', ')}</code></span>}
          </div>
        ))}
        <p className="small muted">Instagram must be a professional account that belongs to your Page. If Facebook shows "Invalid Scopes", add the permissions to your Meta app first.</p>
      </div>
      <form className="card stack" onSubmit={(e) => { e.preventDefault(); run('save', () => api.patch('/autopilot/settings', { ...f, page_id: f.page_id || null }), 'Settings saved. They count from the next plan.'); }}>
        <h3>Posts</h3>
        <div className="form-grid">
          {pages.length > 0 && <Field label="Page"><select className="select" value={f.page_id} onChange={(e) => set({ page_id: e.target.value })}><option value="">Choose a Page</option>{pages.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>}
          <Field label="Language of the posts"><select className="select" value={f.language} onChange={(e) => set({ language: e.target.value })}><option value="roman_urdu">Roman Urdu</option><option value="urdu">Urdu</option><option value="english">English</option></select></Field>
          <Field label="Daily report"><TimeSelect label="Time of the daily report" value={f.report_time} onChange={(report_time) => set({ report_time })} /></Field>
        </div>
        <div className="row wrap">
          <Switch label="Facebook" checked={f.facebook} onChange={(facebook) => set({ facebook })} />
          <Switch label="Instagram" checked={f.instagram} onChange={(instagram) => set({ instagram })} />
          <Switch label="Show the price" checked={f.show_price} onChange={(show_price) => set({ show_price })} />
        </div>
        <h3>Times in Pakistan</h3>
        {f.slots.map((x, i) => (
          <div key={i} className="ap-slot">
            <TimeSelect label={`Time of post ${i + 1}`} from="09:30" value={x.time} onChange={(time) => slot(i, { time })} />
            <select className="select" aria-label={`Kind of post ${i + 1}`} value={x.kind} onChange={(e) => slot(i, { kind: e.target.value })}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <button type="button" className="btn sm ghost" onClick={() => set({ slots: f.slots.filter((_, j) => j !== i) })} aria-label={`Remove post ${i + 1}`}>Remove</button>
          </div>
        ))}
        {f.slots.length < 6 && <div><button type="button" className="btn sm" onClick={() => set({ slots: [...f.slots, { time: free, kind: 'product' }] })}>Add a post</button></div>}
        <p className="small muted">A reel is posted only when there is a video that was not posted before. Otherwise a collection takes its place. Posts can go out up to half an hour later than the time here.</p>
        <div><button className="btn primary" disabled={!!busy}>{busy ? 'Saving…' : 'Save settings'}</button></div>
      </form>
    </div>
  );
}

export default function Autopilot({ admin }) {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useApi('/autopilot', { interval: 30000 });
  const tab = params.get('tab') || '';
  const go = (t) => { setParams(t ? { tab: t } : {}, { replace: true }); window.scrollTo(0, 0); };
  useEffect(() => {
    const [ok, bad] = [params.get('connected'), params.get('error')];
    if (ok) toast(`Connected: ${ok}`);
    if (bad) toast(`Facebook connection failed: ${bad}`, 'err');
    if (ok || bad) setParams({ tab: 'settings' }, { replace: true });
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps
  // On a phone the last tabs are outside the screen.
  const bar = useRef(null);
  useEffect(() => { const on = bar.current.querySelector('.active'); bar.current.scrollTo({ left: on.offsetLeft - 40 }); }, [tab, !data]);
  const View = { calendar: Calendar, studio: Studio, inbox: Inbox, settings: Settings }[tab] || Overview;
  return (
    <>
      <PageHead title="Social autopilot" sub="Posts, answers and reports for your Facebook Page and Instagram." />
      <div className="tabs" role="tablist" ref={bar}>
        {TABS.map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => go(key)}>{label}{key === 'inbox' && data?.counts.comments_waiting ? ` (${data.counts.comments_waiting})` : ''}</button>)}
      </div>
      <ErrorBox error={error} />
      {data ? <div className="stack" key={tab}><View data={data} reload={reload} go={go} admin={admin} /></div> : !error && <Skeleton rows={6} />}
    </>
  );
}
