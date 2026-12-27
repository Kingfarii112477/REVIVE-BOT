import { ErrorBox, Skeleton } from '../../components/ui.jsx';
import { Tip } from '../../components/ads/kit.jsx';
import { useApi } from '../../lib/hooks.js';

/** Ads data for the chosen period and account. Refreshed every minute, unless interval is 0. */
export const useAds = (path, filters, interval = 60000) => useApi(path && `/ads${path}${path.includes('?') ? '&' : '?'}${filters.query}`, { interval });

/** Skeleton on the first load, the error if there is one, and the old numbers (dimmed) while new ones load. */
export function Loaded({ state, children, rows = 5 }) {
  if (!state.data) return state.error ? <ErrorBox error={state.error} /> : <Skeleton rows={rows} />;
  return <div className={`ads-body ${state.loading ? 'loading' : ''}`} aria-busy={state.loading}><ErrorBox error={state.error} />{children(state.data)}</div>;
}

export function Block({ title, sub, tip, wide, children, action }) {
  return (
    <section className={`card ads-block ${wide ? 'wide' : ''}`}>
      <div className="card-head"><h2>{title}{tip && <> <Tip text={tip} /></>}</h2>{action || (sub && <span className="muted small">{sub}</span>)}</div>
      {children}
    </section>
  );
}
