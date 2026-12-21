export const pkr = (n) => (n === null || n === undefined ? '—' : `Rs. ${Number(n).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`);
export const num = (n) => Number(n || 0).toLocaleString('en-PK');

export function timeAgo(d) {
  if (!d) return '—';
  const s = Math.floor((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return new Date(d).toLocaleDateString('en-PK', { day: 'numeric', month: 'short' });
}

export const dateTime = (d) =>
  d ? new Date(d).toLocaleString('en-PK', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';

export const phone = (wa) => (/^92\d{10}$/.test(wa || '') ? `+92 ${wa.slice(2, 5)} ${wa.slice(5)}` : wa ? `+${wa}` : '—');

export const STATUS_LABELS = {
  pending_confirmation: 'Pending confirmation',
  confirmed: 'Confirmed',
  processing: 'Processing',
  dispatched: 'Dispatched',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export const NEXT_STATUSES = {
  pending_confirmation: ['confirmed', 'cancelled'],
  confirmed: ['processing', 'dispatched', 'cancelled'],
  processing: ['dispatched', 'cancelled'],
  dispatched: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

export const customerName = (c) => c?.name || c?.profile_name || phone(c?.wa_id);
