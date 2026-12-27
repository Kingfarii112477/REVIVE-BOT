import { Fragment, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useApi } from '../lib/hooks.js';
import { api } from '../lib/api.js';
import { can } from '../lib/format.js';
import { AccountSwitcher, useAccounts } from '../lib/accounts.jsx';
import { ThemeToggle } from './ui.jsx';

// `perm`: shown when the member has any of these permissions (the server enforces them too). `owner`: owner only.
const NAV = [
  { section: 'Sales' },
  { to: '/', label: 'Dashboard', icon: '◎', end: true },
  { to: '/conversations', label: 'WhatsApp conversations', icon: '💬', badge: 'attention', perm: ['customers'] },
  { to: '/ai-conversations', label: 'AI conversations', icon: '🤖', perm: ['customers'] },
  { to: '/handover', label: 'Human takeover', icon: '👤', badge: 'handovers', perm: ['customers'] },
  { to: '/orders', label: 'Orders & payments', icon: '🧾', badge: 'payments', perm: ['orders', 'approve_payments', 'dispatch'] },
  { to: '/wholesale', label: 'Wholesale leads', icon: '📦', badge: 'leads', perm: ['customers'] },
  { section: 'Inventory' },
  { to: '/products', label: 'Inventory', icon: '👟', end: true },
  { to: '/products/retail', label: 'Retail inventory', icon: '🛍️' },
  { to: '/products/wholesale', label: 'Wholesale inventory', icon: '🏬' },
  { to: '/inventory/import', label: 'Bulk CSV import', icon: '⬆', perm: ['inventory'] },
  { to: '/media', label: 'Product media library', icon: '🖼️', perm: ['inventory'] },
  { to: '/social', label: 'Social media import', icon: '📲', perm: ['inventory'] },
  { to: '/stock', label: 'Stock history', icon: '🔁', perm: ['inventory', 'analytics', 'orders'] },
  { section: 'AI studio', perm: ['inventory', 'marketing'] },
  { to: '/ai/analyzer', label: 'AI image analyzer', icon: '📸', perm: ['inventory'] },
  { to: '/marketing', label: 'Marketing agent', icon: '✍️', perm: ['inventory', 'marketing'] },
  { to: '/campaigns', label: 'WhatsApp campaigns', icon: '📣', perm: ['marketing'] },
  { section: 'Meta ads', perm: ['ads'] },
  { to: '/ads', label: 'Ads overview', icon: '📊', end: true, perm: ['ads'] },
  { to: '/ads/accounts', label: 'Meta accounts', icon: '🏦', perm: ['ads'] },
  { to: '/ads/campaigns', label: 'Campaigns & ads', icon: '🎯', perm: ['ads'], also: ['/ads/ad-sets', '/ads/ads', '/ads/creatives'] },
  { to: '/ads/numbers', label: 'Numbers & leads', icon: '📞', perm: ['ads'], also: ['/ads/leads'] },
  { to: '/ads/profit', label: 'Profit & budget', icon: '💰', perm: ['ads'], also: ['/ads/budget'] },
  { to: '/ads/director', label: 'AI director & reports', icon: '🧠', perm: ['ads'], also: ['/ads/memory', '/ads/reports'] },
  { to: '/ads/settings', label: 'Ads settings', icon: '🎚️', perm: ['ads'] },
  { section: 'CRM' },
  { to: '/customers', label: 'Customers CRM', icon: '👥', perm: ['customers'] },
  { to: '/analytics', label: 'Sales analytics', icon: '📈', perm: ['analytics'] },
  { section: 'Configuration' },
  { to: '/shop-admin', label: 'Online shop', icon: '🛒', perm: ['shop'] },
  { to: '/settings/payment', label: 'Payments & orders', icon: '💳', perm: ['payment_settings', 'ai_settings'] },
  { to: '/settings/voice', label: 'Voice agent', icon: '🎙️', perm: ['voice_settings', 'ai_settings'] },
  { to: '/settings/ai', label: 'AI settings', icon: '✦', perm: ['ai_settings'] },
  { to: '/settings/automation', label: 'Automation', icon: '⚙', perm: ['ai_settings'] },
  { to: '/settings/whatsapp', label: 'WhatsApp accounts', icon: '☏', perm: ['ai_settings'] },
  { to: '/team', label: 'Team & permissions', icon: '🔐', owner: true },
];

// Pages whose content belongs to one number or another. Products, settings and marketing are the same for all.
const PER_ACCOUNT = ['/', '/conversations', '/ai-conversations', '/handover', '/orders', '/wholesale', '/customers', '/analytics'];
const ROLE_LABELS = { owner: 'Super Admin', admin: 'Administrator', agent: 'Sales Agent', support: 'Customer Support', inventory: 'Inventory Manager', marketing: 'Marketing Manager' };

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
  const logout = async () => {
    await api.post('/auth/logout').catch(() => {});
    onLogout();
  };
  return (
    <div className="app">
      <aside className={`sidebar ${open ? 'open' : ''}`} onClick={() => setOpen(false)}>
        <div className="brand">
          <div className="brand-mark">R</div>
          <div>
            <div className="brand-name">REVIVE <span>PK</span></div>
            <div className="brand-tag">Give Quality a Second Life! ♻️</div>
          </div>
        </div>
        <nav className="nav">
          {nav.map((n, i) =>
            n.section ? (
              <div key={i} className="nav-section">{n.section}</div>
            ) : (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive || n.also?.some((p) => loc.pathname.startsWith(p)) ? 'active' : '')}>
                <span className="nav-icon">{n.icon}</span>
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
        <div className="topbar">
          <button className="btn sm" onClick={() => setOpen(true)} aria-label="Open menu">☰</button>
          <div className="brand-name">REVIVE <span>PK</span></div>
          <ThemeToggle compact />
        </div>
        <main className="content">
          {broken.length > 0 && loc.pathname !== '/settings/whatsapp' && (
            <div className="alert err" style={{ marginBottom: 14 }}>{broken.map((a) => `${a.name}: ${a.status === 'blocked' ? 'Meta is refusing requests, so replies may not arrive' : 'messages cannot be sent right now'}`).join(' · ')}. {can(admin, 'ai_settings') && <NavLink to="/settings/whatsapp"><u>See the reason →</u></NavLink>}</div>
          )}
          {perAccount && <AccountSwitcher />}
          {/* A new account starts with empty pages, so no list of the previous one is left on screen. */}
          <Fragment key={perAccount ? selected || 'all' : 'shared'}><Outlet /></Fragment>
        </main>
      </div>
    </div>
  );
}
