/**
 * Language helpers for chat and voice.
 * Codes: en, ur (Urdu script), roman_urdu (Urdu written in English letters), hi, ps, fa, brh.
 */

export const LANGUAGES = {
  en: { name: 'English', native: 'English', tts: 'en', speech: 'English' },
  ur: { name: 'Urdu', native: 'اردو', tts: 'ur', speech: 'Urdu' },
  roman_urdu: { name: 'Roman Urdu', native: 'Roman Urdu', tts: 'ur', speech: 'Urdu' },
  hi: { name: 'Hindi', native: 'हिन्दी', tts: 'hi', speech: 'Hindi' },
  ps: { name: 'Pashto', native: 'پښتو', tts: 'ps', speech: 'Pashto' },
  fa: { name: 'Persian', native: 'فارسی', tts: 'fa', speech: 'Persian' },
  brh: { name: 'Brahui', native: 'براہوئی', tts: 'brh', speech: 'Brahui' },
};

/** Languages a voice reply can be generated in (Roman Urdu is spoken as Urdu). */
export const VOICE_LANGUAGES = ['en', 'ur', 'hi', 'ps', 'fa', 'brh'];

// Older profiles stored long names.
const ALIASES = {
  english: 'en', urdu: 'ur', roman_urdu: 'roman_urdu', 'roman urdu': 'roman_urdu', hindi: 'hi', pashto: 'ps', pushto: 'ps',
  persian: 'fa', farsi: 'fa', dari: 'fa', brahui: 'brh',
};

export function normalizeLanguage(code) {
  if (!code) return null;
  const c = String(code).trim().toLowerCase();
  if (LANGUAGES[c]) return c;
  return ALIASES[c] || null;
}

export function languageName(code) {
  return LANGUAGES[normalizeLanguage(code)]?.name || 'Unknown';
}

/** The language a voice reply is spoken in for a chat language. */
export function speechLanguage(code) {
  const c = normalizeLanguage(code);
  return c === 'roman_urdu' ? 'ur' : c;
}

const PASHTO_ONLY = /[ټډړښږځڅڼۍې]/; // letters used in Pashto but not in Urdu or Persian
const URDU_ONLY = /[ٹڈڑےںھہ]/; // Urdu letters absent from Persian
const PERSIAN_WORDS = /(^|\s)(است|این|آن|بله|چه|می|هست|کفش|خیلی|ممنون|سلام علیکم|لطفا|میخواهم|می‌خواهم)(\s|$|[،.؟!])/;
// Words that only Roman Urdu writers use. Words both groups use ("size", "order", "rupees", "price") and
// English words that are also Roman Urdu spellings ("do", "he", "main", "is", "to") are not evidence either way.
const ROMAN_URDU_WORDS = new Set(('hai hain hy ha ka ki ke ko se mein mai mujhe mujhy muje mjhe chahiye chahye chaiye chahiyay chahte chahta ' +
  'kya kia kyun kese kaise kesa kaisa kitne kitna kitni kitny bhai bhi nahi nai nhi nahin han haan ji jee acha accha theek thik apka aapka aap ap ' +
  'hum ham wala wali wale yeh ye woh wo kar kr karo kro krdo kardo dein den dena raha rahi rhe tha thi kab kahan yahan ' +
  'paise pese rupay qeemat kimat saiz joota jota jootay karna krna bhejo bhej mera meri mere salam assalam ' +
  'ne kiya batao bata btao dikhao dikha lena lene milega sakta sakti skta abhi koi aur pehle ' +
  'hoon hun hoga hogi honge phir fir tum tumhara lekin magar zyada zyda thora thoda sochta sochti batata batati dekhta dekhti yaar bohat bohot ' +
  'kaun kaunsa konsa agar warna sirf bilkul milega milegi ayega aayega jayega karunga karoonga lunga loonga').split(' '));
// Common English words that Roman Urdu writers rarely use.
const ENGLISH_WORDS = new Set(('the this that these those you your have has what which where when why how much many can could would ' +
  'will should please want need does did it its an of and for with yes my i we they there any from am was were are hello thanks thank').split(' '));

/**
 * Best-effort language of a piece of customer text, from its script and common words.
 * Returns { language, confident } where language may be 'unclear'.
 */
export function detectLanguage(text) {
  const t = String(text || '').trim();
  if (!t) return { language: 'unclear', confident: false };
  const letters = t.replace(/[^\p{L}]/gu, '');
  if (!letters.length) return { language: 'unclear', confident: false };
  const count = (re) => (t.match(re) || []).length;
  const arabic = count(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g);
  const devanagari = count(/[\u0900-\u097F]/g);
  const latin = count(/[A-Za-z]/g);
  const total = letters.length;
  if (devanagari / total > 0.5) return { language: 'hi', confident: true };
  if (arabic / total > 0.5) {
    if (PASHTO_ONLY.test(t)) return { language: 'ps', confident: true };
    if (URDU_ONLY.test(t)) return { language: 'ur', confident: true };
    if (PERSIAN_WORDS.test(t) || /[ۀ]/.test(t)) return { language: 'fa', confident: true };
    return { language: 'ur', confident: false };
  }
  if (latin / total > 0.5) {
    const words = t.toLowerCase().match(/[a-z]+/g) || [];
    const roman = words.filter((w) => ROMAN_URDU_WORDS.has(w)).length;
    const english = words.filter((w) => ENGLISH_WORDS.has(w)).length;
    if (roman >= 2 && roman > english) return { language: 'roman_urdu', confident: true };
    if (roman >= 1 && english === 0 && words.length <= 3) return { language: 'roman_urdu', confident: false };
    return { language: 'en', confident: english >= 1 && english >= roman };
  }
  return { language: 'unclear', confident: false };
}

const EASTERN_DIGITS = { '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };

export function normalizeDigits(s) {
  return String(s || '').replace(/[۰-۹٠-٩०-९]/g, (d) => EASTERN_DIGITS[d] || d);
}

/**
 * The numbers in a text (prices, sizes, quantities, product IDs), with Urdu/Persian/Hindi digits and
 * thousands separators normalised: "PKR ۵٬۵۰۰، سائز 8" → ['5500', '8'].
 */
export function numbersIn(text) {
  return (normalizeDigits(text).replace(/(\d)٫(\d)/g, '$1.$2').match(/\d+(?:[,٬]\d{3})*(?:\.\d+)?/g) || [])
    .map((n) => n.replace(/[,٬]/g, '').replace(/\.0+$/, ''));
}

/** True when both texts contain exactly the same numbers (order ignored). */
export function sameNumbers(a, b) {
  const x = numbersIn(a).sort();
  const y = numbersIn(b).sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

// Speech recognition sometimes writes a small number as a word: "size 7" → "سائز سات", "Air Force 1" → "Air Force One".
const NUMBER_WORDS = { 1: 'ایک|ون|one|ek', 2: 'دو|ٹو|two|do', 3: 'تین|three|teen', 4: 'چار|four|char', 5: 'پانچ|five|panch', 6: 'چھ|چھہ|six|che|chhe', 7: 'سات|seven|saat',
  8: 'آٹھ|eight|aath', 9: 'نو|nine|nau', 10: 'دس|ten|das', 11: 'گیارہ|eleven|gyarah', 12: 'بارہ|twelve|barah', 13: 'تیرہ|thirteen|terah' };

function hasNumberWord(text, n) {
  const half = n.endsWith('.5');
  const w = NUMBER_WORDS[half ? n.slice(0, -2) : n];
  return Boolean(w) && new RegExp(`(?<!\\p{L})${half ? '(?:ساڑھے|saadhe|sadhe)\\s+' : ''}(?:${w})(?!\\p{L})`, 'u').test(String(text || '').toLowerCase());
}

/**
 * True when `heard` has exactly the numbers of `said`. A number may be digits on one side and the word for exactly
 * that number on the other side; any other difference (5500 / 5900, a missing or an extra number) fails.
 */
export function numbersHeard(said, heard) {
  const extra = numbersIn(heard);
  const missing = numbersIn(said).filter((n) => {
    const at = extra.indexOf(n);
    if (at >= 0) extra.splice(at, 1);
    return at < 0;
  });
  return missing.every((n) => hasNumberWord(heard, n)) && extra.every((n) => hasNumberWord(said, n));
}

/** Text reduced to comparable letters/digits (for the voice round-trip test). */
export function comparableText(s) {
  return normalizeDigits(s)
    .toLowerCase()
    .normalize('NFC')
    .replace(/[\u064B-\u0652\u0670\u093C\u094D]/g, '') // diacritics / nukta / virama
    .replace(/[ي]/g, 'ی').replace(/[ك]/g, 'ک').replace(/[ہۀة]/g, 'ه')
    .replace(/(\d),(\d)/g, '$1$2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** 0..1 character similarity of two texts after normalisation (spaces ignored). */
export function textSimilarity(a, b) {
  const x = [...comparableText(a).replace(/\s/g, '')];
  const y = [...comparableText(b).replace(/\s/g, '')];
  if (!x.length && !y.length) return 1;
  return 1 - levenshtein(x, y) / Math.max(x.length, y.length);
}

const DEVANAGARI = { अ: 'ا', आ: 'آ', इ: 'اِ', ई: 'ای', उ: 'اُ', ऊ: 'او', ए: 'اے', ऐ: 'اے', ओ: 'او', औ: 'او', क: 'ک', ख: 'کھ', ग: 'گ', घ: 'گھ', ङ: 'ن',
  च: 'چ', छ: 'چھ', ज: 'ج', झ: 'جھ', ञ: 'ن', ट: 'ٹ', ठ: 'ٹھ', ड: 'ڈ', ढ: 'ڈھ', ण: 'ن', त: 'ت', थ: 'تھ', द: 'د', ध: 'دھ', न: 'ن', प: 'پ', फ: 'پھ',
  ब: 'ب', भ: 'بھ', म: 'م', य: 'ی', र: 'ر', ल: 'ل', व: 'و', श: 'ش', ष: 'ش', स: 'س', ह: 'ہ', 'ा': 'ا', 'ि': '', 'ी': 'ی', 'ु': '', 'ू': 'و', 'े': 'ے', 'ै': 'ے',
  'ो': 'و', 'ौ': 'و', 'ं': 'ں', 'ँ': 'ں', '्': '', '़': '', 'ः': 'ہ', '।': '۔' };

/** Single Hindi-script words that speech recognition leaves in an Urdu transcript, written in Urdu letters. */
export function urduLetters(text) {
  return String(text || '').normalize('NFD').replace(/[\u0900-\u0965]+/g, (w) => [...w].map((ch) => DEVANAGARI[ch] ?? '').join('')
    .replace(/ے(?=[^\s])/g, 'ی')).normalize('NFC');
}

/**
 * Turn a WhatsApp chat reply into text a speech engine reads naturally:
 * no emojis, formatting marks, links or bullet symbols; prices read as amounts ("Rs. 10,500" → "10500 rupees").
 */
export function speechText(text) {
  const rupees = /[\u0600-\u06FF]/.test(text || '') ? 'روپے' : 'rupees';
  return String(text || '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_~`]/g, '')
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/\b(?:Rs\.?|PKR)\s?(\d+(?:\.\d+)?)(?:\s?\/-)?(?![\d.]*\d|\s*(?:rupees|rupay|rupaye|روپ))/gi, `$1 ${rupees}`)
    .replace(/\b(?:Rs\.?|PKR)\s?(?=\d)/gi, '')
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu, '')
    .replace(/^\s*[•\-–]\s*/gm, '')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[.\s]+/, '')
    .trim();
}
