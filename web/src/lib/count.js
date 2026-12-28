/** A text with exactly one figure in it, e.g. "Rs. 15,498" or "39.2%". */
const parts = (text) => /^(\D*)(\d[\d,]*)(?:\.(\d+))?(\D*)$/.exec(typeof text === 'number' ? String(text) : text || '');

export function numberIn(text) {
  const m = parts(text);
  return m ? Number(m[2].replaceAll(',', '') + (m[3] ? `.${m[3]}` : '')) : null;
}

/** The text on its way from one figure to the real one. t runs from 0 to 1; at 1 it is the real text itself. */
export function countFrame(text, from, t) {
  const m = parts(text);
  if (!m || t >= 1) return text;
  const to = numberIn(text);
  const digits = m[3]?.length || 0;
  const value = from + (to - from) * (1 - (1 - t) ** 3);
  const written = value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: to < 1000 || m[2].includes(',') });
  return m[1] + written + m[4];
}
