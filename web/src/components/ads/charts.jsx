import { useEffect, useId, useRef, useState } from 'react';
import { fmt, niceDay } from './kit.jsx';

/**
 * Charts of the ads pages. One scale per chart: two different units become two charts.
 * null is a gap, never a zero. Colours: --s1..--s5, checked for colour blindness in day and night mode.
 */
const ok = (v) => v !== null && v !== undefined && !Number.isNaN(Number(v));
const short = (n) => {
  const a = Math.abs(n);
  const cut = (x) => String(Number(x.toFixed(1)));
  return a >= 1e6 ? `${cut(n / 1e6)}M` : a >= 1e3 ? `${cut(n / 1e3)}k` : cut(Math.abs(n) < 10 ? Number(n.toFixed(2)) : n);
};
/** Round steps from 0 (or below) to the top. */
function ticks(min, max) {
  const span = max - min || 1;
  const raw = span / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw);
  const out = [];
  for (let v = Math.floor(min / step) * step; v < max + step * 0.999; v += step) out.push(Number(v.toFixed(6)));
  return out;
}

export function Sparkline({ values }) {
  const list = values.map((v) => (ok(v) ? Number(v) : null));
  const known = list.filter((v) => v !== null);
  if (known.length < 2 || known.every((v) => v === known[0])) return null;
  const [lo, hi] = [Math.min(0, ...known), Math.max(...known)];
  const x = (i) => (i / (list.length - 1)) * 100;
  const y = (v) => 23 - ((v - lo) / (hi - lo || 1)) * 21;
  let d = '';
  list.forEach((v, i) => { if (v !== null) d += `${d && list[i - 1] !== null ? 'L' : 'M'}${x(i).toFixed(2)},${y(v).toFixed(2)}`; });
  return <svg className="ads-spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><path d={d} vectorEffect="non-scaling-stroke" /></svg>;
}

function Table({ head, rows }) {
  return (
    <details className="small muted ads-chart-table"><summary>Show as table</summary>
      <div className="table-wrap"><table><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
    </details>
  );
}
export const Legend = ({ items }) => <div className="ads-legend">{items.map((s) => <span key={s.label}><i style={{ background: s.color }} />{s.label}</span>)}</div>;

/** Lines or columns over time. series: [{key, label, color}]; every series has the same unit. */
export function TimeChart({ rows, series, f = fmt.num, title, x = (r) => niceDay(r.day), kind = 'line', line, empty = 'No numbers for these days.' }) {
  const [at, setAt] = useState(null);
  const box = useRef(null);
  const plot = useRef(null);
  const id = useId();
  const [W, setW] = useState(560); // drawn in real pixels, so text and lines have the same size on every screen
  useEffect(() => {
    if (!plot.current) return undefined;
    const see = new ResizeObserver(([e]) => e.contentRect.width > 0 && setW(Math.round(e.contentRect.width)));
    see.observe(plot.current);
    return () => see.disconnect();
  }, [rows.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const [H, L, R, T, B] = [W > 760 ? 260 : 210, 40, 12, 16, 24];
  const all = rows.flatMap((r) => series.map((s) => r[s.key])).filter(ok).map(Number);
  if (!all.length) return <div ref={plot} className="empty small">{empty}</div>;
  const marks = ticks(Math.min(0, ...all), Math.max(...all, line?.value || 0, 1e-9));
  const [lo, hi] = [marks[0], marks.at(-1)];
  const slot = (W - L - R) / rows.length;
  const cx = (i) => L + slot * (i + 0.5);
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1));
  const every = Math.ceil(rows.length / Math.max(3, Math.floor(W / 85)));
  const bar = Math.min(24, (slot * 0.66) / series.length);
  const deep = Math.min(9, bar * 0.45); // how far a column or ribbon goes "into" the screen; its height is read at the front edge
  const move = (e) => {
    const r = box.current.getBoundingClientRect();
    const i = Math.floor((((e.clientX - r.left) / r.width) * W - L) / slot);
    setAt(i >= 0 && i < rows.length ? i : null);
  };
  const path = (s, close) => {
    let d = '';
    let start = null;
    rows.forEach((r, i) => {
      if (!ok(r[s.key])) { if (close && start !== null) { d += `L${cx(i - 1)},${y(0)}L${cx(start)},${y(0)}Z`; } start = null; return; }
      d += `${start === null ? 'M' : 'L'}${cx(i).toFixed(1)},${y(Number(r[s.key])).toFixed(1)}`;
      if (start === null) start = i;
    });
    return close && start !== null ? `${d}L${cx(rows.length - 1)},${y(0)}L${cx(start)},${y(0)}Z` : d;
  };
  const tip = at !== null && rows[at];
  return (
    <div className="ads-chart">
      {series.length > 1 && <Legend items={series} />}
      <div className="ads-plot" ref={plot} style={{ height: H }}>
        <svg ref={box} viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={id} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
          <title id={id}>{title}</title>
          <defs><linearGradient id={`${id}s`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0.32" /><stop offset="0.45" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity="0.34" /></linearGradient></defs>
          {marks.map((m) => <g key={m}><line className={m === 0 ? 'base' : 'grid'} x1={L} x2={W - R} y1={y(m)} y2={y(m)} /><text className="tick" x={L - 7} y={y(m) + 3.5} textAnchor="end">{short(m)}</text></g>)}
          {rows.map((r, i) => (i % every === 0 ? <text key={i} className="tick" x={cx(i)} y={H - 6} textAnchor="middle">{x(r)}</text> : null))}
          {tip && <line className="cross" x1={cx(at)} x2={cx(at)} y1={T} y2={H - B} />}
          {kind === 'bar'
            ? rows.map((r, i) => series.map((s, k) => {
              const v = Number(r[s.key]);
              if (!ok(r[s.key]) || v === 0) return null;
              const left = cx(i) - (bar * series.length + 2 * (series.length - 1)) / 2 + k * (bar + 2) - deep / 2;
              const [top, end, right] = [Math.min(y(v), y(0)), Math.max(y(v), y(0)), left + bar];
              const side = `M${right},${top}l${deep},${-deep * 0.7}V${end - deep * 0.7}L${right},${end}Z`;
              const lid = `M${left},${top}l${deep},${-deep * 0.7}h${bar}L${right},${top}Z`;
              return (
                <g key={`${i}${s.key}`} className="ads-bar" style={{ fill: s.color, transformOrigin: `0 ${y(0)}px`, opacity: at === null || at === i ? 1 : 0.45 }}>
                  <path d={side} /><path d={side} className="dark" /><path d={lid} /><path d={lid} className="lit" />
                  <rect x={left} y={top} width={bar} height={end - top} /><rect x={left} y={top} width={bar} height={end - top} style={{ fill: `url(#${id}s)` }} />
                </g>
              );
            }))
            : series.map((s) => (
              <g key={s.key}>
                {series.length === 1 && <path className="ads-area" d={path(s, true)} style={{ fill: s.color }} />}
                {rows.map((r, i) => {
                  const next = rows[i + 1];
                  if (!next || !ok(r[s.key]) || !ok(next[s.key])) return null;
                  const [p, q] = [y(Number(r[s.key])), y(Number(next[s.key]))];
                  const d = `M${cx(i)},${p}L${cx(i + 1)},${q}l9,-7L${cx(i) + 9},${p - 7}Z`;
                  return <g key={`r${i}`} className="ads-ribbon" style={{ fill: s.color, stroke: s.color }}><path d={d} /><path d={d} className={q < p ? 'dark' : 'lit'} /></g>;
                })}
                <path className="ads-line" d={path(s)} pathLength="1" style={{ stroke: s.color }} />
                {rows.map((r, i) => (ok(r[s.key]) && (at === i || rows.length === 1 || (!ok(rows[i - 1]?.[s.key]) && !ok(rows[i + 1]?.[s.key]))) ? <circle key={i} className="ads-dot" cx={cx(i)} cy={y(r[s.key])} r="4.5" style={{ fill: s.color }} /> : null))}
              </g>
            ))}
          {line && <g><line className="limit" x1={L} x2={W - R} y1={y(line.value)} y2={y(line.value)} /></g>}
        </svg>
        {tip && (
          <div className="ads-chart-tip" style={{ left: `${Math.min(80, Math.max(20, (cx(at) / W) * 100))}%` }}>
            <div className="muted">{x(tip)}</div>
            {series.map((s) => <div key={s.key} className="spread"><span><i style={{ background: s.color }} />{s.label}</span><strong>{ok(tip[s.key]) ? f(tip[s.key]) : 'unknown'}</strong></div>)}
          </div>
        )}
      </div>
      <Table head={['', ...series.map((s) => s.label)]} rows={rows.map((r) => [x(r), ...series.map((s) => (ok(r[s.key]) ? f(r[s.key]) : 'unknown'))])} />
    </div>
  );
}

/** Named horizontal bars; values below zero grow to the left in red. */
export function Bars({ rows, value = 'value', name = 'name', f = fmt.num, color = 'var(--s1)', onPick, empty = 'Nothing to compare yet.' }) {
  const list = rows.filter((r) => ok(r[value]));
  if (!list.length) return <div className="empty small">{empty}</div>;
  const nums = list.map((r) => Number(r[value]));
  const [lo, hi] = [Math.min(0, ...nums), Math.max(0, ...nums)];
  const span = hi - lo || 1;
  const zero = (-lo / span) * 100;
  return (
    <div className="ads-bars">
      {list.map((r, i) => {
        const v = Number(r[value]);
        const w = (Math.abs(v) / span) * 100;
        const Tag = onPick ? 'button' : 'div';
        return (
          <Tag key={r.id ?? i} type={onPick ? 'button' : undefined} className="ads-bar-row" onClick={onPick ? () => onPick(r) : undefined} title={`${r[name]}: ${f(v)}`}>
            <span className="ellipsis">{r[name]}</span>
            <span className="track"><i style={{ left: `${v < 0 ? zero - w : zero}%`, width: `${w}%`, '--c': v < 0 ? 'var(--bad)' : color, transformOrigin: v < 0 ? 'right' : 'left' }} /></span>
            <strong className="nowrap">{f(v)}</strong>
          </Tag>
        );
      })}
    </div>
  );
}

/** From chat to delivered order, each step with its share of the step before. */
export function Funnel({ steps }) {
  const top = Math.max(1, ...steps.map((s) => Number(s.value) || 0));
  return (
    <ol className="ads-funnel">
      {steps.map((s, i) => {
        const prev = steps[i - 1]?.value;
        return (
          <li key={s.label}>
            <div className="spread small"><span>{s.label}{s.hint && <span className="faint"> · {s.hint}</span>}</span><span><strong>{ok(s.value) ? fmt.num(s.value) : 'unknown'}</strong>{i > 0 && prev > 0 && ok(s.value) && s.value <= prev && <span className="faint"> · {fmt.pct(Math.round((s.value / prev) * 1000) / 10)}</span>}</span></div>
            <div className="track"><i style={{ width: `${((Number(s.value) || 0) / top) * 100}%` }} /></div>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------- 3D pie and donut ---------- */

const [CX, CY, RX, RY, DEEP] = [120, 74, 112, 64, 24];
const HOLE = 0.52;
/** Points of an ellipse from angle a to b (degrees, 0 = right, clockwise), moved down by z. */
function arc(a, b, k = 1, z = 0) {
  const n = Math.max(1, Math.ceil(Math.abs(b - a) / 3));
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = ((a + ((b - a) * i) / n) * Math.PI) / 180;
    return `${(CX + RX * k * Math.cos(t)).toFixed(2)},${(CY + RY * k * Math.sin(t) + z).toFixed(2)}`;
  });
}
const shape = (points) => `M${points.join('L')}Z`;
const wall = (a, b, k) => (b > a ? shape([...arc(a, b, k), ...arc(b, a, k, DEEP)]) : null);

/**
 * A tilted disc with real walls. slices: [{key, value, color, label}]. The tilt makes front slices look bigger than
 * back ones, so the exact number and share are always written next to it.
 */
function Disc({ slices, solid, title, at, setAt, onPick, shares = true, className = '' }) {
  const id = useId().replace(/[^\w-]/g, '');
  const sum = slices.reduce((s, p) => s + p.value, 0);
  let a = -90;
  const cut = slices.filter((p) => p.value > 0).map((p) => { const from = a; a += (p.value / sum) * 360; return { ...p, from, to: a, share: p.value / sum }; });
  const k = solid ? 0 : HOLE;
  const props = (p) => ({
    className: 'ads-slice', style: { fill: p.color, opacity: at === null || at === undefined || at === p.key ? 1 : 0.35, cursor: onPick && p.row ? 'pointer' : undefined },
    onPointerEnter: setAt && (() => setAt(p.key)), onClick: onPick && p.row ? () => onPick(p.row) : undefined,
  });
  const face = (p) => shape(k ? [...arc(p.from, p.to), ...arc(p.to, p.from, k)] : p.share === 1 ? arc(p.from, p.to) : [`${CX},${CY}`, ...arc(p.from, p.to)]);
  return (
    <svg className={`ads-disc ${className}`} viewBox="0 0 240 176" role="img" aria-label={title} onPointerLeave={setAt && (() => setAt(null))}>
      <defs>
        <linearGradient id={`${id}w`}><stop offset="0" stopColor="#000" stopOpacity="0.55" /><stop offset="0.38" stopColor="#000" stopOpacity="0.2" /><stop offset="1" stopColor="#000" stopOpacity="0.6" /></linearGradient>
        <linearGradient id={`${id}t`} x1="0" y1="0" x2="0.7" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0.28" /><stop offset="0.55" stopColor="#fff" stopOpacity="0" /></linearGradient>
        <radialGradient id={`${id}s`}><stop offset="0.6" stopColor="#000" stopOpacity="0.35" /><stop offset="1" stopColor="#000" stopOpacity="0" /></radialGradient>
      </defs>
      <ellipse cx={CX} cy={CY + DEEP + 10} rx={RX + 6} ry={RY + 4} fill={`url(#${id}s)`} />
      {k > 0 && <g>{cut.map((p) => <g key={p.key} {...props(p)}><path d={wall(p.from, Math.min(p.to, 0), k) || 'M0,0'} /><path d={wall(Math.max(p.from, 180), p.to, k) || 'M0,0'} /></g>)}
        <path className="shade" d={wall(-180, 0, k)} fill={`url(#${id}w)`} /></g>}
      {cut.map((p) => <path key={p.key} {...props(p)} d={wall(Math.max(p.from, 0), Math.min(p.to, 180), 1) || 'M0,0'} />)}
      <path className="shade" d={wall(0, 180, 1)} fill={`url(#${id}w)`} />
      {cut.map((p) => <path key={p.key} {...props(p)} className={`ads-slice ${cut.length > 1 ? 'top' : ''}`} d={face(p)} />)}
      <path className="shade" fillRule="evenodd" d={shape(arc(0, 360)) + (k ? shape(arc(0, 360, k)) : '')} fill={`url(#${id}t)`} />
      {shares && cut.filter((p) => p.share >= 0.09).map((p) => { const [x, y] = arc((p.from + p.to) / 2, (p.from + p.to) / 2, p.share === 1 && solid ? 0 : k ? (1 + k) / 2 : 0.64)[0].split(','); return <text key={p.key} x={x} y={Number(y) + 4.5} textAnchor="middle">{Math.round(p.share * 100)}%</text>; })}
    </svg>
  );
}

/** "How much of the budget is used" as a 3D donut. Above 100% it is full and says so. */
export function Ring({ percent, tone, label }) {
  const p = Math.min(100, Math.max(0, percent || 0));
  return (
    <div className="ads-ring">
      <Disc shares={false} title={`${label}: ${percent}% used`} slices={[{ key: 'used', value: p, color: `var(--${tone})` }, { key: 'left', value: 100 - p, color: 'var(--line-2)' }]} />
      <strong>{percent}%</strong>
    </div>
  );
}

const COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)'];
/** The five biggest rows as slices; the rest of the total is "Others". Only for values that add up to a whole. */
export function slices(rows, value, total) {
  const list = rows.filter((r) => Number(r[value]) > 0).sort((a, b) => b[value] - a[value]);
  const top = list.slice(0, 5).map((r, i) => ({ label: r.name, value: Number(r[value]), color: COLORS[i], row: r }));
  const rest = (total ?? list.reduce((s, r) => s + Number(r[value]), 0)) - top.reduce((s, p) => s + p.value, 0);
  return rest > 0.5 ? [...top, { label: 'Others', value: rest, color: 'var(--faint)' }] : top;
}

/** Parts of a whole as a 3D donut (or a pie, with solid), with every exact number beside it. */
export function Share({ parts, f = fmt.num, solid, onPick, title = 'Shares', empty = 'Nothing in this period.' }) {
  const [at, setAt] = useState(null);
  const sum = parts.reduce((s, p) => s + p.value, 0);
  if (!sum) return <div className="empty small">{empty}</div>;
  const share = (v) => `${Math.round((v / sum) * 100)}%`;
  return (
    <div className="ads-share">
      <Disc solid={solid} at={at} setAt={setAt} onPick={onPick} title={`${title}: ${parts.map((p) => `${p.label} ${f(p.value)}, ${share(p.value)}`).join('; ')}`} slices={parts.map((p) => ({ ...p, key: p.label }))} />
      <div className="ads-share-list">
        {parts.map((p) => {
          const Tag = onPick && p.row ? 'button' : 'div';
          return (
            <Tag key={p.label} type={onPick && p.row ? 'button' : undefined} title={p.hint || p.label} className={`small ${at && at !== p.label ? 'dim' : ''}`} onClick={onPick && p.row ? () => onPick(p.row) : undefined} onPointerEnter={() => setAt(p.label)} onPointerLeave={() => setAt(null)}>
              <span><i style={{ background: p.color }} />{p.label}</span><strong className="nowrap">{f(p.value)}</strong><span className="faint">{share(p.value)}</span>
            </Tag>
          );
        })}
        <div className="small total"><span>Total</span><strong className="nowrap">{f(sum)}</strong><span /></div>
      </div>
    </div>
  );
}
