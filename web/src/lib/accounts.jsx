import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { api } from './api.js';

/**
 * The five WhatsApp accounts and the one chosen in the switcher (null = all). The choice only filters what is
 * shown; which number answers a customer is always decided by the chat itself, on the server.
 */
const Ctx = createContext({ accounts: [], selected: null, setSelected: () => {}, byId: () => null, reload: () => {}, withAccount: (p) => p, many: false });
const KEY = 'revive.account';

export function AccountsProvider({ children }) {
  const [data, setData] = useState({ accounts: [] });
  const [selected, setSel] = useState(() => {
    try { return Number(localStorage.getItem(KEY)) || null; } catch { return null; }
  });
  const reload = useCallback(() => api.get('/accounts').then(setData).catch(() => {}), []);
  useEffect(() => {
    reload();
    const t = setInterval(() => document.visibilityState === 'visible' && reload(), 60000);
    return () => clearInterval(t);
  }, [reload]);
  const value = useMemo(() => {
    const { accounts } = data;
    // An account chosen earlier that this member may no longer see is ignored.
    const sel = accounts.some((a) => a.id === selected) ? selected : null;
    return {
      accounts,
      webhook: data.webhook,
      selected: sel,
      setSelected: (id) => {
        setSel(id);
        try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch { /* private mode */ }
      },
      byId: (id) => accounts.find((a) => a.id === Number(id)) || null,
      reload,
      withAccount: (path) => (sel ? `${path}${path.includes('?') ? '&' : '?'}account=${sel}` : path),
      many: accounts.length > 1,
    };
  }, [data, selected, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useAccounts = () => useContext(Ctx);

const DOT = { connected: 'good', token_expired: 'bad', blocked: 'bad', error: 'bad', rate_limited: 'warn', unreachable: 'warn' };
export const accountTone = (a) => (!a.enabled ? 'gray' : DOT[a.status] || 'gray');
export const ACCOUNT_STATUS = {
  connected: 'Connected', not_connected: 'Not connected', token_expired: 'Token expired', blocked: 'Blocked by Meta',
  rate_limited: 'Meta limit reached', unreachable: 'Meta not reachable', error: 'Problem', unchecked: 'Not checked yet',
};

/** Small numbered chip that says which WhatsApp number something belongs to. */
export function AccountBadge({ id, full }) {
  const { byId, many } = useAccounts();
  if (!id || (!many && !full)) return null;
  const a = byId(id);
  const name = a?.name || `WhatsApp ${id}`;
  return (
    <span className={`acc-badge acc-${id}`} title={[name, a?.display_phone].filter(Boolean).join(' · ')}>
      <b>{id}</b><span className="ellipsis">{name}</span>{full && a?.display_phone && <span className="acc-phone">{a.display_phone}</span>}
    </span>
  );
}

export function AccountSwitcher() {
  const { accounts, selected, setSelected, many } = useAccounts();
  const bar = useRef(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = bar.current;
    if (!el) return undefined;
    const check = () => setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 8);
    check();
    el.addEventListener('scroll', check, { passive: true });
    const size = new ResizeObserver(check);
    size.observe(el);
    return () => { el.removeEventListener('scroll', check); size.disconnect(); };
  }, [accounts.length, many]);
  if (!many) return null;
  return (
    <div className="acc-wrap">
    <div className="acc-bar" ref={bar} role="radiogroup" aria-label="WhatsApp account">
      <button type="button" role="radio" aria-checked={!selected} className={!selected ? 'on' : ''} onClick={() => setSelected(null)}>All accounts</button>
      {accounts.map((a) => (
        <button key={a.id} type="button" role="radio" aria-checked={selected === a.id} className={`acc-${a.id} ${selected === a.id ? 'on' : ''} ${a.configured ? '' : 'off'}`}
          title={[a.display_phone, a.enabled ? ACCOUNT_STATUS[a.status] : 'Switched off'].filter(Boolean).join(' · ')} onClick={() => setSelected(a.id)}>
          {a.name.replace(/^WhatsApp (?=\d)/, 'WA ')}<i className={`dot d-${accountTone(a)}`} />
        </button>
      ))}
    </div>
    {more && <button type="button" className="icon-btn acc-more" aria-label="Show more accounts" onClick={() => bar.current.scrollBy({ left: bar.current.clientWidth * 0.7, behavior: 'smooth' })}><ChevronRight /></button>}
    </div>
  );
}

/** Checkboxes for choosing several accounts. value: list of ids. */
export function AccountPicker({ value, onChange, disabled }) {
  const { accounts } = useAccounts();
  const usable = accounts.filter((a) => !disabled?.(a));
  const all = usable.length > 0 && usable.every((a) => value.includes(a.id));
  return (
    <div className="row wrap">
      <button type="button" className={`btn sm ${all ? 'primary' : ''}`} onClick={() => onChange(all ? [] : usable.map((a) => a.id))}>All</button>
      {accounts.map((a) => {
        const off = disabled?.(a);
        const on = value.includes(a.id);
        return (
          <button key={a.id} type="button" disabled={Boolean(off)} title={off || a.display_phone || ''} aria-pressed={on} className={`btn sm ${on ? 'primary' : ''}`}
            onClick={() => onChange(on ? value.filter((x) => x !== a.id) : [...value, a.id].sort())}>{a.id} · {a.name}</button>
        );
      })}
    </div>
  );
}
