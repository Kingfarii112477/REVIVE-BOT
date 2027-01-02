import * as chart from '../../../netlify/public/shop/chart.js';

/**
 * Shoe sizes in EUR, UK, US and centimetres (Japan), and which of them are the same.
 * The chart itself is in netlify/public/shop/chart.js: the shop's size help uses the same one.
 * Brands differ by about half a size, so this finds pairs to show; it never proves a fit.
 */
const row = ([US, UK, EU], plus) => ({ US, UK, EU, CM: US + plus });
const WOMEN = chart.WOMEN.map((r) => row(r, chart.CM.women));
const MEN = chart.MEN.map((r) => row(r, chart.CM.men));
const NAMES = { EU: 'EUR', UK: 'UK', US: 'US' };

const compact = (raw) => String(raw ?? '').toLowerCase().replace(/\s+/g, '');
const unique = (list) => [...new Set(list)];
const nameOf = (system, n) => (system === 'CM' ? `${n} cm` : `${NAMES[system]} ${n}`);

/** "US 10", "10 us", "28cm", "JP 280", "42 2/3", "44" → { system, n }. system null: a plain UK or US number. Null: not a size. */
export function parseSize(raw) {
  const text = String(raw ?? '').toLowerCase().replace(/\./g, (dot, i, s) => (/\d/.test(s[i + 1] || '') ? dot : '')).replace(',', '.')
    .replace('⅓', ' 1/3').replace('⅔', ' 2/3');
  const m = /(\d+(?:\.\d+)?)(\s*[12]\/3)?/.exec(text);
  if (!m) return null;
  let n = Number(m[1]) + (m[2] ? 0.5 : 0);
  const named = /eu|uk|us|jp|japan|cm|cent|mm/.exec(text)?.[0];
  let system = { eu: 'EU', uk: 'UK', us: 'US' }[named] || (named ? 'CM' : null);
  if ((system === 'CM' || !system) && n >= 200 && n <= 350) {
    n /= 10;
    system = 'CM';
  }
  if (!system) system = n >= 34 ? 'EU' : n >= 20 ? 'CM' : null;
  return n > 0 && n < 60 ? { system, n } : null;
}

/** The European sizes that a size of one system is, from the chart of that gender (the other chart when it ends there). */
function toEU(system, n, women) {
  if (system === 'EU') return [n];
  for (const chart of women ? [WOMEN, MEN] : [MEN, WOMEN]) {
    const hit = chart.find((r) => r[system] === n);
    if (hit) return [hit.EU];
  }
  return [];
}

const systemsOf = (size, women) => (size.system ? [size.system] : women ? ['UK'] : ['UK', 'US']);

/** What a customer's size can be: [{ system, n, eu }]. A plain "10" is both UK 10 and US 10; for women, where these are far apart, UK. */
function readings(raw, gender) {
  const size = parseSize(raw);
  if (!size || gender === 'kids') return [];
  const women = gender === 'women';
  return systemsOf(size, women).map((system) => ({ system, n: size.n, eu: toEU(system, size.n, women)[0] })).filter((r) => r.eu);
}

/** Every way the inventory may write a size, without spaces and in lower case. */
function spellings(system, n) {
  if (system === 'UK') return [`uk${n}`, `${n}uk`, `${n}`];
  if (system === 'US') return [`us${n}`, `${n}us`];
  if (system === 'CM') return [`${n}`, `${n}cm`, `cm${n}`, `jp${n}`, `${n}jp`, `jp${n * 10}`, `${n * 10}`, `${n * 10}mm`];
  const numbers = n % 1 ? [`${n}`, `${Math.floor(n)}1/3`, `${Math.floor(n)}2/3`] : [`${n}`];
  return numbers.flatMap((x) => [x, `eu${x}`, `eur${x}`, `${x}eu`, `${x}eur`]);
}

/** Spellings of all sizes equal to these European ones, for a pair of this gender. A pair without a gender can be on either UK chart. */
function equalSizes(eus, gender) {
  const out = eus.flatMap((eu) => spellings('EU', eu));
  const add = (chart, systems) => {
    for (const r of chart) if (eus.includes(r.EU)) for (const s of systems) out.push(...spellings(s, r[s]));
  };
  if (gender === 'women') add(WOMEN, ['UK', 'US', 'CM']);
  else {
    add(MEN, ['UK', 'US', 'CM']);
    if (gender !== 'men') add(WOMEN, ['UK']);
  }
  return out;
}

/** ["44 2", "3"] is a 44 2/3 that an earlier import tore apart at the slash. */
export function joinThirds(sizes) {
  const torn = /^((?:eur?\s*)?\d{2}\s+[12])$/i;
  if (!sizes?.some((s) => torn.test(s)) || !sizes.includes('3')) return sizes || [];
  return sizes.filter((s) => s !== '3').map((s) => (torn.test(s) ? `${s}/3` : s));
}

/** European sizes of a pair that is labelled in another system, from the chart. Nothing where the label can mean two sizes. */
export function eurSizes(sizes, gender) {
  return unique((sizes || []).filter((s) => parseSize(s)?.system !== 'EU').flatMap((s) => {
    const eus = unique(readings(s, gender).map((r) => r.eu));
    return eus.length === 1 ? [String(eus[0])] : [];
  }));
}

/** Half a size down and up: the rows next to it in the chart (43 and 44.5 for 44), and the half European sizes between. */
function nextTo(eu, gender) {
  const chart = gender === 'women' ? WOMEN : MEN;
  const i = chart.findIndex((r) => r.EU === eu);
  return unique([eu - 0.5, eu + 0.5, ...(i < 0 ? [] : [chart[i - 1]?.EU, chart[i + 1]?.EU].filter(Boolean))]);
}

/**
 * How pairs that have this size may be labelled in the inventory, per gender of the pair: { women, men, other }.
 * near: half a size smaller or larger instead of the size itself.
 */
export function sizeLabels(raw, { gender = null, near = false } = {}) {
  const size = parseSize(raw);
  let eus = unique(readings(raw, gender).map((r) => r.eu));
  if (near) eus = unique(eus.flatMap((eu) => nextTo(eu, gender))).filter((eu) => !eus.includes(eu));
  const own = near ? [] : [compact(raw), ...(size ? systemsOf(size, gender === 'women').flatMap((s) => spellings(s, size.n)) : [])];
  const labels = (g) => unique([...own, ...equalSizes(eus, g)]);
  return { women: labels('women'), men: labels('men'), other: labels(null) };
}

/** The sizes written for one pair in its description ("Size: EUR 44 / UK 9 / 28 cm"). They count more than the chart. */
function ownSizes(description) {
  const text = /\bsize:?\s([^\n]{0,80})/i.exec(description || '')?.[1] || '';
  const uk = /\bUK\s?(\d+(?:\.\d+)?)/i.exec(text)?.[1];
  const cm = /(\d{2}(?:\.\d+)?)\s?cm\b/i.exec(text)?.[1];
  return { UK: uk && Number(uk), CM: cm && Number(cm) };
}

/** Everything written about a pair, where its own sizes may stand. */
export const sizeText = (p) => [p.description, p.content?.short_description].filter(Boolean).join('\n');

/** Patterns (for the database) that find a pair by the UK or centimetre size in its own description. */
export function ownSizePatterns(raw) {
  const size = parseSize(raw);
  if (!size || size.system === 'EU' || size.system === 'US') return [];
  const n = String(size.n).replace('.', '\\.');
  return [`\\msize:?\\s[^\\n]{0,60}${size.system === 'CM' ? `(?<![\\d.])${n}\\s?cm\\M` : `\\muk\\s?${n}(?!\\.?\\d)`}`];
}

/** The listed size of a pair that is the size the customer named: the same words first, otherwise the only equal one. */
export function matchListedSize(raw, sizes, gender, description) {
  const same = sizes.find((s) => compact(s) === compact(raw));
  if (same) return same;
  const labels = sizeLabels(raw, { gender })[gender === 'women' || gender === 'men' ? gender : 'other'];
  const equal = sizes.filter((s) => labels.includes(compact(s)));
  if (equal.length) return equal.length === 1 ? equal[0] : null;
  const size = parseSize(raw);
  return size && sizes.length === 1 && ownSizes(description)[size.system || 'UK'] === size.n ? sizes[0] : null;
}

/**
 * "EUR 44 = UK 9.5 = US 10 = 28 cm" for a listed size, or null when the chart does not have it.
 * description: given for a pair with one size; its own UK and centimetre sizes are used instead of the chart.
 */
export function sizeEquivalents(listed, gender, description) {
  const size = parseSize(listed);
  const own = ownSizes(description);
  if (size?.system === 'EU' && own.UK) return `${nameOf('EU', size.n)} = UK ${own.UK}${own.CM ? ` = ${own.CM} cm` : ''} (this pair's own label)`;
  if (!size || gender === 'kids') return null;
  const system = size.system || 'UK';
  const hit = (gender === 'women' ? WOMEN : MEN).find((r) => r[system] === size.n);
  return hit ? ['EU', 'UK', 'US', 'CM'].map((s) => nameOf(s, hit[s])).join(' = ') : null;
}

/** The European number of a listed size, to put pairs in order of size. Null when it has none. */
export function sizeAsEU(listed, gender) {
  const size = parseSize(listed);
  if (!size) return null;
  if (gender === 'kids') return size.n;
  return toEU(size.system || 'UK', size.n, gender === 'women')[0] ?? null;
}

/** For the AI: what the customer's size is in our chart, and what is not certain about it. Null when nothing was converted. */
export function explainSize(raw, gender) {
  const found = readings(raw, gender);
  if (!found.length || (found.length === 1 && found[0].system === 'EU')) return null;
  const parts = found.map((r) => `${nameOf(r.system, r.n)} = EUR ${r.eu}`);
  const unclear = !parseSize(raw).system;
  const notes = [
    unclear && gender === 'women' && 'They did not say UK or US and for women these are far apart: ask which one.',
    unclear && gender !== 'women' && found.length > 1 && 'They did not say UK or US: pairs for both are included.',
    !gender && found.every((r) => MEN.some((m) => m[r.system] === r.n)) && "This is the men's chart: when the shoes are for a woman, search again with gender women.",
  ].filter(Boolean);
  return [`${parts.join(' or ')} in our size chart. A pair's own label (in its size_chart) counts more than this.`, ...notes].join(' ');
}

const chartLine = (chart) => chart.map((r) => `${r.EU}/${r.UK}/${r.US}/${r.CM}`).join(', ');
/** The whole chart for the AI's instructions, to answer questions about sizes. */
export const SIZE_CHART_TEXT = `EUR/UK/US/cm, men: ${chartLine(MEN)}. Women: ${chartLine(WOMEN)}.`;
