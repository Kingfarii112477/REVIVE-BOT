import { useState } from 'react';
import { api } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { dateTime } from '../lib/format.js';
import { Empty, ErrorBox, Modal, Spinner, useToast } from './ui.jsx';

const label = (k) => k.replace(/_/g, ' ');
const show = (v) => (typeof v === 'string' ? v || '(empty)' : JSON.stringify(v));

/** Earlier versions of the shared configuration, with what would change when one is brought back. */
export function ConfigHistory({ onClose }) {
  const toast = useToast();
  const { data, error } = useApi('/settings/versions');
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const restore = async (id) => {
    if (!window.confirm(`Bring back version ${id}? It applies to all WhatsApp accounts at once. You can undo it from this list.`)) return;
    setBusy(true);
    try {
      const r = await api.post(`/settings/versions/${id}/restore`);
      toast(`Restored: ${r.restored.map(label).join(', ')}`);
      window.location.reload();
    } catch (e) {
      toast(e.message, 'err');
      setBusy(false);
    }
  };
  return (
    <Modal title="Change history" wide onClose={onClose}>
      <p className="muted small" style={{ marginTop: 0 }}>AI, automation and voice settings are shared by all WhatsApp accounts. Payment details are not part of this history and are never changed by a restore.</p>
      <ErrorBox error={error} />
      {!data ? !error && <Spinner /> : !data.length ? <Empty icon="🕓">No changes yet. Every save from now on appears here.</Empty> : data.map((v, i) => (
        <div key={v.id} className="card" style={{ marginBottom: 8, padding: 12 }}>
          <div className="spread">
            <div className="grow">
              <strong>Version {v.id}</strong>{i === 0 && <span className="faint small"> · current</span>}
              <div className="small muted">{(v.changed_keys || []).map(label).join(', ') || v.note || 'Starting point'}</div>
              <div className="faint small">{dateTime(v.created_at)}{v.changed_by_name ? ` · ${v.changed_by_name}` : ''}{v.note && v.changed_keys?.length ? ` · ${v.note}` : ''}</div>
            </div>
            {i > 0 && <button className="btn sm" onClick={() => setOpen(open === v.id ? null : v.id)}>{open === v.id ? 'Close' : 'Compare'}</button>}
          </div>
          {open === v.id && <Diff id={v.id} busy={busy} onRestore={() => restore(v.id)} />}
        </div>
      ))}
    </Modal>
  );
}

function Diff({ id, busy, onRestore }) {
  const { data, error } = useApi(`/settings/versions/${id}`);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner />;
  if (!data.length) return <p className="small muted">Same as the current settings.</p>;
  return (
    <div className="stack" style={{ marginTop: 10 }}>
      {data.map((d) => (
        <div key={d.key}><strong className="small">{label(d.key)}</strong>
          <div className="diff"><div><span className="faint small">Now</span><pre>{show(d.now)}</pre></div><div><span className="faint small">Version {id}</span><pre>{show(d.then)}</pre></div></div>
        </div>
      ))}
      <div><button className="btn primary" disabled={busy} onClick={onRestore}>Bring back version {id}</button></div>
    </div>
  );
}
