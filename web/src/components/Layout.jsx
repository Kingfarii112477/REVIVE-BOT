import { Fragment, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Bell, ChevronRight, LayoutGrid, Menu, X } from 'lucide-react';
import { useApi } from '../lib/hooks.js';
import { api } from '../lib/api.js';
import { can, num } from '../lib/format.js';
import { NAV } from '../lib/nav.js';
import { AccountSwitcher, useAccounts } from '../lib/accounts.jsx';
import { Brand } from './Brand.jsx';
import { ThemeToggle } from './ui.jsx';

// Pages whose content belongs to one number or another. Products, settings and marketing are the same for all.
const PER_ACCOUNT = ['/', '/conversations', '/ai-conversations', '/handover', '/orders', '/wholesale', '/customers', '/analytics'];
const ROLE_LABELS = { owner: 'Super Admin', admin: 'Administrator', agent: 'Sales Agent', support: 'Customer Support', inventory: 'Inventory Manager', marketing: 'Marketing Manager' };
// The bar at the bottom of a phone. Everything else is under More.
const TABS = [['/', 'Dashboard'], ['/orders', 'Orders'], ['/products', 'Inventory'], ['/customers', 'Customers']];
const WAITING = [
  { key: 'handovers', to: '/handover', label: 'Waiting for a human' },
  { key: 'attention', to: '/conversations', label: 'Chats that need attention' },
  { key: 'payments', to: '/orders', label: 'Payments to verify' },
  { key: 'leads', to: '/wholesale', label: 'New wholesale leads' },
];

/** The bell: what is waiting right now, each with a link to its page. */
function Waiting({ items }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (e.key ? e.key === 'Escape' : !box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', away);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', away); };
  }, [open]);
  const some = items.some((i) => i.count > 0);
  return (
    <div className="bell" ref={box}>
      <button type="button" className="icon-btn" aria-expanded={open} aria-label={some ? 'What is waiting: open list' : 'Nothing is waiting'} onClick={() => setOpen(!open)}>
        <Bell />{some && <i className="bell-dot" />}
      </button>
      {open && (
        <div className="bell-list card pad0">
          {items.map((i) => (
            <Link key={i.key} to={i.to} onClick={() => setOpen(false)}><span className="grow">{i.label}</span><strong>{num(i.count)}</strong><ChevronRight size={16} /></Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function Layout({ admin, onLogout }) {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const { data } = useApi('/overview', { interval: 20000, deps: [loc.pathname] });
  const { accounts, selected } = useAccounts();
  const broken = accounts.filter((a) => a.configured && a.enabled && ['token_expired', 'blocked', 'error'].includes(a.status));
  const perAccount = PER_ACCOUNT.some((p) => loc.pathname === p || (p !== '/' && loc.pathname.startsWith(`${p}/`)));
  const counts = {
    attention: data?.conversations?.needs_attention,
    handovers: data?.handovers?.active,
    payments: data?.orders?.payment_verification,
    leads: data?.wholesale?.new,
  };
  const visible = NAV.filter((n) => (n.owner ? admin.role === 'owner' : !n.perm || can(admin, ...n.perm)));
  // Drop section titles that have no visible links under them.
  const nav = visible.filter((n, i) => !n.section || (visible[i + 1] && !visible[i + 1].section));
  const linked = (to) => visible.find((n) => n.to === to);
  const tabs = TABS.filter(([to]) => linked(to));
  const inTab = (to) => (to === '/' ? loc.pathname === '/' : loc.pathname === to || loc.pathname.startsWith(`${to}/`));
  const tabOn = tabs.findIndex(([to]) => inTab(to));
  const waiting = data ? WAITING.filter((w) => linked(w.to)).map((w) => ({ ...w, count: Number(counts[w.key]) || 0 })) : [];
  useEffect(() => {
    if (!open) return undefined;
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open]);
  const logout = async () => {
    await api.post('/auth/logout').catch(() => {});
    onLogout();
  };
  return (
    <div className="app">
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <aside id="menu" className={`sidebar ${open ? 'open' : ''}`} onClick={() => setOpen(false)}>
        <button type="button" className="icon-btn menu-close" aria-label="Close menu"><X /></button>
        <Brand />
        <nav className="nav" aria-label="All pages">
          {nav.map((n, i) =>
            n.section ? (
              <div key={i} className="nav-section">{n.section}</div>
            ) : (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive || n.also?.some((p) => loc.pathname.startsWith(p)) ? 'active' : '')}>
                <n.icon className="nav-icon" aria-hidden="true" />
                {n.label}
                {n.badge && Number(counts[n.badge]) > 0 && <span className="count">{counts[n.badge]}</span>}
              </NavLink>
            ),
          )}
        </nav>
        <div className="sidebar-foot">
          <div className="ellipsis">{admin.name && admin.name !== 'Admin' ? `${admin.name} · ` : ''}{admin.email}</div>
          <div className="faint small">{ROLE_LABELS[admin.role] || admin.role}</div>
          <div className="row" style={{ marginTop: 6, justifyContent: 'space-between' }}>
            <button className="btn ghost sm" style={{ paddingLeft: 0 }} onClick={logout}>Sign out</button>
            <ThemeToggle />
          </div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button type="button" className="icon-btn" onClick={() => setOpen(true)} aria-label="Open menu" aria-controls="menu" aria-expanded={open}><Menu /></button>
          <Brand />
          <div className="row">
            {waiting.length > 0 && <Waiting items={waiting} />}
            <ThemeToggle className="icon-btn" compact />
          </div>
        </header>
        <main className="content">
          {broken.length > 0 && loc.pathname !== '/settings/whatsapp' && (
            <div className="alert err" style={{ marginBottom: 14 }}>{broken.map((a) => `${a.name}: ${a.status === 'blocked' ? 'Meta is refusing requests, so replies may not arrive' : 'messages cannot be sent right now'}`).join(' · ')}. {can(admin, 'ai_settings') && <NavLink to="/settings/whatsapp"><u>See the reason →</u></NavLink>}</div>
          )}
          {perAccount && loc.pathname !== '/' && <AccountSwitcher />}
          {/* A new account starts with empty pages, so no list of the previous one is left on screen. */}
          <Fragment key={perAccount ? selected || 'all' : 'shared'}><Outlet /></Fragment>
        </main>
      </div>
      <nav className="tabbar" aria-label="Main pages" style={{ '--tabs': tabs.length + 1, '--tab': tabOn < 0 ? tabs.length : tabOn }}>
        {tabs.map(([to, label]) => {
          const Icon = linked(to).icon;
          return <Link key={to} to={to} className={inTab(to) ? 'active' : ''} aria-current={inTab(to) ? 'page' : undefined}><Icon aria-hidden="true" /><span>{label}</span></Link>;
        })}
        <button type="button" className={tabOn < 0 ? 'active' : ''} onClick={() => setOpen(true)} aria-controls="menu" aria-expanded={open}><LayoutGrid aria-hidden="true" /><span>More</span></button>
        <i className="tab-pill" aria-hidden="true" />
      </nav>
    </div>
  );
}
