import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Badge } from '../ui.jsx';
import { Sparkline } from './charts.jsx';

/* ---------------------------------------------------------------- numbers: null is always "unknown", never 0 */

const missing = (n) => n === null || n === undefined || Number.isNaN(Number(n));
const plain = (d) => (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 });
export const fmt = {
  num: plain(0),
  rs: (n) => `${Number(n) < 0 ? '−' : ''}Rs ${plain(Math.abs(n) < 100 && Number(n) % 1 ? 2 : 0)(Math.abs(n))}`,
  pct: (n) => `${plain(2)(n)}%`,
  x: (n) => `${plain(2)(n)}×`,
  dec: plain(2),
};
export const money = (n, currency) => (currency === 'PKR' ? fmt.rs(n) : `${currency} ${plain(2)(n)}`);

export const Unknown = ({ why, children = 'Unknown' }) => <span className="ads-unknown" title={why || 'There is no real number for this.'}>{children}</span>;
export const Val = ({ v, f = fmt.num, why }) => (missing(v) ? <Unknown why={why} /> : f(v));

const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Counts up to a real value; a later change counts on from the old one. */
export function CountUp({ value, f = fmt.num }) {
  const [shown, setShown] = useState(calm() ? value : 0);
  const from = useRef(calm() ? value : 0);
  useEffect(() => {
    if (calm()) { setShown(value); return undefined; }
    const [start, begin] = [performance.now(), from.current];
    let frame;
    const step = (now) => {
      const p = Math.min(1, (now - start) / 600);
      const v = p === 1 ? value : begin + (value - begin) * (1 - (1 - p) ** 3);
      from.current = v;
      // Whole numbers stay whole on the way.
      setShown(Number.isInteger(value) && p < 1 ? Math.round(v) : v);
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    // A tab in the background gets no frames; the right number must still stand there.
    const safe = setTimeout(() => { from.current = value; setShown(value); }, 900);
    return () => { cancelAnimationFrame(frame); clearTimeout(safe); };
  }, [value]);
  return <span aria-label={f(value)}>{f(shown)}</span>;
}

/** Change against the period before. good: 'up' | 'down' | null (neither is better). */
export function Change({ now, before, good = 'up' }) {
  if (missing(now) || missing(before)) return <span className="faint">no earlier number</span>;
  if (Number(before) === 0) return <span className="faint">{Number(now) === 0 ? 'same as before' : '0 before'}</span>;
  const p = ((now - before) / Math.abs(before)) * 100;
  if (Math.abs(p) < 0.5) return <span className="faint">same as before</span>;
  const tone = !good ? '' : (p > 0) === (good === 'up') ? 'up' : 'down';
  return <span className={`ads-change ${tone}`}>{p > 0 ? '▲' : '▼'} {Math.abs(p) >= 1000 ? '>999' : Math.abs(p).toFixed(0)}% <span className="faint">vs before</span></span>;
}

export function Kpi({ label, value, before, f = fmt.num, good = 'up', tip, why, spark, hero }) {
  return (
    <div className={`card ads-kpi ${hero ? 'hero' : ''}`}>
      <div className="ads-kpi-label"><span>{label}</span>{tip && <Tip text={tip} />}</div>
      <div className="ads-kpi-value">{missing(value) ? <Unknown why={why} /> : <CountUp value={Number(value)} f={f} />}</div>
      <div className="ads-kpi-foot small">{missing(value) ? <span className="faint">{why || 'No real number yet'}</span> : <Change now={value} before={before} good={good} />}</div>
      {spark && !missing(value) && <Sparkline values={spark} />}
    </div>
  );
}

/** A small "i" that explains a number; works with mouse, keyboard and touch. */
export function Tip({ text }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="ads-tip">
      <button type="button" aria-label={`What is this? ${text}`} onClick={(e) => { e.preventDefault(); setOpen((o) => !o); }} onBlur={() => setOpen(false)}>i</button>
      <span className={`ads-tip-box ${open ? 'open' : ''}`} aria-hidden="true" onClick={() => setOpen(false)}>{text}</span>
    </span>
  );
}

/* ---------------------------------------------------------------- filters: kept in the address, so links and "back" keep them */

const TZ = 'Asia/Karachi';
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
export const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const niceDay = (d, year) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC', ...(year ? { year: 'numeric' } : {}) });
export const niceRange = (a, b) => (a === b ? niceDay(a, true) : `${niceDay(a)} – ${niceDay(b, true)}`);

export const PERIODS = {
  today: ['Today', (t) => [t, t]],
  yesterday: ['Yesterday', (t) => [addDays(t, -1), addDays(t, -1)]],
  '7d': ['Last 7 days', (t) => [addDays(t, -6), t]],
  '14d': ['Last 14 days', (t) => [addDays(t, -13), t]],
  '30d': ['Last 30 days', (t) => [addDays(t, -29), t]],
  month: ['This month', (t) => [`${t.slice(0, 8)}01`, t]],
  last_month: ['Previous month', (t) => { const end = addDays(`${t.slice(0, 8)}01`, -1); return [`${end.slice(0, 8)}01`, end]; }],
};

export function useFilters() {
  const [params, setParams] = useSearchParams();
  const period = params.get('period') || '7d';
  const custom = period === 'custom' && params.get('from') && params.get('to');
  const [from, to] = custom ? [params.get('from'), params.get('to')] : (PERIODS[period] || PERIODS['7d'])[1](today());
  const account = params.get('account') || 'all';
  const model = params.get('model') === 'first' ? 'first' : 'last';
  const query = useMemo(() => `from=${from}&to=${to}&account=${account}&model=${model}`, [from, to, account, model]);
  const set = (patch) => setParams((old) => {
    const next = new URLSearchParams(old);
    for (const [k, v] of Object.entries(patch)) if (v === null || v === '') next.delete(k); else next.set(k, v);
    return next;
  }, { replace: true });
  return { period: custom ? 'custom' : PERIODS[period] ? period : '7d', from, to, account, model, query, set };
}

const KEEP = ['period', 'from', 'to', 'account', 'model'];
export function useKeep() {
  const { search } = useLocation();
  return (to) => {
    const old = new URLSearchParams(search);
    const kept = new URLSearchParams();
    for (const k of KEEP) if (old.get(k)) kept.set(k, old.get(k));
    const s = kept.toString();
    return s ? `${to}?${s}` : to;
  };
}
/** A link inside the ads pages that keeps the chosen period and account. */
export function AdsLink({ to, ...rest }) {
  const keep = useKeep();
  return <Link to={keep(to)} {...rest} />;
}

/* ---------------------------------------------------------------- small parts */

const TONES = { ACTIVE: 'good', PAUSED: 'gray', CAMPAIGN_PAUSED: 'gray', ADSET_PAUSED: 'gray', COMPLETED: 'blue', SCHEDULED: 'violet', ARCHIVED: 'gray', DELETED: 'gray', DISAPPROVED: 'bad', WITH_ISSUES: 'bad', PENDING_BILLING_INFO: 'bad', PENDING_REVIEW: 'warn', IN_PROCESS: 'warn', PREAPPROVED: 'warn' };
const words = (s) => { const t = String(s || 'unknown').replace(/_/g, ' ').toLowerCase(); return t[0].toUpperCase() + t.slice(1); };
export const label = words;
export const StatusTag = ({ s }) => <Badge tone={TONES[s] || 'gray'}>{words(s)}</Badge>;
export const objective = (o) => words(String(o || '').replace(/^OUTCOME_/, ''));

const SOURCES = {
  meta: ['Verified by Meta', 'good', 'The ad set names this number at Meta.'],
  messages: ['Verified by real chats', 'good', 'Customers who tapped this ad arrived on this number.'],
  link: ['From the ad link', 'blue', 'The link of the ad contains this number.'],
  owner: ['Entered by hand', 'warn', 'Someone in your team entered it. Meta does not show it.'],
};
export const niceNumber = (n) => String(n || '').split(', ').map((x) => (/^92\d{10}$/.test(x) ? `+92 ${x.slice(2, 5)} ${x.slice(5)}` : `+${x}`)).join(', ');
export function Destination({ d, short }) {
  if (!d || d.source === 'unknown') return <Unknown why="Meta does not say which number this ad opens, and nobody who tapped it has written yet.">UNKNOWN</Unknown>;
  const [text, tone, why] = SOURCES[d.source];
  return (
    <span className="ads-dest" title={why}>
      <span className="nowrap">{d.name || niceNumber(d.phone)}</span>
      {!short && d.name && d.phone && <span className="muted small nowrap">{niceNumber(d.phone)}</span>}
      <Badge tone={tone} plain>{text}</Badge>
    </span>
  );
}

const PROFIT = { profit: ['good', 'Profitable'], loss: ['bad', 'Loss'], incomplete: ['warn', 'Incomplete'], waiting: ['gray', 'No delivered order'], none: ['gray', 'No spend'] };
export const profitState = (m) => (!m.spend ? 'none' : m.net_profit === null || m.cost_missing ? 'incomplete' : !m.delivered_orders ? 'waiting' : m.net_profit >= 0 ? 'profit' : 'loss');
export const ProfitTag = ({ m }) => { const [tone, text] = PROFIT[profitState(m)]; return <Badge tone={tone}>{text}</Badge>; };

/** A table that sorts on a tap; unknown values always stay at the end. */
export function DataTable({ columns, rows, onRow, sort: start, empty = 'Nothing here for this period.' }) {
  const [sort, setSort] = useState(start || { key: null, dir: -1 });
  const list = useMemo(() => {
    if (!sort.key) return rows;
    const col = columns.find((c) => c.key === sort.key);
    const get = col?.value || ((r) => r[sort.key]);
    return [...rows].sort((a, b) => {
      const [x, y] = [get(a), get(b)];
      if (missing(x) && typeof x !== 'string') return 1;
      if (missing(y) && typeof y !== 'string') return -1;
      return (typeof x === 'string' ? x.localeCompare(y) : x - y) * sort.dir;
    });
  }, [rows, sort, columns]);
  if (!rows.length) return <div className="empty">{empty}</div>;
  return (
    <div className="table-wrap ads-table">
      <table>
        <thead><tr>{columns.map((c) => (
          <th key={c.key} className={c.left ? '' : 'right'} aria-sort={sort.key === c.key ? (sort.dir > 0 ? 'ascending' : 'descending') : undefined}>
            <button type="button" title={c.tip} onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? -s.dir : c.left ? 1 : -1 }))}>
              {c.label}{sort.key === c.key ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}
            </button>
          </th>))}</tr></thead>
        <tbody>{list.map((r, i) => (
          <tr key={r.id ?? i} className={onRow ? 'click' : ''} onClick={onRow ? (e) => !e.target.closest('a,button,select,input') && onRow(r) : undefined}>
            {columns.map((c) => <td key={c.key} className={c.left ? '' : 'right nowrap'}>{c.render ? c.render(r) : typeof r[c.key] === 'string' && !c.f ? r[c.key] : <Val v={r[c.key]} f={c.f} why={c.why} />}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export const RATE_WHY = 'Not known: nothing to divide by, or the exchange rate of this currency is not set.';
const n = (key, text, f, tip) => ({ key, label: text, f, tip, why: RATE_WHY });
/** The result columns used by campaigns, ad sets and ads. */
export const MAIN_COLUMNS = [
  n('spend', 'Spend', fmt.rs, 'In rupees'),
  n('conversations', 'Chats (Meta)', fmt.num, 'WhatsApp conversations started, as Meta counts them'),
  n('cost_per_conversation', 'Cost / chat', fmt.rs),
  n('qualified_leads', 'Leads', fmt.num, 'Qualified leads: people from the ad who gave order details or asked for wholesale'),
  n('confirmed_orders', 'Orders', fmt.num, 'Confirmed orders of people who tapped the ad'),
  n('revenue', 'Revenue', fmt.rs, 'Products of delivered orders'),
  n('roas', 'ROAS', fmt.x, 'Delivered revenue ÷ spend'),
  { ...n('net_profit', 'Profit after ads', fmt.rs), value: (r) => r.net_profit, render: (r) => (r.spend ? <span title={r.cost_missing ? `${r.cost_missing} delivered orders without purchase price are not in it` : undefined}><Val v={r.net_profit} f={fmt.rs} why="Purchase prices are missing" />{r.cost_missing && r.net_profit !== null ? ' *' : ''}</span> : <span className="faint">–</span>) },
];
export const MORE_COLUMNS = [
  n('impressions', 'Views', fmt.num, 'Impressions'),
  n('cpm', 'Cost / 1000 views', fmt.rs, 'CPM'),
  n('clicks', 'Clicks', fmt.num),
  n('link_clicks', 'Link clicks', fmt.num),
  n('link_ctr', 'Click rate', fmt.pct, 'Link clicks ÷ views (CTR)'),
  n('cpc', 'Cost / click', fmt.rs, 'CPC'),
  n('landing_page_views', 'Page views', fmt.num, 'Landing page views'),
  n('chats', 'Wrote (app)', fmt.num, 'People who really arrived in our app from the ad'),
  n('meta_leads', 'Leads (Meta)', fmt.num, 'Leads as Meta counts them'),
  n('cost_per_lead', 'Cost / lead', fmt.rs),
  n('cost_per_order', 'Cost / order', fmt.rs),
  n('delivered_orders', 'Delivered', fmt.num),
  n('purchase_value', 'Sales value (Meta)', fmt.num, 'Purchase value reported by Meta, in the currency of the ad account'),
  n('gross_profit', 'Gross profit', fmt.rs),
];

/** Who the ad set is shown to, in words, from Meta's targeting. */
export function audience(t) {
  if (!t) return null;
  const list = (a) => (a || []).map((x) => x.name || x.key || x).filter(Boolean);
  const geo = t.geo_locations || {};
  const flex = (t.flexible_spec || []).flatMap((s) => Object.values(s).flatMap(list));
  const places = [...(t.publisher_platforms || []), ...['facebook', 'instagram', 'messenger', 'audience_network', 'whatsapp', 'threads'].flatMap((p) => (t[`${p}_positions`] || []).map((x) => `${p} ${x.replace(/_/g, ' ')}`))];
  return {
    location: [...list(geo.cities), ...list(geo.regions), ...list(geo.zips), ...(geo.countries || []), ...(geo.custom_locations || []).map((x) => x.name || x.address_string || 'map area')].join(', ') || null,
    age: t.age_min || t.age_max ? `${t.age_min || 18}–${t.age_max || '65+'}` : null,
    gender: !t.genders?.length || t.genders.length === 2 ? 'All' : t.genders[0] === 1 ? 'Men' : 'Women',
    interests: [...new Set([...flex, ...list(t.interests), ...list(t.behaviors), ...list(t.custom_audiences)])].join(', ') || null,
    placements: places.length ? [...new Set(places)].join(', ') : 'Automatic (chosen by Meta)',
    advantage: Boolean(t.targeting_automation?.advantage_audience),
  };
}

export function Fact({ k, children }) {
  return <><dt>{k}</dt><dd>{children ?? <Unknown />}</dd></>;
}
