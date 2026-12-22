import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useApi } from '../lib/hooks.js';
import { api } from '../lib/api.js';

const NAV = [
  { section: 'Sales' },
  { to: '/', label: 'Dashboard', icon: '◎', end: true },
  { to: '/conversations', label: 'WhatsApp conversations', icon: '💬', badge: 'attention' },
  { to: '/ai-conversations', label: 'AI conversations', icon: '🤖' },
  { to: '/handover', label: 'Human takeover', icon: '👤', badge: 'handovers' },
  { to: '/orders', label: 'Orders', icon: '🧾', badge: 'pending' },
  { to: '/wholesale', label: 'Wholesale leads', icon: '📦', badge: 'leads' },
  { section: 'Inventory' },
  { to: '/products', label: 'Inventory', icon: '👟', end: true },
  { to: '/products/retail', label: 'Retail inventory', icon: '🛍️' },
  { to: '/products/wholesale', label: 'Wholesale inventory', icon: '🏬' },
  { to: '/inventory/import', label: 'Bulk CSV import', icon: '⬆' },
  { to: '/media', label: 'Product media library', icon: '🖼️' },
  { section: 'AI studio' },
  { to: '/ai/analyzer', label: 'AI image analyzer', icon: '📸' },
  { to: '/marketing', label: 'Marketing agent', icon: '📣' },
  { section: 'CRM' },
  { to: '/customers', label: 'Customers CRM', icon: '👥' },
  { to: '/analytics', label: 'Sales analytics', icon: '📈' },
  { section: 'Configuration' },
  { to: '/settings/ai', label: 'AI settings', icon: '✦' },
  { to: '/settings/automation', label: 'Automation', icon: '⚙' },
  { to: '/settings/whatsapp', label: 'WhatsApp API', icon: '☏' },
];

export function Layout({ admin, onLogout }) {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const { data } = useApi('/overview', { interval: 20000, deps: [loc.pathname] });
  const counts = {
    attention: data?.conversations?.needs_attention,
    handovers: data?.handovers?.active,
    pending: data?.orders?.pending,
    leads: data?.wholesale?.new,
  };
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
          {NAV.map((n, i) =>
            n.section ? (
              <div key={i} className="nav-section">{n.section}</div>
            ) : (
              <NavLink key={n.to} to={n.to} end={n.end}>
                <span className="nav-icon">{n.icon}</span>
                {n.label}
                {n.badge && Number(counts[n.badge]) > 0 && <span className="count">{counts[n.badge]}</span>}
              </NavLink>
            ),
          )}
        </nav>
        <div className="sidebar-foot">
          <div className="ellipsis">{admin.email}</div>
          <button className="btn ghost sm" style={{ paddingLeft: 0 }} onClick={logout}>Sign out</button>
        </div>
      </aside>
      <div className="main">
        <div className="topbar">
          <button className="btn sm" onClick={() => setOpen(true)} aria-label="Open menu">☰</button>
          <div className="brand-name">REVIVE <span>PK</span></div>
          <span style={{ width: 34 }} />
        </div>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
