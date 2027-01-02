import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useCan } from '../../lib/admin.js';
import { dateTime, num, phone, pkr, timeAgo } from '../../lib/format.js';
import { useApi } from '../../lib/hooks.js';
import { Badge, Empty, ErrorBox, Field, Modal, Skeleton, Stat, Switch } from '../ui.jsx';
import { useRun } from './useRun.js';

const CODE = { open: ['blue', 'Open'], used: ['good', 'Used'], cancelled: ['gray', 'Cancelled'] };

/** REVIVE Club: rewards, the codes customers took, and the members. Points come from delivered orders only. */
export function Club() {
  const { data, error, reload } = useApi('/shop-manage/club');
  const { data: features } = useApi('/shop-manage/features');
  const money = useCan('pricing');
  const [editing, setEditing] = useState(null);
  const [member, setMember] = useState(null);
  const [find, setFind] = useState('');
  const run = useRun(reload);
  if (!data) return error ? <ErrorBox error={error} /> : <Skeleton rows={6} />;
  const open = data.redemptions.filter((r) => r.status === 'open' && !r.ended);
  const q = find.trim().toLowerCase();
  const codes = data.redemptions.filter((r) => !q || `${r.code} ${r.name || ''} ${r.wa_id}`.toLowerCase().includes(q));
  const close = (r, action, done) => run(() => api.post(`/shop-manage/redemptions/${r.id}`, { action }), done);
  return (
    <div className="stack">
      <div><h2>REVIVE Club</h2><p className="faint small">Points are added by the server when an order is delivered and taken back when the pair comes back.</p></div>
      {features && !features.club && <div className="alert info">The club is off. Customers see no points yet. Set its values under <Link to="/shop-admin/features"><u>Features</u></Link>, then switch it on.</div>}
      <div className="grid stats">
        <Stat label="Members" value={num(data.members)} sub="Logged in with WhatsApp at least once" />
        <Stat label="Open codes" value={num(open.length)} sub={`${pkr(open.reduce((n, r) => n + r.discount, 0))} in discounts`} />
      </div>

      <section className="card stack">
        <div className="spread wrap"><h2>Rewards</h2>{money && <button className="btn primary" onClick={() => setEditing({ title: '', detail: '', points: 100, discount: 0, active: true })}>+ New reward</button>}</div>
        {!data.rewards.length && <p className="muted small">No reward yet. Without one, customers only collect points.</p>}
        {data.rewards.map((r) => (
          <div key={r.id} className="spread wrap">
            <div><strong>{r.title}</strong><div className="small muted">{num(r.points)} points{r.discount ? `, ${pkr(r.discount)} off one order` : ''}</div>{r.detail && <div className="faint small">{r.detail}</div>}</div>
            <div className="row">{!r.active && <Badge tone="gray" plain>Off</Badge>}{money && <button className="btn sm" onClick={() => setEditing(r)}>Edit</button>}</div>
          </div>
        ))}
        {!money && <p className="faint small">Changing rewards needs the permission for prices.</p>}
      </section>

      <section className="card stack">
        <div className="spread wrap"><div><h2>Codes</h2><p className="faint small">A customer gives you a code: look it up, check that it is open, give the discount on the order, then press “Used”.</p></div>
          <input className="input" type="search" aria-label="Find a code, name or number" placeholder="Code, name or number" value={find} onChange={(e) => setFind(e.target.value)} style={{ maxWidth: 240 }} /></div>
        {!codes.length && <p className="muted small">{q ? 'No code fits. Do not give a discount without an open code.' : 'No code yet.'}</p>}
        {codes.slice(0, 50).map((r) => {
          const [tone, label] = r.status === 'open' && r.ended ? ['gray', 'Too old'] : CODE[r.status];
          return (
            <div key={r.id} className="spread wrap">
              <div><strong className="mono">{r.code}</strong> <Badge tone={tone} plain>{label}</Badge><div className="small">{r.title}{r.discount ? `, ${pkr(r.discount)} off` : ''}</div>
                <div className="faint small">{r.name || 'No name'}, {phone(r.wa_id)}, {r.status === 'open' ? `${r.ended ? 'ended' : 'ends'} ${dateTime(r.expires_at)}` : `closed by ${r.closed_by || 'the system'} ${timeAgo(r.closed_at)}`}</div></div>
              {r.status === 'open' && <div className="row">{!r.ended && <button className="btn sm primary" onClick={() => close(r, 'used', 'Marked as used')}>Used</button>}<button className="btn sm" onClick={() => close(r, 'cancelled', 'Cancelled. The customer has the points back.')}>Cancel, points back</button></div>}
            </div>
          );
        })}
      </section>

      <section className="card stack">
        <h2>Members</h2>
        {!data.people.length ? <Empty icon="👑">No member yet. Customers join when they log in with WhatsApp in the shop.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Member</th><th className="right">Points</th><th className="right">Collected in all</th><th className="right">Friends</th><th>Since</th><th /></tr></thead>
            <tbody>{data.people.map((m) => (
              <tr key={m.id}><td><strong>{m.name || 'No name'}</strong> {m.blocked && <Badge tone="warn">Blocked</Badge>}<div className="faint small">{phone(m.wa_id)}</div></td><td className="right">{num(m.points)}</td><td className="right">{num(m.earned)}</td><td className="right">{num(m.friends)}</td><td className="nowrap">{timeAgo(m.created_at)}</td>
                <td className="right">{money && <button className="btn sm" onClick={() => setMember(m)}>Change</button>}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      {editing && <RewardForm reward={editing} onClose={() => setEditing(null)} onSave={async (r) => {
        if (await run(() => (r.id ? api.put(`/shop-manage/rewards/${r.id}`, r) : api.post('/shop-manage/rewards', r)), 'Reward saved')) setEditing(null);
      }} />}
      {member && <MemberForm member={member} onClose={() => setMember(null)} onSave={async (patch, done) => { if (await run(() => api.patch(`/shop-manage/members/${member.id}`, patch), done)) setMember(null); }} />}
    </div>
  );
}

function RewardForm({ reward, onClose, onSave }) {
  const [r, setR] = useState(reward);
  const set = (k) => (e) => setR({ ...r, [k]: e.target.type === 'number' ? Number(e.target.value) : e.target.value });
  const save = (e) => { e.preventDefault(); onSave({ ...(r.id ? { id: r.id } : {}), title: r.title, detail: r.detail || null, points: r.points, discount: r.discount, active: r.active }); };
  return (
    <Modal title={r.id ? 'Edit reward' : 'New reward'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <Field label="Name"><input className="input" required minLength={2} maxLength={80} value={r.title} onChange={set('title')} placeholder="PKR 300 off" /></Field>
        <Field label="What the customer gets" hint="Shown under the name"><input className="input" maxLength={300} value={r.detail || ''} onChange={set('detail')} /></Field>
        <div className="grid two">
          <Field label="Points it costs"><input className="input" type="number" min={1} max={1000000} required value={r.points} onChange={set('points')} /></Field>
          <Field label="Discount in PKR" hint="0 for a gift"><input className="input" type="number" min={0} max={1000000} required value={r.discount} onChange={set('discount')} /></Field>
        </div>
        <Switch checked={r.active} onChange={(active) => setR({ ...r, active })} label="Customers can take it" />
        <div className="row"><button className="btn primary">Save</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}

function MemberForm({ member, onClose, onSave }) {
  const [points, setPoints] = useState('');
  const [note, setNote] = useState('');
  return (
    <Modal title={member.name || phone(member.wa_id)} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); onSave({ points: Number(points), note }, 'Points changed'); }}>
        <p className="small muted">{num(member.points)} points now. What you change here stays in the history with your name.</p>
        <Field label="Points to add" hint="Minus takes points away, for example -50"><input className="input" type="number" min={-100000} max={100000} required value={points} onChange={(e) => setPoints(e.target.value)} /></Field>
        <Field label="Why" hint="The customer sees this"><input className="input" required maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="row wrap"><button className="btn primary" disabled={!Number(points) || !note.trim()}>Change points</button>
          <button type="button" className="btn danger" onClick={() => onSave({ blocked: !member.blocked }, member.blocked ? 'The member can log in again' : 'Blocked and logged out')}>{member.blocked ? 'Unblock' : 'Block this member'}</button></div>
      </form>
    </Modal>
  );
}
