import { config } from '../config.js';
import { many, one, tx } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { VOICE_LANGUAGES } from '../lib/language.js';
import { UPLIFT_VOICE_IDS } from './upliftVoice.js';

export const WELCOME_MESSAGE = `Assalam o Alaikum! 👋
*REVIVE PK* mein khush aamdeed ❤️

Imported A-grade pre-loved branded shoes, poore Pakistan mein delivery 🚚

Aap kya dhoond rahe hain?

1️⃣ Apne liye 1 ya 2 pairs
2️⃣ Wholesale (50+ pairs)
3️⃣ Kuch aur poochna hai

Bas number likh dein, ya seedha apna *size* aur *pasand ka brand* bata dein 👟`;

const WELCOME_REPLY_2 = `Bohat khoob! 🤝 Wholesale ke liye bas 2 cheezein bata dein:

• Kitne pairs chahiye?
• Kis city mein delivery chahiye?

Phir hum aap ko poori detail bhej dete hain.`;

const WELCOME_REPLY_3 = 'Ji zaroor, poochein! 😊 Size, price, delivery ya payment, jo bhi sawal ho.';

/** Default automation settings. Stored overrides live in automation_settings. */
export const DEFAULT_SETTINGS = {
  welcome_enabled: true,
  welcome_message: WELCOME_MESSAGE,
  // Sent word for word when a customer answers the welcome message with 1, 2 or 3 (empty = the AI answers).
  // Reply 1 holds the team's phone numbers and group links, so its default comes from a private environment variable.
  welcome_reply_1: config.welcomeReply1,
  welcome_reply_2: WELCOME_REPLY_2,
  welcome_reply_3: WELCOME_REPLY_3,
  ai_enabled: true,
  ai_model: '', // empty = GEMINI_MODEL env var
  ai_temperature: 0.6,
  ai_extra_instructions: '',
  business_info:
    'REVIVE PK is a Pakistani business that sells premium imported pre-loved (second-hand) footwear. ' +
    'Every pair is used and is sold in the condition described in our inventory (condition grade and notes). ' +
    'We sell single pairs to retail customers and bulk stock to wholesale buyers such as shops and resellers. ' +
    'Customers order on WhatsApp, and we deliver all over Pakistan by courier.',
  // Given to customers who ask where the shop is or want to visit (empty = the team answers).
  business_address: config.businessAddress,
  bundle_enabled: false,
  bundle_two_pairs_percent: 5,
  bundle_three_pairs_percent: 10,
  min_profit_margin_percent: 35,
  delivery_info:
    'We deliver all over Pakistan by courier. Every order has a delivery charge that is paid in advance; ' +
    'the price of the shoes is paid in cash to the rider on delivery (COD). ' +
    "Delivery time depends on the city and the courier. We don't promise a number of days or a date. " +
    'When the order is dispatched, the customer gets a WhatsApp update with the courier name, and the tracking number when available.',
  handover_message:
    'Thank you! 🙏 I am connecting you with a REVIVE PK team member. They will reply here shortly.',
  human_mode_auto_reply: '',
  admin_whatsapp_number: '',
  // Number shown in marketing click-to-WhatsApp links (empty = use the WhatsApp Cloud API number).
  public_whatsapp_number: '',
  notify_admin_whatsapp: false,
  // Hours after your last reply from the WhatsApp Business app before the AI answers that chat again (0 = stay paused until resumed in the dashboard).
  owner_reply_pause_hours: 3,
  followup_enabled: true,
  followup_delay_hours: 6,
  followup_max_count: 1,
  followup_message:
    'Assalam-o-Alaikum! 😊 Just checking in from REVIVE PK ♻️. Did you find the pair you were looking for? I can share more options anytime.',
  followup_template_name: '',
  followup_template_language: 'en',
  order_update_notifications: true,
  // Wholesale: what the lot contains (stated as fact for min to max pairs) and the refundable token payment.
  wholesale_lot_info:
    'The wholesale lot is a mixed lot of imported pre-loved shoes. It has every size from 37 to 49 and every type of shoe ' +
    '(sneakers, running, casual, formal, boots, sandals and more). Quality: heavy A+ grade and A grade only, no B or C grade; ' +
    'clean and wearable, no torn, damaged or expired pairs.',
  // Price per pair of the lot (0 = the team gives the rate) and the advertised price it is compared with (0 = none).
  wholesale_price: config.wholesalePrice,
  wholesale_advertised_price: config.wholesaleAdvertisedPrice,
  wholesale_min_pairs: 50,
  wholesale_max_pairs: 500,
  // The buyer picks one of the two amounts (the same number twice = one fixed amount).
  wholesale_token_small: 500,
  wholesale_token_large: 1000,
  order_update_template_name: '',
  order_update_template_language: 'en',
  handover_keywords: ['human', 'agent', 'representative', 'insaan', 'banda', 'manager', 'call me', 'delete my data'],
  opt_out_keywords: ['stop', 'unsubscribe', 'band karo', 'block'],
  opt_in_keywords: ['start', 'subscribe'],

  // Advance payment (delivery charge paid before dispatch, product price paid in cash on delivery).
  // Defaults come from private environment variables; changes need the payment_settings permission
  // and the admin's password, and are recorded in settings_audit.
  payment_method_name: config.payment.methodName,
  payment_bank_name: config.payment.bankName,
  payment_account_title: config.payment.accountTitle,
  payment_account_number: config.payment.accountNumber,
  advance_delivery_charge: config.payment.advanceCharge,
  payment_instructions: '',
  // WhatsApp number that gets the dispatch slip of every confirmed order (empty = dashboard only).
  dispatch_whatsapp_number: '',
  // Unpaid orders still being put together are cancelled after this many days of silence.
  order_abandon_days: 3,
  // Payment screenshots are deleted after this many days (their fingerprint is kept to block reuse).
  payment_proof_retention_days: 90,

  // Shared automation for every WhatsApp account.
  low_stock_alerts: true,
  vip_enabled: true,
  vip_min_orders: 3, // confirmed orders (0 = rule off)
  vip_min_spend: 50000, // rupees (0 = rule off)

  // Product photos sent for one product (WhatsApp sends each photo as its own message).
  photo_max_per_product: 10,

  // Voice agent. Replies are spoken only in languages that passed the provider test (Voice settings page).
  voice_enabled: true,
  voice_transcribe_incoming: true,
  voice_reply_mode: 'voice', // text | voice | text_voice
  voice_reply_when: 'customer_voice', // customer_voice | always
  voice_gender: 'female',
  voice_name: '', // empty = default voice for the gender
  voice_uplift_voice: '', // Uplift AI voice for Urdu; empty = default for the gender, off = Gemini speaks Urdu too
  voice_language_mode: 'auto', // auto = customer's language; fixed = voice_preferred_language
  voice_preferred_language: 'ur',
  voice_accent: 'pakistani', // pakistani | neutral (a speaking-style instruction, not a separate voice)
  voice_speed: 'normal', // slow | normal | fast
  voice_pitch: 'medium', // low | medium | high
  voice_style: 'conversational', // conversational | clear | expressive
  voice_response_length: 'short', // short | medium
  voice_tts_model: '', // empty = GEMINI_TTS_MODEL (gemini-3.8-flash-tts)
  voice_stt_model: '', // empty = GEMINI_STT_MODEL
};

/** Gemini prebuilt TTS voices (provider list). The gender is how Google describes each voice. */
export const VOICE_NAMES = {
  female: ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Autonoe', 'Callirrhoe', 'Despina', 'Erinome', 'Laomedeia', 'Achernar', 'Gacrux',
    'Pulcherrima', 'Sulafat', 'Vindemiatrix'],
  male: ['Charon', 'Puck', 'Fenrir', 'Orus', 'Iapetus', 'Enceladus', 'Umbriel', 'Algieba', 'Algenib', 'Rasalgethi', 'Alnilam',
    'Schedar', 'Achird', 'Zubenelgenubi', 'Sadachbia', 'Sadaltager'],
};
export const DEFAULT_VOICE = { female: 'Kore', male: 'Charon' };

const ENUMS = {
  voice_reply_mode: ['text', 'voice', 'text_voice'],
  voice_reply_when: ['customer_voice', 'always'],
  voice_gender: ['female', 'male'],
  voice_language_mode: ['auto', 'fixed'],
  voice_preferred_language: VOICE_LANGUAGES,
  voice_accent: ['pakistani', 'neutral'],
  voice_speed: ['slow', 'normal', 'fast'],
  voice_pitch: ['low', 'medium', 'high'],
  voice_style: ['conversational', 'clear', 'expressive'],
  voice_response_length: ['short', 'medium'],
};

const NUMBER_RANGES = {
  wholesale_min_pairs: [1, 10000],
  wholesale_max_pairs: [1, 100000],
  wholesale_price: [0, 1_000_000],
  wholesale_advertised_price: [0, 1_000_000],
  wholesale_token_small: [100, 1_000_000],
  wholesale_token_large: [100, 1_000_000],
  ai_temperature: [0, 2],
  followup_delay_hours: [1, 23],
  followup_max_count: [0, 10],
  owner_reply_pause_hours: [0, 72],
  advance_delivery_charge: [0, 10000],
  order_abandon_days: [1, 30],
  payment_proof_retention_days: [7, 365],
  photo_max_per_product: [1, 20],
  bundle_two_pairs_percent: [0, 30],
  bundle_three_pairs_percent: [0, 30],
  min_profit_margin_percent: [10, 90],
  vip_min_orders: [0, 100],
  vip_min_spend: [0, 100_000_000],
};

/** Settings that change what customers are asked to pay, or where. */
export const PAYMENT_KEYS = ['payment_method_name', 'payment_bank_name', 'payment_account_title', 'payment_account_number',
  'advance_delivery_charge', 'payment_instructions', 'wholesale_price', 'wholesale_advertised_price', 'wholesale_token_small', 'wholesale_token_large'];

/** The token amounts a wholesale buyer can choose from, smallest first. */
export const tokenChoices = (settings) =>
  [...new Set([settings.wholesale_token_small, settings.wholesale_token_large].map(Number))].sort((a, b) => a - b);

/** What this many pairs of the lot cost, or null when the owner set no price. */
export const lotTotal = (settings, pairs) => (settings.wholesale_price > 0 && pairs ? pairs * settings.wholesale_price : null);

/** Which permission a settings key needs. */
export function settingPermission(key) {
  if (PAYMENT_KEYS.includes(key)) return 'payment_settings';
  if (key.startsWith('voice_')) return 'voice_settings';
  return 'ai_settings';
}

const TYPES = {
  boolean: ['welcome_enabled', 'ai_enabled', 'notify_admin_whatsapp', 'followup_enabled', 'order_update_notifications',
    'voice_enabled', 'voice_transcribe_incoming', 'bundle_enabled', 'low_stock_alerts', 'vip_enabled'],
  number: Object.keys(NUMBER_RANGES),
  array: ['handover_keywords', 'opt_out_keywords', 'opt_in_keywords'],
};

/** Character limits for text settings; anything not listed allows DEFAULT_TEXT_MAX. */
export const DEFAULT_TEXT_MAX = 4000;
export const TEXT_MAX = {
  ai_extra_instructions: 20000, business_address: 300, payment_method_name: 40, payment_bank_name: 60, payment_account_title: 80,
  payment_account_number: 34, payment_instructions: 1000, dispatch_whatsapp_number: 20, voice_name: 30, voice_uplift_voice: 40, voice_tts_model: 60,
  voice_stt_model: 60,
};

let cache = null;
let cacheAt = 0;
const CACHE_MS = 15000;

export async function getSettings({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cacheAt < CACHE_MS) return cache;
  const rows = await many('select key, value from automation_settings');
  const merged = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.key in DEFAULT_SETTINGS) merged[r.key] = r.value;
  cache = merged;
  cacheAt = Date.now();
  return merged;
}

export function invalidateSettings() {
  cache = null;
}

/** Settings that no longer exist; older dashboards may still send them, so they are accepted and ignored. */
const RETIRED_KEYS = ['bank_details', 'wholesale_token_amount'];

export function validateSettingsPatch(patch) {
  const clean = {};
  const errors = [];
  for (const [key, value] of Object.entries(patch || {})) {
    if (RETIRED_KEYS.includes(key)) continue;
    if (!(key in DEFAULT_SETTINGS)) {
      errors.push(`Unknown setting: ${key}`);
      continue;
    }
    if (TYPES.boolean.includes(key)) {
      if (typeof value !== 'boolean') errors.push(`${key} must be true/false`);
      else clean[key] = value;
    } else if (TYPES.number.includes(key)) {
      const n = Number(value);
      const [min, max] = NUMBER_RANGES[key];
      if (value === '' || value === null || !Number.isFinite(n) || n < min || n > max) {
        errors.push(key === 'followup_delay_hours'
          ? 'followup_delay_hours must be 1-23 (inside the 24h window)'
          : `${key} must be a number from ${min} to ${max}`);
      } else clean[key] = n;
    } else if (TYPES.array.includes(key)) {
      if (!Array.isArray(value)) errors.push(`${key} must be a list`);
      else clean[key] = value.map((v) => String(v).trim().toLowerCase()).filter(Boolean).slice(0, 50);
    } else if (ENUMS[key]) {
      if (!ENUMS[key].includes(value)) errors.push(`${key} must be one of: ${ENUMS[key].join(', ')}`);
      else clean[key] = value;
    } else {
      const max = TEXT_MAX[key] || DEFAULT_TEXT_MAX;
      if (typeof value !== 'string' || value.length > max) {
        errors.push(`${key} must be text (max ${max} chars)`);
        continue;
      }
      const v = PAYMENT_KEYS.includes(key) || key.startsWith('voice_') || key === 'dispatch_whatsapp_number' ? value.trim() : value;
      if (key === 'payment_account_number' && v && !/^[A-Za-z0-9][A-Za-z0-9 -]{3,33}$/.test(v)) {
        errors.push('payment_account_number may contain only letters, digits, spaces and dashes');
      } else if (key === 'voice_name' && v && ![...VOICE_NAMES.female, ...VOICE_NAMES.male].includes(v)) {
        errors.push('voice_name is not a known voice');
      } else if (key === 'voice_uplift_voice' && v && v !== 'off' && !UPLIFT_VOICE_IDS.includes(v)) {
        errors.push('voice_uplift_voice is not a known voice');
      } else if ((key === 'voice_tts_model' || key === 'voice_stt_model') && v && !/^[a-z0-9][a-z0-9.-]+$/.test(v)) {
        errors.push(`${key} is not a valid model name`);
      } else if (key === 'dispatch_whatsapp_number' && v && !/^\+?[0-9 -]{10,20}$/.test(v)) {
        errors.push('dispatch_whatsapp_number must be a phone number');
      } else clean[key] = v;
    }
  }
  return { clean, errors };
}

/**
 * Save the shared settings for all accounts. Every real change is recorded in settings_audit (who, when,
 * old and new value) and as a new version in config_versions.
 * expectedVersion: the version the editor was looking at; when someone saved in between, nothing is overwritten.
 */
export async function updateSettings(patch, adminId, { expectedVersion, note } = {}) {
  const changed = [];
  await tx(async (c) => {
    // One save at a time, on whichever server instance.
    await c.query('select pg_advisory_xact_lock(727275)');
    const before = { ...DEFAULT_SETTINGS };
    for (const r of (await c.query('select key, value from automation_settings')).rows) if (r.key in DEFAULT_SETTINGS) before[r.key] = r.value;
    if (expectedVersion !== undefined && expectedVersion !== null) {
      const { rows } = await c.query(
        `select v.changed_keys, u.name from config_versions v left join admin_users u on u.id = v.changed_by where v.id > $1`, [expectedVersion]);
      const clash = rows.filter((v) => v.changed_keys.some((k) => k in patch));
      if (clash.length) {
        throw new HttpError(409, `${clash[0].name || 'Someone'} changed ${clash[0].changed_keys.filter((k) => k in patch).join(', ').replace(/_/g, ' ')} while you were editing. Reload the page and make your change again.`);
      }
    }
    for (const [key, value] of Object.entries(patch)) {
      await c.query(
        `insert into automation_settings (key, value, updated_by, updated_at) values ($1, $2, $3, now())
         on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
        [key, JSON.stringify(value), adminId || null],
      );
      if (JSON.stringify(before[key]) !== JSON.stringify(value)) {
        changed.push(key);
        await c.query('insert into settings_audit (key, old_value, new_value, changed_by) values ($1, $2, $3, $4)', [
          key, JSON.stringify(before[key] ?? null), JSON.stringify(value), adminId || null,
        ]);
      }
    }
    const versioned = changed.filter((k) => !PAYMENT_KEYS.includes(k));
    if (versioned.length) {
      const { rows } = await c.query('select 1 from config_versions limit 1');
      // The very first save also keeps the state before it, so it can be brought back.
      if (!rows.length) {
        await c.query(`insert into config_versions (changed_keys, snapshot, note) values ('{}', $1, 'Before the first recorded change')`, [JSON.stringify(versionable(before))]);
      }
      await c.query('insert into config_versions (changed_keys, snapshot, note, changed_by) values ($1, $2, $3, $4)', [
        versioned, JSON.stringify(versionable({ ...before, ...patch })), note || null, adminId || null,
      ]);
    }
  });
  invalidateSettings();
  // A copy (the cached object must not change); `changed` lists the keys whose value changed.
  const after = { ...(await getSettings({ fresh: true })) };
  Object.defineProperty(after, 'changed', { value: changed, enumerable: false });
  return after;
}

/** Payment details are never part of a version: they change only on the payment page, with the password. */
const versionable = (settings) => Object.fromEntries(Object.entries(settings).filter(([k]) => k in DEFAULT_SETTINGS && !PAYMENT_KEYS.includes(k)));

export async function currentVersion() {
  return Number((await one('select coalesce(max(id), 0) as v from config_versions')).v);
}

export async function listVersions({ limit = 50 } = {}) {
  return many(
    `select v.id, v.changed_keys, v.note, v.created_at, u.name as changed_by_name from config_versions v
       left join admin_users u on u.id = v.changed_by order by v.id desc limit $1`,
    [Math.min(Number(limit) || 50, 200)],
  );
}

/** What bringing back a version would change: [{ key, now, then }]. */
export async function compareVersion(id) {
  const v = await one('select * from config_versions where id = $1', [id]);
  if (!v) throw new HttpError(404, 'Version not found');
  const now = await getSettings({ fresh: true });
  const { clean } = validateSettingsPatch(Object.fromEntries(Object.entries(v.snapshot).filter(([k]) => k in DEFAULT_SETTINGS && !PAYMENT_KEYS.includes(k))));
  return Object.entries(clean).filter(([k, val]) => JSON.stringify(now[k]) !== JSON.stringify(val)).map(([key, then]) => ({ key, now: now[key], then }));
}

export async function listSettingsAudit({ keys, limit = 50 } = {}) {
  return many(
    `select a.id, a.key, a.old_value, a.new_value, a.created_at, u.name as changed_by_name, u.email as changed_by_email
       from settings_audit a left join admin_users u on u.id = a.changed_by
      ${keys?.length ? 'where a.key = any($1)' : ''} order by a.created_at desc, a.id desc limit ${Math.min(Number(limit) || 50, 200)}`,
    keys?.length ? [keys] : [],
  );
}

/** The payment account customers are told to pay into (null when it is not fully configured). */
export function paymentAccount(settings) {
  const account = {
    method: String(settings.payment_method_name || '').trim(),
    bank: String(settings.payment_bank_name || '').trim(),
    title: String(settings.payment_account_title || '').trim(),
    number: String(settings.payment_account_number || '').trim(),
    amount: Number(settings.advance_delivery_charge),
    instructions: String(settings.payment_instructions || '').trim(),
  };
  if (!account.method || !account.title || !account.number || !Number.isFinite(account.amount)) return null;
  return account;
}

export async function getSettingRow(key) {
  return one('select * from automation_settings where key = $1', [key]);
}
