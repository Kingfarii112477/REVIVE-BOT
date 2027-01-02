import { useState } from 'react';
import { Link } from 'react-router-dom';
import { img } from '../../../../netlify/public/shop/lib.js';
import { api } from '../../lib/api.js';
import { num } from '../../lib/format.js';
import { useApi } from '../../lib/hooks.js';
import { Badge, ConfirmDialog, Empty, ErrorBox, Skeleton, Switch } from '../ui.jsx';
import { useRun } from './useRun.js';

/** Sneaker battles of the last two weeks with their real votes. */
export function Battles() {
  const { data, error, reload } = useApi('/shop-manage/battles');
  const [reset, setReset] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = useRun(reload);
  if (!data) return error ? <ErrorBox error={error} /> : <Skeleton rows={5} />;
  const days = Map.groupBy(data.battles, (b) => b.day);
  const change = (b, patch, done) => run(() => api.patch(`/shop-manage/battles/${b.id}`, patch), done);
  return (
    <div className="stack">
      <div><h2>Sneaker battle</h2><p className="faint small">The shop sets up five battles a day from pairs in stock. One phone has one vote in a battle. Votes cannot be added here, only cleared when something looks wrong.</p></div>
      {!data.battles.length && <Empty icon="⚔️">No battle yet. The first ones appear when a customer opens the page. It is switched on under <Link to="/shop-admin/features"><u>Features</u></Link>.</Empty>}
      {[...days].map(([day, list]) => (
        <section className="card stack" key={day}>
          <h2>{new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}</h2>
          {list.map((b) => (
            <div key={b.id} className="spread wrap battle-row">
              <div className="row wrap">{[['a', b.votes_a], ['b', b.votes_b]].map(([k, votes]) => (
                <div className="row" key={k}><img className="thumb" src={img(b[k].image, 96)} alt="" loading="lazy" /><div><strong>{b[k].name}</strong><div className="small muted">{num(votes)} {votes === 1 ? 'vote' : 'votes'}</div></div></div>))}</div>
              <div className="row wrap">
                {b.hidden && <Badge tone="gray" plain>Hidden</Badge>}
                <Switch checked={!b.hidden} label="Shown" onChange={(on) => change(b, { hidden: !on })} />
                {b.votes_a + b.votes_b > 0 && <button className="btn sm" onClick={() => setReset(b)}>Clear votes</button>}
              </div>
            </div>
          ))}
        </section>
      ))}
      {reset && <ConfirmDialog title="Clear the votes of this battle?" danger confirmLabel="Clear votes" busy={busy} onCancel={() => setReset(null)}
        onConfirm={async () => { setBusy(true); await change(reset, { reset: true }, 'Votes cleared'); setBusy(false); setReset(null); }}>
        <p>{num(reset.votes_a + reset.votes_b)} votes for {reset.a.name} and {reset.b.name} are deleted for good.</p>
      </ConfirmDialog>}
    </div>
  );
}
