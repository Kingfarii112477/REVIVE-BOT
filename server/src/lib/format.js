export function formatPKR(amount) {
  if (amount === null || amount === undefined) return 'Price on request';
  return `Rs. ${Number(amount).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
}

export const ORDER_STATUS_LABELS = {
  pending_confirmation: 'Pending confirmation',
  confirmed: 'Confirmed',
  processing: 'Processing',
  dispatched: 'Dispatched',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export const PAYMENT_LABELS = { cod: 'Cash on Delivery', bank_transfer: 'Bank transfer' };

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
