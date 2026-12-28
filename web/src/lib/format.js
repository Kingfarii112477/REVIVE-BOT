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

// The 15 order statuses of the advance-payment workflow (same order as the backend).
export const STATUS_LABELS = {
  new_inquiry: 'New inquiry',
  product_selected: 'Product selected',
  details_pending: 'Customer details pending',
  payment_pending: 'Payment pending',
  payment_verification: 'Payment verification',
  payment_verified: 'Payment verified',
  summary_sent: 'Order summary sent',
  awaiting_approval: 'Awaiting customer approval',
  confirmed: 'Order confirmed',
  preparing_dispatch: 'Preparing dispatch',
  dispatched: 'Dispatched',
  in_transit: 'In transit',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  returned: 'Returned',
};

/** Groups shown as tabs on the Orders page (match ORDER_GROUPS on the server). */
export const ORDER_GROUPS = [
  { key: '', label: 'All' },
  { key: 'open', label: 'In progress', hint: 'Not confirmed yet' },
  { key: 'payments', label: 'Payments', hint: 'Waiting for the advance or for verification' },
  { key: 'approval', label: 'Customer approval', hint: 'Payment verified, summary sent' },
  { key: 'dispatch', label: 'To dispatch', hint: 'Confirmed by the customer' },
  { key: 'shipping', label: 'Shipping' },
  { key: 'done', label: 'Closed' },
];

/** Status of the advance payment record (payments.status). */
export const ADVANCE_LABELS = {
  awaiting_proof: 'Waiting for the advance',
  submitted: 'Proof received — verify',
  verified: 'Advance verified',
  rejected: 'Advance rejected',
};

export const LANGUAGE_NAMES = {
  en: 'English', ur: 'Urdu', roman_urdu: 'Roman Urdu', hi: 'Hindi', ps: 'Pashto', fa: 'Persian', brh: 'Brahui', unknown: 'Unknown', unclear: 'Unclear',
};

/** Permission checks for hiding controls (the server enforces the same rules). */
export const can = (admin, ...perms) => admin?.role === 'owner' || perms.some((p) => (admin?.permissions || []).includes(p));

export const customerName = (c) => c?.name || c?.profile_name || phone(c?.wa_id);
