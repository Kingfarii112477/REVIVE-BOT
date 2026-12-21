import { useState } from 'react';

/**
 * Single-series column chart (one hue: validated --blue-chart on --panel), with
 * baseline-anchored rounded tops, recessive grid, selective direct label (max),
 * and a hover tooltip on a full-height hit target per column.
 */
export function ColumnChart({ data, valueKey, labelKey, format = (v) => v, height = 180, ariaLabel }) {
  const [hover, setHover] = useState(null);
  const W = 640;
  const H = height;
  const pad = { t: 18, r: 8, b: 22, l: 8 };
  const values = data.map((d) => Number(d[valueKey]) || 0);
  const max = Math.max(1, ...values);
  const n = data.length || 1;
  const slot = (W - pad.l - pad.r) / n;
  const gap = Math.min(2 + slot * 0.25, 10);
  const bw = Math.max(2, slot - gap);
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const maxIdx = values.indexOf(Math.max(...values));
  const tickEvery = Math.ceil(n / 8);

  return (
    <div className="chart" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
        {[0.5, 1].map((f) => (
          <line key={f} className="grid-line" x1={pad.l} x2={W - pad.r} y1={y(max * f)} y2={y(max * f)} />
        ))}
        <line className="grid-line" x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} />
        {data.map((d, i) => {
          const v = values[i];
          const x = pad.l + i * slot + gap / 2;
          const h = Math.max(0, y(0) - y(v));
          const r = Math.min(4, bw / 2, h);
          const top = y(v);
          const path = h > 0
            ? `M${x},${y(0)} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${y(0)} Z`
            : '';
          return (
            <g key={i}>
              {path && <path d={path} className={`bar ${hover !== null && hover !== i ? 'dim' : ''}`} />}
              {i === maxIdx && v > 0 && (
                <text className="value-label" x={x + bw / 2} y={top - 5} textAnchor="middle">{format(v)}</text>
              )}
              {i % tickEvery === 0 && (
                <text className="axis-label" x={x + bw / 2} y={H - 6} textAnchor="middle">{d[labelKey]}</text>
              )}
              <rect className="hit" x={pad.l + i * slot} y={pad.t} width={slot} height={H - pad.t - pad.b} onMouseEnter={() => setHover(i)} />
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="chart-tip" style={{ left: `${((pad.l + hover * slot + slot / 2) / W) * 100}%`, top: `${(y(values[hover]) / H) * 100}%` }}>
          <div className="muted small">{data[hover][labelKey]}</div>
          <strong>{format(values[hover])}</strong>
        </div>
      )}
      <details className="small muted" style={{ marginTop: 6 }}>
        <summary>Table view</summary>
        <div className="table-wrap" style={{ maxHeight: 220, overflow: 'auto' }}>
          <table>
            <tbody>
              {data.map((d, i) => (
                <tr key={i}><td>{d[labelKey]}</td><td className="right">{format(values[i])}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** Horizontal magnitude bars, each directly labelled (single hue). */
export function HBars({ rows, label, value, format = (v) => v }) {
  const max = Math.max(1, ...rows.map((r) => Number(r[value]) || 0));
  return (
    <div>
      {rows.map((r, i) => (
        <div className="hbar" key={i} title={`${r[label]}: ${format(r[value])}`}>
          <div className="ellipsis small">{r[label]}</div>
          <div className="hbar-track"><div className="hbar-fill" style={{ width: `${((Number(r[value]) || 0) / max) * 100}%` }} /></div>
          <div className="small right nowrap">{format(r[value])}</div>
        </div>
      ))}
    </div>
  );
}
