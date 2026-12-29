import { Children, cloneElement, createContext, isValidElement, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { Bot, CalendarDays, Moon, Sun, UserRound } from 'lucide-react';
import { useCounting } from '../lib/motion.js';
import { useTheme } from '../lib/theme.js';
import { navFor } from '../lib/nav.js';
import { ADVANCE_LABELS, STATUS_LABELS } from '../lib/format.js';

const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((msg, kind = 'ok') => {
    const id = Math.random();
    setItems((x) => [...x, { id, msg, kind }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), kind === 'err' ? 12000 : 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind === 'err' ? 'err' : ''}`}>{t.msg}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

export function Badge({ tone = 'gray', children, plain }) {
  return <span className={`badge b-${tone} ${plain ? 'plain' : ''}`}>{children}</span>;
}

const ORDER_TONES = {
  new_inquiry: 'gray', product_selected: 'gray', details_pending: 'gray', payment_pending: 'warn', payment_verification: 'warn',
  payment_verified: 'blue', summary_sent: 'blue', awaiting_approval: 'blue', confirmed: 'violet', preparing_dispatch: 'violet',
  dispatched: 'magenta', in_transit: 'magenta', delivered: 'good', cancelled: 'gray', returned: 'bad',
};
export const OrderStatus = ({ status }) => <Badge tone={ORDER_TONES[status]}>{STATUS_LABELS[status] || status}</Badge>;
const PAY_TONES = { unpaid: 'gray', awaiting_verification: 'warn', paid: 'good', refunded: 'bad' };
const PAY_LABELS = { unpaid: 'Unpaid', awaiting_verification: 'Awaiting verification', paid: 'Advance paid', refunded: 'Refunded' };
export const PaymentStatus = ({ status }) => <Badge tone={PAY_TONES[status]}>{PAY_LABELS[status] || String(status || '').replace(/_/g, ' ')}</Badge>;
const ADV_TONES = { awaiting_proof: 'gray', submitted: 'warn', verified: 'good', rejected: 'bad' };
export const AdvanceStatus = ({ status }) => (status ? <Badge tone={ADV_TONES[status]} plain>{ADVANCE_LABELS[status] || status}</Badge> : null);
export const ModeBadge = ({ mode }) => (mode === 'human' ? <Badge tone="magenta" plain><UserRound aria-hidden="true" />Human</Badge> : <Badge tone="blue" plain><Bot aria-hidden="true" />AI</Badge>);
const STOCK = { in_stock: ['good', 'In stock'], low_stock: ['warn', 'Low stock'], out_of_stock: ['bad', 'Out of stock'] };
export const StockBadge = ({ status }) => <Badge tone={STOCK[status]?.[0]}>{STOCK[status]?.[1] || status}</Badge>;

/** Drawn on the page itself, not where it is written: inside another dialog it would open off-screen. */
export function Modal({ title, onClose, children, footer, wide }) {
  const box = useRef(null);
  useEffect(() => {
    // Of two dialogs, Escape closes the one on top.
    const onKey = (e) => e.key === 'Escape' && [...document.querySelectorAll('.overlay')].at(-1) === box.current && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div ref={box} className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Stat({ label, value, sub, icon: Icon }) {
  const figure = useCounting(value);
  return (
    <div className="card stat tilt">
      {Icon && <span className="icon-box"><Icon aria-hidden="true" /></span>}
      <div className="stat-body">
        <div className="stat-label">{label}</div>
        <div ref={figure} className={`stat-value ${String(value).length > 10 ? 'long' : ''}`}>{value}</div>
        {sub && <div className="stat-sub">{sub}</div>}
      </div>
    </div>
  );
}

export const Spinner = () => <div className="center-pad"><span className="spinner" /></div>;
export const Empty = ({ icon = '✨', children }) => (
  <div className="empty"><div className="big">{icon}</div>{children}</div>
);
export const ErrorBox = ({ error }) => (error ? <div className="alert err">{error.message || String(error)}</div> : null);

export function Switch({ checked, onChange, label }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      {label && <span>{label}</span>}
    </label>
  );
}

export function Field({ label, hint, children, full }) {
  const id = useId();
  // Ties the label to its box, so a tap on the label or a screen reader finds it.
  const list = Children.toArray(children);
  const box = list.findIndex((c) => isValidElement(c) && ['input', 'select', 'textarea'].includes(c.type));
  const target = box >= 0 ? list[box].props.id || id : undefined;
  return (
    <div className={`field ${full ? 'full' : ''}`}>
      {label && <label htmlFor={target}>{label}</label>}
      {box >= 0 ? list.map((c, i) => (i === box ? cloneElement(c, { id: target }) : c)) : children}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

/** Page title with the icon the page has in the menu. */
export function PageHead({ title, sub, icon, children }) {
  const { pathname } = useLocation();
  const Icon = icon || navFor(pathname)?.icon;
  return (
    <div className="page-head">
      {Icon && <span className="icon-box"><Icon aria-hidden="true" /></span>}
      <div className="grow">
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <div className="row wrap">{children}</div>
    </div>
  );
}

/** The period of a page or card, e.g. "Last 30 days". */
export function PeriodSelect({ value, onChange, options = [7, 30, 90], label = 'Period' }) {
  return (
    <span className="period">
      <CalendarDays aria-hidden="true" />
      <select className="select" aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {options.map((d) => <option key={d} value={d}>Last {d} days</option>)}
      </select>
    </span>
  );
}

/** Pill switch for 2-4 options, e.g. Retail | Wholesale | Both. */
export function Segmented({ value, onChange, options, size }) {
  return (
    <div className={`segmented ${size === 'sm' ? 'sm' : ''}`} role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value}
          className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Progress({ value, label }) {
  const pct = Math.max(0, Math.min(100, Math.round((value || 0) * 100)));
  return (
    <div className="progress-wrap">
      {label && <div className="spread small"><span className="muted">{label}</span><span>{pct}%</span></div>}
      <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/**
 * Confirmation dialog. With `typeToConfirm`, the owner must type that word first
 * (used for deletes that cannot be undone).
 */
export function ConfirmDialog({ title, children, confirmLabel = 'Confirm', danger, typeToConfirm, busy, onConfirm, onCancel }) {
  const [typed, setTyped] = useState('');
  const ok = !typeToConfirm || typed.trim().toUpperCase() === typeToConfirm;
  return (
    <Modal title={title} onClose={onCancel}
      footer={<>
        <button className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className={`btn ${danger ? 'danger solid' : 'primary'}`} disabled={!ok || busy} onClick={() => onConfirm(typed.trim().toUpperCase())}>
          {busy ? 'Working…' : confirmLabel}
        </button>
      </>}>
      <div className="stack">
        {children}
        {typeToConfirm && (
          <Field label={`Type ${typeToConfirm} to confirm`}>
            <input className="input mono" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} />
          </Field>
        )}
      </div>
    </Modal>
  );
}

const CONF_TONE = { high: 'good', medium: 'blue', low: 'warn', unknown: 'gray' };
export const Confidence = ({ level }) => <Badge tone={CONF_TONE[level] || 'gray'} plain>{level || 'unknown'}</Badge>;

export const SALES_LABEL = { retail: 'Retail', wholesale: 'Wholesale', both: 'Retail + Wholesale' };
export const salesCategoryOf = (p) => (p.is_retail && p.is_wholesale ? 'both' : p.is_wholesale ? 'wholesale' : 'retail');
export function SalesBadge({ product }) {
  const c = salesCategoryOf(product);
  return <Badge tone={c === 'wholesale' ? 'violet' : c === 'both' ? 'magenta' : 'blue'} plain>{SALES_LABEL[c]}</Badge>;
}

export function Skeleton({ rows = 4 }) {
  return <div className="stack" aria-busy="true">{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" />)}</div>;
}

/** Day / night switch. */
export function ThemeToggle({ className = 'btn sm', compact }) {
  const [theme, setTheme] = useTheme();
  const next = theme === 'light' ? 'dark' : 'light';
  return (
    <button type="button" className={`${className} theme-toggle`} onClick={(e) => { e.stopPropagation(); setTheme(next, e.currentTarget); }}
      aria-label={next === 'light' ? 'Switch to day mode' : 'Switch to night mode'} title={next === 'light' ? 'Day mode' : 'Night mode'}>
      {next === 'light' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}{compact ? '' : next === 'light' ? 'Day mode' : 'Night mode'}
    </button>
  );
}
