import { useState } from 'react';
import { api } from '../lib/api.js';
import { AccountBadge, AccountPicker } from '../lib/accounts.jsx';
import { useApi } from '../lib/hooks.js';
import { dateTime } from '../lib/format.js';
import { Badge, Empty, ErrorBox, Field, Modal, PageHead, Segmented, Spinner, useToast } from '../components/ui.jsx';

const SHORT = {
  ads: 'Meta ads & profit', marketing: 'Marketing', inventory: 'Inventory', pricing: 'Pricing', shop: 'Online shop', customers: 'Chats & customers', orders: 'Orders', approve_payments: 'Approve payments',
  dispatch: 'Dispatch', payment_settings: 'Payment settings', voice_settings: 'Voice settings', ai_settings: 'AI & WhatsApp settings', analytics: 'Analytics',
};

export default function Team() {
  const { data, error, reload } = useApi('/team');
  const [edit, setEdit] = useState(null);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner />;
  return (
    <>
      <PageHead title="Team & permissions" sub="Give each person only what they need. Only you (the owner) can change payment details unless you allow it.">
        <button className="btn primary" onClick={() => setEdit({})}>Add team member</button>
      </PageHead>
      <div className="card pad0">
        {data.members.length <= 1 ? <Empty icon="👥">Only you so far. Add a team member to share the work.</Empty> : null}
        <div className="table-wrap"><table>
          <thead><tr><th>Member</th><th>Role</th><th>WhatsApp accounts</th><th>Permissions</th><th>Last sign-in</th><th /></tr></thead>
          <tbody>{data.members.map((m) => (
            <tr key={m.id}>
              <td><strong>{m.name || m.email}</strong><div className="faint small">{m.email}</div></td>
              <td>{m.role === 'owner' ? <Badge tone="violet">{data.roles.owner}</Badge> : <Badge tone={m.role === 'admin' ? 'blue' : 'gray'}>{data.roles[m.role] || m.role}</Badge>}{!m.active && <> <Badge tone="bad">Disabled</Badge></>}</td>
              <td>{m.account_ids ? <div className="row wrap">{m.account_ids.map((a) => <AccountBadge key={a} id={a} full />)}</div> : <span className="small">All</span>}</td>
              <td className="small">{m.role === 'owner' ? 'Everything' : m.permissions.map((p) => SHORT[p] || p).join(', ')}</td>
              <td className="faint small nowrap">{m.last_login_at ? dateTime(m.last_login_at) : 'never'}</td>
              <td className="right">{m.role !== 'owner' && <button className="btn sm" onClick={() => setEdit(m)}>Edit</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </div>
      {edit && <MemberModal member={edit} all={data.permissions} roles={data.roles} presets={data.role_defaults} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function MemberModal({ member, all, roles, presets, onClose, onSaved }) {
  const toast = useToast();
  const isNew = !member.id;
  const [f, setF] = useState({
    name: member.name || '', email: member.email || '', role: member.role || 'agent', permissions: member.permissions || presets.agent, account_ids: member.account_ids || null,
    password: '', active: member.active ?? true,
  });
  const [busy, setBusy] = useState(false);
  const toggle = (p) => setF({ ...f, permissions: f.permissions.includes(p) ? f.permissions.filter((x) => x !== p) : [...f.permissions, p] });
  const save = async (extra = {}) => {
    setBusy(true);
    try {
      if (isNew) {
        await api.post('/team', { name: f.name, email: f.email, role: f.role, permissions: f.permissions, account_ids: f.account_ids, password: f.password });
        toast(`${f.name} added. Share the password with them privately.`);
      } else {
        const body = { name: f.name, role: f.role, permissions: f.permissions, account_ids: f.account_ids, ...extra };
        if (f.password) body.password = f.password;
        await api.patch(`/team/${member.id}`, body);
        toast(extra.active === false ? `${f.name} can no longer sign in` : extra.active ? `${f.name} can sign in again` : 'Saved');
      }
      onSaved();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const valid = f.name.trim().length >= 2 && f.permissions.length > 0 && (!f.account_ids || f.account_ids.length > 0) && (isNew ? /\S+@\S+\.\S+/.test(f.email) && f.password.length >= 10 : !f.password || f.password.length >= 10);
  return (
    <Modal title={isNew ? 'Add team member' : `Edit ${member.name || member.email}`} onClose={onClose}
      footer={<>
        {!isNew && (member.active
          ? <button className="btn danger" disabled={busy} onClick={() => window.confirm(`Disable ${member.email}? They are signed out at once.`) && save({ active: false })} style={{ marginRight: 'auto' }}>Disable account</button>
          : <button className="btn" disabled={busy} onClick={() => save({ active: true })} style={{ marginRight: 'auto' }}>Enable account</button>)}
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" disabled={!valid || busy} onClick={() => save()}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      <div className="stack">
        <div className="form-grid">
          <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Email (sign-in)"><input className="input" type="email" disabled={!isNew} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        </div>
        <Field label="Role" hint="A starting set of permissions; adjust below.">
          <select className="select" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value, permissions: presets[e.target.value] })}>
            {Object.entries(roles).filter(([r]) => r !== 'owner').map(([r, l]) => <option key={r} value={r}>{l}</option>)}
          </select>
        </Field>
        <Field label="WhatsApp accounts" hint="Chats, customers and orders of other accounts stay hidden. Products and stock are shared by everyone.">
          <Segmented value={Boolean(f.account_ids)} onChange={(some) => setF({ ...f, account_ids: some ? [] : null })} options={[{ value: false, label: 'All accounts' }, { value: true, label: 'Only selected' }]} />
          {f.account_ids && <div style={{ marginTop: 8 }}><AccountPicker value={f.account_ids} onChange={(account_ids) => setF({ ...f, account_ids })} /></div>}
        </Field>
        <Field label="Permissions">
          <div className="perm-grid">
            {Object.entries(all).map(([p, desc]) => (
              <label key={p} className="check-row">
                <input type="checkbox" checked={f.permissions.includes(p)} onChange={() => toggle(p)} />
                <span><strong>{SHORT[p] || p}</strong><div className="faint small">{desc}</div></span>
              </label>
            ))}
          </div>
        </Field>
        {f.permissions.includes('payment_settings') && <div className="alert warn">This person will be able to change the account customers pay into. Give this only to someone you fully trust.</div>}
        <Field label={isNew ? 'Password (at least 10 characters)' : 'New password (leave empty to keep)'}>
          <input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}
