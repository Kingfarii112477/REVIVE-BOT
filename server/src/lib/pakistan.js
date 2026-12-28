/**
 * Pakistani delivery-detail validation: names, mobile numbers, addresses, cities, provinces, postal codes.
 * Every function returns { ok, value, error } so callers can tell the customer exactly what to fix.
 */
import { normalizePhone } from './phone.js';

export const PROVINCES = [
  'Punjab', 'Sindh', 'Khyber Pakhtunkhwa', 'Balochistan', 'Islamabad Capital Territory', 'Gilgit-Baltistan', 'Azad Jammu and Kashmir',
];

const PROVINCE_ALIASES = {
  punjab: 'Punjab', panjab: 'Punjab', 'پنجاب': 'Punjab',
  sindh: 'Sindh', sind: 'Sindh', 'سندھ': 'Sindh',
  kpk: 'Khyber Pakhtunkhwa', kp: 'Khyber Pakhtunkhwa', nwfp: 'Khyber Pakhtunkhwa', 'khyber pakhtunkhwa': 'Khyber Pakhtunkhwa',
  'khyber pakhtoonkhwa': 'Khyber Pakhtunkhwa', 'khyber pukhtunkhwa': 'Khyber Pakhtunkhwa', khyber: 'Khyber Pakhtunkhwa',
  'خیبر پختونخوا': 'Khyber Pakhtunkhwa', 'خیبرپختونخوا': 'Khyber Pakhtunkhwa',
  balochistan: 'Balochistan', baluchistan: 'Balochistan', 'بلوچستان': 'Balochistan',
  islamabad: 'Islamabad Capital Territory', ict: 'Islamabad Capital Territory', 'islamabad capital territory': 'Islamabad Capital Territory',
  'federal capital': 'Islamabad Capital Territory', 'اسلام آباد': 'Islamabad Capital Territory',
  gb: 'Gilgit-Baltistan', 'gilgit baltistan': 'Gilgit-Baltistan', 'gilgit-baltistan': 'Gilgit-Baltistan', 'گلگت بلتستان': 'Gilgit-Baltistan',
  ajk: 'Azad Jammu and Kashmir', 'azad kashmir': 'Azad Jammu and Kashmir', 'azad jammu and kashmir': 'Azad Jammu and Kashmir',
  'azad jammu & kashmir': 'Azad Jammu and Kashmir', 'آزاد کشمیر': 'Azad Jammu and Kashmir',
};

// Major cities and their province; used to fill the province when the customer only gives a city.
const CITY_PROVINCE = {
  Punjab: ['lahore', 'faisalabad', 'rawalpindi', 'multan', 'gujranwala', 'sialkot', 'bahawalpur', 'sargodha', 'sheikhupura', 'jhang',
    'gujrat', 'kasur', 'rahim yar khan', 'sahiwal', 'okara', 'wah cantt', 'dera ghazi khan', 'dg khan', 'chiniot', 'kamoke', 'mandi bahauddin',
    'jhelum', 'sadiqabad', 'khanewal', 'hafizabad', 'muzaffargarh', 'khanpur', 'gojra', 'bahawalnagar', 'muridke', 'pakpattan', 'jaranwala',
    'chishtian', 'daska', 'vehari', 'attock', 'mianwali', 'bhakkar', 'layyah', 'lodhran', 'narowal', 'toba tek singh', 'khushab', 'chakwal',
    'taxila', 'murree', 'burewala', 'kharian', 'wazirabad', 'arifwala', 'kot addu', 'rajanpur', 'nankana sahib', 'pattoki', 'raiwind'],
  Sindh: ['karachi', 'hyderabad', 'sukkur', 'larkana', 'nawabshah', 'shaheed benazirabad', 'mirpur khas', 'mirpurkhas', 'jacobabad',
    'shikarpur', 'khairpur', 'dadu', 'thatta', 'badin', 'tando adam', 'tando allahyar', 'umerkot', 'ghotki', 'sanghar', 'kotri', 'matiari'],
  'Khyber Pakhtunkhwa': ['peshawar', 'mardan', 'abbottabad', 'mingora', 'swat', 'kohat', 'dera ismail khan', 'di khan', 'mansehra',
    'swabi', 'nowshera', 'charsadda', 'bannu', 'haripur', 'chitral', 'dir', 'timergara', 'karak', 'hangu', 'lakki marwat', 'batkhela',
    'malakand', 'tank', 'buner', 'shangla', 'parachinar', 'landi kotal'],
  Balochistan: ['quetta', 'turbat', 'khuzdar', 'gwadar', 'hub', 'chaman', 'sibi', 'zhob', 'loralai', 'kalat', 'mastung', 'nushki',
    'dera murad jamali', 'pishin', 'kharan', 'panjgur', 'usta muhammad'],
  'Islamabad Capital Territory': ['islamabad'],
  'Gilgit-Baltistan': ['gilgit', 'skardu', 'hunza', 'chilas', 'ghizer', 'khaplu'],
  'Azad Jammu and Kashmir': ['muzaffarabad', 'mirpur', 'kotli', 'rawalakot', 'bagh', 'bhimber', 'pallandri'],
};
const CITY_INDEX = new Map();
for (const [province, cities] of Object.entries(CITY_PROVINCE)) for (const c of cities) CITY_INDEX.set(c, province);

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const LETTER = /\p{L}/u;

export function validateName(input) {
  const v = clean(input);
  if (!v) return { ok: false, error: 'missing' };
  if (/\d/.test(v)) return { ok: false, value: v, error: 'The name should not contain numbers.' };
  if (v.length > 60) return { ok: false, value: v, error: 'The name is too long.' };
  const words = v.split(' ').filter((w) => LETTER.test(w));
  if (words.length < 2 || v.replace(/[^\p{L}]/gu, '').length < 4) {
    return { ok: false, value: v, error: 'Please give the full name (first and last name) for the parcel.' };
  }
  return { ok: true, value: v };
}

/** Pakistani mobile number, normalised to 923XXXXXXXXX. Couriers need a mobile they can call. */
export function validateMobile(input) {
  const raw = clean(input);
  if (!raw) return { ok: false, error: 'missing' };
  const d = normalizePhone(raw);
  if (/^923\d{9}$/.test(d)) return { ok: true, value: d };
  return { ok: false, value: raw, error: 'Please give a Pakistani mobile number like 03XX XXXXXXX.' };
}

/** WhatsApp number may be any international number (10-15 digits). */
export function validateWhatsApp(input) {
  const raw = clean(input);
  if (!raw) return { ok: false, error: 'missing' };
  const d = normalizePhone(raw);
  if (/^\d{10,15}$/.test(d)) return { ok: true, value: d };
  return { ok: false, value: raw, error: 'The WhatsApp number looks invalid.' };
}

export function validateAddress(input, city) {
  const v = clean(input);
  if (!v) return { ok: false, error: 'missing' };
  const words = v.split(' ').filter((w) => LETTER.test(w) || /\d/.test(w));
  const onlyCity = city && v.toLowerCase().replace(/[^\p{L}\s]/gu, '').trim() === clean(city).toLowerCase();
  if (v.length < 10 || words.length < 3 || onlyCity) {
    return { ok: false, value: v, error: 'Please give the complete address: house/flat number, street, area or mohalla.' };
  }
  if (v.length > 300) return { ok: false, value: v, error: 'The address is too long.' };
  return { ok: true, value: v };
}

export function validateCity(input) {
  const v = clean(input).replace(/[.,]+$/, '');
  if (!v) return { ok: false, error: 'missing' };
  if (v.length < 2 || v.length > 50 || /\d/.test(v) || !LETTER.test(v)) return { ok: false, value: v, error: 'Please give the city name.' };
  return { ok: true, value: v.replace(/\b\p{Ll}/gu, (c) => c.toUpperCase()) };
}

export function normalizeProvince(input) {
  const v = clean(input).toLowerCase().replace(/\bprovince\b/g, '').replace(/[.]/g, '').trim();
  if (!v) return null;
  if (PROVINCE_ALIASES[v]) return PROVINCE_ALIASES[v];
  const exact = PROVINCES.find((p) => p.toLowerCase() === v);
  return exact || null;
}

export function provinceForCity(city) {
  return CITY_INDEX.get(clean(city).toLowerCase()) || null;
}

export function validateProvince(input, city) {
  const given = clean(input);
  if (given) {
    const p = normalizeProvince(given);
    if (!p) return { ok: false, value: given, error: `Province must be one of: ${PROVINCES.join(', ')}.` };
    return { ok: true, value: p };
  }
  const inferred = city ? provinceForCity(city) : null;
  if (inferred) return { ok: true, value: inferred, inferred: true };
  return { ok: false, error: 'missing' };
}

export function validatePostalCode(input) {
  const v = clean(input).replace(/\s/g, '');
  if (!v) return { ok: true, value: null };
  if (/^\d{5}$/.test(v)) return { ok: true, value: v };
  return { ok: false, value: v, error: 'Postal code must be 5 digits (optional).' };
}
