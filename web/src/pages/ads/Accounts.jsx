import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge, ConfirmDialog, Field, Modal, Switch, useToast } from '../../components/ui.jsx';
import { Share, slices } from '../../components/ads/charts.jsx';
import { fmt, money, niceDay, Unknown, Val } from '../../components/ads/kit.jsx';
import { useAdmin } from '../../lib/admin.js';
import { api } from '../../lib/api.js';
import { dateTime, timeAgo } from '../../lib/format.js';
import { Block, Loaded, useAds } from './shared.jsx';

function ConnectForm({ login, onDone, onClose }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (work) => { setBusy(true); setError(null); try { await work(); } catch (e) { setError(e.message); } setBusy(false); };
  return (
    <Modal title="Connect Meta ads" onClose={onClose}>
      <div className="stack">
        <div className="alert info">This app only reads. It asks Meta for the permission <b>ads_read</b>, which cannot change, pause or pay for an ad.</div>
        {error && <div className="alert err" role="alert">{error}</div>}
        {login.configured && <div><button className="btn primary" disabled={busy} onClick={() => run(async () => { window.location.href = (await api.post('/ads/connect/login')).url; })}>Continue with Facebook</button>
          <p className="muted small">In your Meta app, this address must be allowed under Facebook Login → Valid OAuth Redirect URIs:<br /><span className="mono">{login.redirect_uri}</span></p></div>}
        <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => onDone(await api.post('/ads/connect/token', { token }))); }}>
          <Field label="Access token of a system user" hint="Stored encrypted. It is never shown again, not even here.">
            <input className="input" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
          </Field>
          <button className="btn primary" disabled={busy || token.trim().length < 20}>{busy ? 'Checking with Meta…' : 'Check and connect'}</button>
        </form>
        <details><summary>Where do I get the token?</summary><ol className="small ads-steps">
          <li>Open Meta Business Settings → Accounts → Ad accounts. The ad account must be in the same business as your system user.</li>
          <li>Users → System users → choose the user → Assign assets → Ad accounts → choose the account and switch on "View performance".</li>
          <li>Press "Generate token", choose your app, and tick only <b>ads_read</b> (and <b>business_management</b> if you want to see business names).</li>
          <li>Paste the token here. Never send it to anyone in a chat.</li>
        </ol></details>
      </div>
    </Modal>
  );
}

export default function Accounts({ filters }) {
  const state = useAds('/accounts', filters, 15000);
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState(false);
  const [leave, setLeave] = useState(null);
  const owner = useAdmin().role === 'owner';
  const toast = useToast();
  useEffect(() => {
    const [good, bad] = [params.get('connected'), params.get('error')];
    if (!good && !bad) return;
    toast(good ? `Connected: ${good} ad account${good === '1' ? '' : 's'}. The first numbers are being fetched.` : `Meta login failed: ${bad}`, good ? 'ok' : 'err');
    setParams((p) => { p.delete('connected'); p.delete('error'); return p; }, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (work, text) => { try { await work(); toast(text); state.reload(); } catch (e) { toast(e.message, 'err'); } };
  return <Loaded state={state}>{(d) => {
    const used = d.accounts.filter((a) => a.metrics.spend > 0);
    const best = (key, dir = 1) => used.filter((a) => a.metrics[key] !== null && (key !== 'net_profit' || a.metrics.known_orders)).sort((a, b) => (b.metrics[key] - a.metrics[key]) * dir)[0];
    const winners = [['Highest spend', best('spend'), 'spend', fmt.rs], ['Most chats', best('conversations'), 'conversations', fmt.num], ['Most profitable', best('net_profit'), 'net_profit', fmt.rs]];
    return (
      <>
        <Block wide title="Meta logins" action={owner ? <button className="btn primary sm" onClick={() => setForm(true)}>+ Connect</button> : <span className="muted small">Only the owner can connect</span>}>
          {d.connections.length ? <ul className="ads-alerts">{d.connections.map((c) => (
            <li key={c.id}><div className="grow"><strong>{c.name || 'Meta user'}</strong> <Badge tone={c.status === 'connected' ? 'good' : 'bad'}>{c.status === 'connected' ? 'Connected' : c.status === 'expired' ? 'Login expired' : 'Error'}</Badge>
              <div className="muted small">{c.accounts} ad account{c.accounts === 1 ? '' : 's'} · {c.method === 'token' ? 'system user token' : 'Facebook login'} {c.token_hint} · {c.token_expires_at ? `valid until ${dateTime(c.token_expires_at)}` : 'does not expire'}</div>
              {c.last_error && <div className="small ads-bad">{c.last_error}</div>}</div>
              {owner && <button className="btn danger sm" onClick={() => setLeave(c)}>Disconnect</button>}</li>
          ))}</ul> : <div className="empty">No Meta login yet.{owner && ' Press "Connect" to start.'}</div>}
        </Block>

        <div className="ads-accounts">{d.accounts.map((a) => (
          <article key={a.id} className={`card ${a.enabled ? '' : 'off'}`}>
            <div className="spread"><div><h2>{a.name || `Account ${a.id}`}</h2><div className="faint small mono">{a.id}</div></div><Badge tone={a.state === 'active' ? 'good' : a.state === 'unknown' ? 'gray' : 'bad'}>{a.state === 'active' ? 'Active' : a.state}</Badge></div>
            <dl className="kv">
              <dt>Business</dt><dd>{a.business_name ? `${a.business_name} (${a.business_id})` : <Unknown why="The login has no permission to see the business, or the account belongs to a person." />}</dd>
              <dt>Currency, time</dt><dd>{a.currency} · {a.timezone || <Unknown />}</dd>
              {a.currency !== 'PKR' && <><dt>Exchange rate</dt><dd>{a.rate ? `1 ${a.currency} = Rs ${a.rate.rate}, set ${dateTime(a.rate.set_at)}` : <Unknown>Not set: left out of all totals</Unknown>}</dd></>}
              <dt>Spent, all time</dt><dd><Val v={a.amount_spent} f={(n) => money(n, a.currency)} /></dd>
              <dt>Spending limit</dt><dd>{a.spend_cap ? `${money(a.spend_cap, a.currency)} · ${money(a.remaining, a.currency)} left` : 'No limit set at Meta'}</dd>
              <dt>Unpaid bill</dt><dd><Val v={a.balance} f={(n) => money(n, a.currency)} /></dd>
              <dt>In this period</dt><dd><strong>{money(a.spend_own, a.currency)}</strong> · {a.metrics.conversations} chats · {a.metrics.confirmed_orders} orders</dd>
              <dt>Running now</dt><dd>{a.active_campaigns} campaign{a.active_campaigns === 1 ? '' : 's'} · {a.ads} ad{a.ads === 1 ? '' : 's'} in total</dd>
              <dt>Numbers since</dt><dd>{a.history_from ? niceDay(a.history_from, true) : 'Not fetched yet'}</dd>
              <dt>Last sync</dt><dd>{a.last_synced_at ? <span title={dateTime(a.last_synced_at)}>{timeAgo(a.last_synced_at)}</span> : 'Never'}{a.connection_id ? '' : ' · login disconnected'}</dd>
            </dl>
            {a.last_error && <div className="alert warn small">{a.last_error}{a.rate_limited_until && new Date(a.rate_limited_until) > new Date() ? ` Next try ${dateTime(a.rate_limited_until)}.` : ''}</div>}
            <div className="row wrap">
              <button className="btn sm" disabled={!a.connection_id || d.syncing} onClick={() => act(() => api.post('/ads/sync', { account: a.id, older: true }), 'Fetching three older months')}>Fetch 3 older months</button>
              {owner && <Switch label="Sync" checked={a.enabled} onChange={(v) => act(() => api.patch(`/ads/accounts/${a.id}`, { enabled: v }), v ? 'Sync is on' : 'Sync is off')} />}
            </div>
          </article>
        ))}</div>

        {used.length > 1 && <Block wide title="Accounts compared" sub="In rupees">
          <div className="ads-winners">{winners.map(([t, a, k, f]) => <div key={t}><span className="muted small">{t}</span><strong>{a ? a.name || a.id : 'Not known yet'}</strong>{a && <span>{f(a.metrics[k])}</span>}</div>)}</div>
          <Share title="Spend by ad account" parts={slices(used.map((a) => ({ name: a.name || a.id, value: a.metrics.spend })), 'value')} f={fmt.rs} />
        </Block>}

        {form && <ConnectForm login={d.login} onClose={() => setForm(false)} onDone={(c) => { setForm(false); toast(`Connected: ${c.accounts.length} ad account${c.accounts.length === 1 ? '' : 's'}. The first numbers are being fetched.`); state.reload(); }} />}
        {leave && <ConfirmDialog danger title={`Disconnect ${leave.name || 'this login'}?`} confirmLabel="Disconnect" onCancel={() => setLeave(null)} onConfirm={() => { act(() => api.del(`/ads/connections/${leave.id}`), 'Disconnected'); setLeave(null); }}>
          <p>The token is deleted here and no new numbers are fetched. Numbers already fetched stay. Your ads at Meta are not touched.</p></ConfirmDialog>}
      </>
    );
  }}</Loaded>;
}
