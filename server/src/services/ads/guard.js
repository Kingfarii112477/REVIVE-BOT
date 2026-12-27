/**
 * Keeps invented numbers out of AI texts. Every number the AI writes must come from the data it was given
 * or from a calculation it declared, which is worked out again here. A sentence with any other number is removed.
 */
const toLatin = (t) => t.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
export const numbersIn = (text) => (toLatin(String(text)).match(NUMBER) || []).map((n) => Number(n.replace(/,/g, '')));

/** All numbers of a data object (values and numbers inside its texts). */
export function collectNumbers(data, into = new Set()) {
  if (typeof data === 'number' && Number.isFinite(data)) into.add(Math.abs(data));
  else if (typeof data === 'string') numbersIn(data).forEach((n) => into.add(n));
  else if (data && typeof data === 'object') Object.values(data).forEach((v) => collectNumbers(v, into));
  return into;
}

/** The same number, also when it was rounded (1,234.56 as 1,235 or 1,200 is not the same; 1,234.6 is). */
const close = (n, list) => list.some((a) => Math.abs(a - n) < 0.0051 || Math.round(a) === n || Number(a.toFixed(1)) === n);

/** + - * / and brackets, nothing else. null when it is not such a calculation. */
export function calculate(expression) {
  const tokens = toLatin(String(expression)).replace(/,/g, '').replace(/[×x]/g, '*').replace(/÷/g, '/').match(/\d+(?:\.\d+)?|[-+*/()]|\S/g) || [];
  let i = 0;
  const value = () => {
    const t = tokens[i++];
    if (t === '(') { const v = add(); if (tokens[i++] !== ')') throw new Error('bracket'); return v; }
    if (t === '-') return -value();
    if (!/^\d/.test(t || '')) throw new Error('not a number');
    return Number(t);
  };
  const mul = () => { let v = value(); while (tokens[i] === '*' || tokens[i] === '/') v = tokens[i++] === '*' ? v * value() : v / value(); return v; };
  const add = () => { let v = mul(); while (tokens[i] === '+' || tokens[i] === '-') v = tokens[i++] === '+' ? v + mul() : v - mul(); return v; };
  try {
    const v = add();
    return i === tokens.length && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/** "3 din", "first 3 seconds" and list numbers are not claims about results. */
const HARMLESS = /(^|\n)\s*\d{1,2}[.)]\s|(?<![\d.,])\d{1,2}(?:\s*(?:-|to|se)\s*\d{1,2})?[\s-]*(?:din|days?|hafte|hafta|hafton|weeks?|ghante|ghanta|ghanton|hours?|seconds?|sec|minutes?|minute|mahine|mahina|months?|دن|ہفتے|گھنٹے|سیکنڈ|منٹ|مہینے)(?![a-z])/gi;
const claims = (sentence) => numbersIn(toLatin(sentence).replace(HARMLESS, ' '));

/** Numbers the AI may use: the data and declared calculations made only from those. */
export function allowedNumbers(data, calculations = []) {
  const list = [...collectNumbers(data)];
  const checked = [];
  for (const c of calculations.slice(0, 20)) {
    if (!numbersIn(c.expression).every((n) => n === 100 || n === 1000 || close(n, list))) continue;
    const result = calculate(c.expression);
    if (result === null) continue;
    list.push(Math.abs(result));
    checked.push({ label: String(c.label || '').slice(0, 120), expression: String(c.expression).slice(0, 200), result });
  }
  return { list, checked };
}

/** The text without the sentences that hold an unknown number. */
export function keepKnown(text, list) {
  let removed = 0;
  const kept = String(text || '').split(/(?<=[.!?۔؟])\s+|(\n+)/).filter((s) => {
    if (s === undefined || claims(s).every((n) => close(n, list))) return s !== undefined;
    removed += 1;
    return false;
  });
  return { text: kept.join(' ').replace(/ *\n+ */g, '\n').trim(), removed };
}
