import { useState } from 'react';
import { img } from '../../../../netlify/public/shop/lib.js';
import { api } from '../../lib/api.js';
import { timeAgo } from '../../lib/format.js';
import { useApi } from '../../lib/hooks.js';
import { Badge, Empty, ErrorBox, Field, Segmented, Skeleton } from '../ui.jsx';
import { useRun } from './useRun.js';

const STATES = { pending: ['warn', 'Waiting'], approved: ['good', 'In the shop'], rejected: ['gray', 'Not shown'] };

/** Customers' reviews: nothing is shown in the shop before someone here has read it. */
export function Reviews() {
  const { data, error, reload } = useApi('/shop-manage/reviews');
  const [show, setShow] = useState('pending');
  const run = useRun(reload);
  if (!data) return error ? <ErrorBox error={error} /> : <Skeleton rows={5} />;
  const list = data.reviews.filter((r) => r.status === show);
  return (
    <div className="stack">
      <div><h2>Customer reviews</h2><p className="faint small">Only customers with a delivered order can write. Show good and bad ones alike. Say no only to insults, private details and things that are not about the shoes.</p></div>
      <Segmented value={show} onChange={setShow} options={Object.entries(STATES).map(([value, [, label]]) => ({ value, label: `${label} (${data.reviews.filter((r) => r.status === value).length})` }))} />
      {!list.length && <Empty icon="⭐">{show === 'pending' ? 'No review is waiting.' : 'None here.'}</Empty>}
      {list.map((r) => <Review key={r.id} r={r} onChange={(patch, done) => run(() => api.patch(`/shop-manage/reviews/${r.id}`, patch), done)} />)}
    </div>
  );
}

function Review({ r, onChange }) {
  const [reply, setReply] = useState(r.reply || '');
  return (
    <section className="card stack" aria-label={`Review of ${r.product_name}`}>
      <div className="spread wrap">
        <div><strong>{r.display_name}</strong> <span className="muted">about {r.product_name}{r.size ? `, size ${r.size}` : ''}</span><div className="faint small">{timeAgo(r.created_at)}{r.decided_by ? `, decided by ${r.decided_by}` : ''}</div></div>
        <div className="row wrap">{r.verified && <Badge tone="blue" plain>Delivered order</Badge>}{r.reports > 0 && <Badge tone="warn">Reported {r.reports}×</Badge>}<Badge tone={STATES[r.status][0]}>{STATES[r.status][1]}</Badge></div>
      </div>
      <div aria-label={`${r.rating} of 5 stars`}>{'★'.repeat(r.rating)}<span className="faint">{'★'.repeat(5 - r.rating)}</span></div>
      {r.body && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.body}</p>}
      {r.photo_url && <a href={r.photo_url} target="_blank" rel="noopener"><img src={img(r.photo_url, 400)} alt="Photo from the customer" style={{ width: 180, borderRadius: 12 }} loading="lazy" /></a>}
      <Field label="Your answer" hint="Shown under the review. Leave it empty for no answer."><textarea className="textarea" rows={2} style={{ minHeight: 0 }} maxLength={400} value={reply} onChange={(e) => setReply(e.target.value)} /></Field>
      <div className="row wrap">
        {r.status !== 'approved' && <button className="btn primary" onClick={() => onChange({ status: 'approved', reply: reply || null }, 'The review is in the shop now')}>Show in the shop</button>}
        {r.status !== 'rejected' && <button className="btn" onClick={() => onChange({ status: 'rejected' }, 'The review is not shown. Its photo was deleted.')}>Do not show</button>}
        {r.status === 'approved' && reply !== (r.reply || '') && <button className="btn primary" onClick={() => onChange({ reply: reply || null }, 'Answer saved')}>Save answer</button>}
      </div>
    </section>
  );
}
