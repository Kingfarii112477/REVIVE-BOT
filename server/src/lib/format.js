export function formatPKR(amount) {
  if (amount === null || amount === undefined) return 'Price on request';
  return `Rs. ${Number(amount).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
}

/** "PKR 5,500" (the format used in customer-facing order and product messages). */
export function formatPKRCode(amount) {
  if (amount === null || amount === undefined) return 'price on request';
  return `PKR ${Number(amount).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
}

export const ORDER_STATUS_LABELS = {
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

export const PAYMENT_LABELS = {
  cod_advance: 'Advance delivery charge + Cash on Delivery',
  cod: 'Cash on Delivery',
  bank_transfer: 'Bank transfer',
};

export function truncate(s, n) {
  if (!s) return '';
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/** Convert common Markdown from the model into WhatsApp formatting. */
export function toWhatsAppFormat(text) {
  return String(text || '')
    .replace(/\*\*(.+?)\*\*/g, '*$1*') // **bold** -> *bold*
    .replace(/__(.+?)__/g, '_$1_')
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*') // headings -> bold line
    .replace(/^\s*[-*]\s+/gm, '• ') // bullets
    .trim();
}
