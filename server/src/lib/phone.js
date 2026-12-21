/** Normalise a Pakistani (or international) phone number to WhatsApp wa_id digits. */
export function normalizePhone(input) {
  if (!input) return '';
  let d = String(input).replace(/[^0-9+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  if (d.startsWith('00')) d = d.slice(2);
  if (/^03\d{9}$/.test(d)) return `92${d.slice(1)}`;
  if (/^3\d{9}$/.test(d)) return `92${d}`;
  return d.replace(/\D/g, '');
}

export function isValidPhone(input) {
  const d = normalizePhone(input);
  return /^\d{10,15}$/.test(d);
}

/** Display format, e.g. 923001234567 -> +92 300 1234567 */
export function formatPhone(waId) {
  const d = String(waId || '');
  if (/^92\d{10}$/.test(d)) return `+92 ${d.slice(2, 5)} ${d.slice(5)}`;
  return d ? `+${d}` : '';
}
