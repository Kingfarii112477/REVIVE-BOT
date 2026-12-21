import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { STATUS_LABELS } from '../lib/format.js';

const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((msg, kind = 'ok') => {
    const id = Math.random();
    setItems((x) => [...x, { id, msg, kind }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4500);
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

const ORDER_TONES = { pending_confirmation: 'warn', confirmed: 'blue', processing: 'violet', dispatched: 'magenta', delivered: 'good', cancelled: 'gray' };
export const OrderStatus = ({ status }) => <Badge tone={ORDER_TONES[status]}>{STATUS_LABELS[status] || status}</Badge>;
const PAY_TONES = { unpaid: 'gray', awaiting_verification: 'warn', paid: 'good', refunded: 'bad' };
export const PaymentStatus = ({ status }) => <Badge tone={PAY_TONES[status]}>{status.replace(/_/g, ' ')}</Badge>;
export const ModeBadge = ({ mode }) => (mode === 'human' ? <Badge tone="magenta">👤 Human</Badge> : <Badge tone="blue">🤖 AI</Badge>);
const STOCK = { in_stock: ['good', 'In stock'], low_stock: ['warn', 'Low stock'], out_of_stock: ['bad', 'Out of stock'] };
export const StockBadge = ({ status }) => <Badge tone={STOCK[status]?.[0]}>{STOCK[status]?.[1] || status}</Badge>;

export function Modal({ title, onClose, children, footer, wide }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Stat({ label, value, sub }) {
  return (
    <div className="card stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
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
  return (
    <div className={`field ${full ? 'full' : ''}`}>
      {label && <label>{label}</label>}
      {children}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export function PageHead({ title, sub, children }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <div className="row wrap">{children}</div>
    </div>
  );
}
