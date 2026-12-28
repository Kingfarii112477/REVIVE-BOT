import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, qs } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { Badge, ConfirmDialog, Empty, ErrorBox, PageHead, Segmented, Skeleton, Stat, Switch, useToast } from '../components/ui.jsx';

const PLATFORM = { facebook: { label: 'Facebook Page', icon: 'ⓕ' }, instagram: { label: 'Instagram', icon: '◎' } };
const STATUS = {
  pending: { tone: 'gray', label: 'waiting' },
  imported: { tone: 'good', label: 'draft made' },
  merged: { tone: 'violet', label: 'same as another post' },
  skipped: { tone: 'gray', label: 'skipped' },
  failed: { tone: 'bad', label: 'failed' },
};
const FILTERS = [
  { value: '', label: 'All' }, { value: 'imported', label: 'Drafts made' }, { value: 'pending', label: 'Waiting' },
  { value: 'skipped', label: 'Skipped' }, { value: 'failed', label: 'Failed' },
];

export default function SocialMedia() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState('');
  const [removing, setRemoving] = useState(null);
  const { data: st, error, reload } = useApi('/social/status');
  const { data: posts, reload: reloadPosts } = useApi(`/social/posts${qs({ status: filter })}`, { deps: [filter] });

  useEffect(() => {
    if (params.get('connected')) toast(`Connected: ${params.get('connected')}`);
    if (params.get('error')) toast(`Facebook connection failed: ${params.get('error')}`, 'err');
    if (params.get('connected') || params.get('error')) setParams({}, { replace: true });
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => { reload(); reloadPosts(); };
  const connect = async () => {
    setBusy('connect');
    try {
      const r = await api.post('/social/connect');
      window.location.assign(r.url);
    } catch (e) {
      toast(e.message, 'err');
      setBusy('');
    }
  };
  const sync = async () => {
    setBusy('sync');
    try {
      const r = await api.post('/social/sync');
      toast(`${r.fetched || 0} new post(s) found · ${r.imported || 0} draft(s) made${r.pending ? ` · ${r.pending} still waiting (they continue every 30 minutes)` : ''}`);
      refresh();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };
  const toggle = async (a, enabled) => {
    try {
      await api.patch(`/social/accounts/${a.id}`, { enabled });
      reload();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  const retry = async (p) => {
    try {
      await api.post(`/social/posts/${p.id}/retry`);
      toast('It will be tried again in the next sync');
      refresh();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  const disconnect = async () => {
    setBusy('remove');
    try {
      await api.del(`/social/accounts/${removing.id}`);
      toast('Disconnected');
      setRemoving(null);
      refresh();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy('');
    }
  };

  const accounts = st?.accounts || [];
  return (
    <>
      <PageHead title="Social media import" sub="Connect your Facebook Page and Instagram. Photos and videos of new posts are saved to your media library and the AI turns each post into a draft product for you to check.">
        {accounts.length > 0 && <button className="btn" disabled={!!busy} onClick={sync}>{busy === 'sync' ? 'Syncing…' : '⟳ Sync now'}</button>}
        <button className="btn primary" disabled={!!busy || (st && !st.configured)} onClick={connect}>
          {busy === 'connect' ? 'Opening Facebook…' : accounts.length ? 'Connect again / add a Page' : 'Connect Facebook & Instagram'}
        </button>
      </PageHead>
      <ErrorBox error={error} />
      {!st ? <Skeleton rows={4} /> : (
        <div className="stack">
          {!st.configured && (
            <div className="alert warn">
              Add <strong>{st.missing.join(' and ')}</strong> in Netlify → Environment variables, then redeploy.
              In your Meta app (Facebook Login → Settings) add this Valid OAuth Redirect URI: <code>{st.redirect_uri}</code>
            </div>
          )}

          <div className="grid stats">
            <Stat label="Drafts to check" value={st.counts.drafts} sub={<Link to="/products/drafts">Open drafts →</Link>} />
            <Stat label="Posts imported" value={st.counts.imported} sub={st.counts.merged ? `${st.counts.merged} cross-posts joined` : 'one draft per post'} />
            <Stat label="Waiting" value={st.counts.pending} sub="a few every 30 minutes" />
            <Stat label="Skipped" value={st.counts.skipped} sub="no footwear found" />
          </div>

          <div className="card">
            <h3>Connected accounts</h3>
            {accounts.length === 0 ? (
              <Empty icon="📲">Nothing connected yet. Press <strong>Connect Facebook & Instagram</strong> and allow access to your Page.
                <br /><span className="small muted">Instagram must be a Business or Creator account linked to your Facebook Page.</span></Empty>
            ) : (
              <div className="stack">
                {accounts.map((a) => (
                  <div key={a.id} className="spread wrap" style={{ gap: 8, borderBottom: '1px solid var(--line)', paddingBottom: 8 }}>
                    <div>
                      <strong>{PLATFORM[a.platform].icon} {a.username ? `@${a.username}` : a.name}</strong>
                      <span className="faint small"> · {PLATFORM[a.platform].label}</span>
                      <div className="faint small">
                        {a.posts} post(s){a.pending ? `, ${a.pending} waiting` : ''} · posts from {new Date(a.import_since).toLocaleDateString()}
                        {a.last_synced_at ? ` · checked ${new Date(a.last_synced_at).toLocaleString()}` : ' · not checked yet'}
                      </div>
                      {a.last_error && <div className="small" style={{ color: 'var(--bad)' }}>{a.last_error}</div>}
                    </div>
                    <div className="row" style={{ gap: 8 }}>
                      <Switch checked={a.enabled} onChange={(v) => toggle(a, v)} label={a.enabled ? 'Importing' : 'Paused'} />
                      <button className="btn sm ghost" onClick={() => setRemoving(a)}>Disconnect</button>
                    </div>
                  </div>
                ))}
                <p className="muted small">
                  With the first connection, posts of the last {st.backfill_days} days are imported, then every new post.
                  The same post on Facebook and Instagram becomes one draft. Posts without shoes are skipped.
                </p>
              </div>
            )}
          </div>

          <div className="card">
            <div className="spread wrap"><h3>Imported posts</h3><Segmented size="sm" value={filter} onChange={setFilter} options={FILTERS} /></div>
            {!posts ? <Skeleton rows={3} /> : posts.length === 0 ? <Empty icon="🗂️">No posts here.</Empty> : (
              <div className="stack" style={{ gap: 0 }}>
                {posts.map((p) => (
                  <div key={p.id} style={{ borderBottom: '1px solid var(--line)', padding: '10px 0' }}>
                    <div className="spread wrap" style={{ gap: 6 }}>
                      <span className="small faint">{PLATFORM[p.platform]?.icon} {p.username ? `@${p.username}` : p.account_name} · {p.media_count} file(s)
                        {p.posted_at ? ` · ${new Date(p.posted_at).toLocaleDateString()}` : ''}</span>
                      <Badge tone={STATUS[p.status].tone} plain>{STATUS[p.status].label}</Badge>
                    </div>
                    <div className="small" style={{ margin: '4px 0', overflowWrap: 'anywhere' }}>{p.caption ? p.caption.slice(0, 160) : <span className="faint">no caption</span>}</div>
                    {p.error && <div className="faint small">{p.error}</div>}
                    <div className="row wrap small" style={{ gap: 12 }}>
                      {p.product_id && <Link to={`/products${p.is_draft ? '/drafts' : ''}?edit=${p.product_id}`}>👟 {p.product_name}{p.is_draft ? ' (draft)' : ''}</Link>}
                      {p.permalink && <a href={p.permalink} target="_blank" rel="noreferrer">open post ↗</a>}
                      {['skipped', 'failed'].includes(p.status) && <button className="btn ghost sm" onClick={() => retry(p)}>Try again</button>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {removing && (
        <ConfirmDialog title={`Disconnect ${removing.username ? `@${removing.username}` : removing.name}?`} busy={busy === 'remove'} confirmLabel="Disconnect"
          onCancel={() => setRemoving(null)} onConfirm={disconnect}>
          <p>New posts are no longer imported and the stored access is deleted. Drafts and saved photos stay.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
