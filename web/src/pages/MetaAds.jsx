import { useEffect, useState } from 'react';
import { NavLink, useParams } from 'react-router-dom';
import { PageHead, useToast } from '../components/ui.jsx';
import { niceRange, PERIODS, today, useFilters, useKeep } from '../components/ads/kit.jsx';
import { api } from '../lib/api.js';
import { dateTime, timeAgo } from '../lib/format.js';
import { useApi } from '../lib/hooks.js';
import Accounts from './ads/Accounts.jsx';
import { AdsSettings, Budget, Leads, Numbers, Profit } from './ads/Business.jsx';
import { Director, Memory, ReportPage, Reports } from './ads/Director.jsx';
import Overview from './ads/Overview.jsx';
import { Ads, AdSets, Campaigns, CreativeLab, Detail } from './ads/Tracker.jsx';

/** Page key -> title, one line of explanation, the tabs it belongs to, and whether the period matters. */
const TRACK = ['campaigns', 'ad-sets', 'ads', 'creatives'];
const PEOPLE = ['numbers', 'leads'];
const MONEY = ['profit', 'budget'];
const BRAIN = ['director', 'memory', 'reports'];
const PAGES = {
  overview: { title: 'Meta ads', sub: 'Every rupee you spend, and what came back.', view: Overview },
  accounts: { title: 'Meta accounts', sub: 'Your ad accounts, their limits and bills.', view: Accounts },
  campaigns: { title: 'Campaigns', tab: 'Campaigns', group: TRACK, view: Campaigns },
  'ad-sets': { title: 'Ad sets', tab: 'Ad sets', group: TRACK, view: AdSets },
  ads: { title: 'Individual ads', tab: 'Ads', group: TRACK, view: Ads },
  creatives: { title: 'Creative lab', tab: 'Creative lab', group: TRACK, view: CreativeLab },
  numbers: { title: 'WhatsApp numbers', tab: 'Numbers', group: PEOPLE, view: Numbers },
  leads: { title: 'Leads & conversions', tab: 'Leads', group: PEOPLE, view: Leads },
  profit: { title: 'Sales & profit', tab: 'Sales & profit', group: MONEY, view: Profit },
  budget: { title: 'Budget & expenses', tab: 'Budget & expenses', group: MONEY, view: Budget },
  director: { title: 'AI marketing director', tab: 'Director', group: BRAIN, view: Director },
  memory: { title: 'Learning memory', tab: 'Memory', group: BRAIN, view: Memory, plain: true },
  reports: { title: 'Reports', tab: 'Reports', group: BRAIN, view: Reports },
  settings: { title: 'Ads settings', sub: 'Budgets, warnings and exchange rates.', view: AdsSettings, plain: true },
};

function SyncState({ accounts, syncing, reload }) {
  const toast = useToast();
  const [asked, setAsked] = useState(false);
  useEffect(() => { if (!syncing) setAsked(false); }, [syncing]);
  const times = accounts.filter((a) => a.enabled && a.connection_id).map((a) => a.last_synced_at);
  if (!times.length) return null;
  const oldest = times.includes(null) ? null : times.sort()[0];
  const failing = accounts.some((a) => a.enabled && (a.last_error || a.connection_status === 'expired'));
  const busy = syncing || asked;
  const start = async () => {
    setAsked(true);
    try { await api.post('/ads/sync', {}); toast('Fetching the newest numbers from Meta'); setTimeout(reload, 1500); } catch (e) { toast(e.message, 'err'); setAsked(false); }
  };
  return (
    <div className="ads-sync small">
      <span className={`dot ${busy ? 'busy' : failing ? 'bad' : 'good'}`} aria-hidden="true" />
      <span title={oldest ? dateTime(oldest) : ''}>{busy ? 'Fetching from Meta…' : failing ? `Sync problem · numbers from ${oldest ? timeAgo(oldest) : 'before'}` : oldest ? `Meta numbers from ${timeAgo(oldest)}` : 'Waiting for the first numbers'}</span>
      <button className="btn sm" disabled={busy} onClick={start}>Refresh</button>
    </div>
  );
}

function FilterBar({ filters, accounts }) {
  const { period, from, to, account, model, set } = filters;
  return (
    <div className="ads-filters" role="group" aria-label="Filters">
      <select className="select" aria-label="Period" value={period} onChange={(e) => (e.target.value === 'custom' ? set({ period: 'custom', from, to }) : set({ period: e.target.value, from: null, to: null }))}>
        {Object.entries(PERIODS).map(([k, [text]]) => <option key={k} value={k}>{text}</option>)}<option value="custom">Choose dates</option>
      </select>
      {period === 'custom' ? <><input className="input" type="date" aria-label="From" max={to} value={from} onChange={(e) => e.target.value && set({ from: e.target.value })} /><input className="input" type="date" aria-label="To" min={from} max={today()} value={to} onChange={(e) => e.target.value && set({ to: e.target.value })} /></> : <span className="muted small nowrap">{niceRange(from, to)}</span>}
      {accounts.length > 1 && <select className="select" aria-label="Ad account" value={account} onChange={(e) => set({ account: e.target.value === 'all' ? null : e.target.value })}><option value="all">All ad accounts</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name || a.id} ({a.currency})</option>)}</select>}
      <select className="select" aria-label="Which ad gets the order" title="When a customer tapped several ads before ordering" value={model} onChange={(e) => set({ model: e.target.value === 'last' ? null : e.target.value })}><option value="last">Credit: last ad</option><option value="first">Credit: first ad</option></select>
    </div>
  );
}

export default function MetaAds() {
  const { page = 'overview', id } = useParams();
  const key = PAGES[page] ? page : 'overview';
  const p = PAGES[key];
  const filters = useFilters();
  const keep = useKeep();
  const known = useApi('/ads/accounts', { interval: 20000 });
  const accounts = known.data?.accounts || [];
  const report = key === 'reports' && id;
  const View = p.view;
  useEffect(() => { window.scrollTo(0, 0); }, [key, id]);
  return (
    <div className="ads">
      {!id && <PageHead title={p.title} sub={p.sub}><SyncState accounts={accounts} syncing={known.data?.syncing} reload={known.reload} /></PageHead>}
      {p.group && !id && <nav className="ads-tabs" aria-label={p.title}>{p.group.map((g) => <NavLink key={g} to={keep(`/ads/${g}`)}>{PAGES[g].tab}</NavLink>)}</nav>}
      {!p.plain && !report && <FilterBar filters={filters} accounts={accounts} />}
      {report ? <ReportPage id={id} /> : id && ['campaigns', 'ad-sets', 'ads'].includes(key) ? <Detail key={`${key}${id}`} kind={key} id={id} filters={filters} /> : <View filters={filters} />}
    </div>
  );
}
