import { many, one, query } from '../db/pool.js';

export const WELCOME_MESSAGE = `Assalam-o-Alaikum! 👋 Welcome to REVIVE PK ♻️

Looking for premium imported shoes?

We offer carefully selected A-grade imported footwear at affordable prices.

Are you shopping for yourself or looking for wholesale stock?`;

/** Default automation settings. Stored overrides live in automation_settings. */
export const DEFAULT_SETTINGS = {
  welcome_enabled: true,
  welcome_message: WELCOME_MESSAGE,
  ai_enabled: true,
  ai_model: '', // empty = GEMINI_MODEL env var
  ai_temperature: 0.6,
  ai_extra_instructions: '',
  business_info:
    'REVIVE PK sells premium imported pre-loved (second-hand) A-grade original footwear and fashion. ' +
    'Retail single pairs and wholesale bulk stock. Nationwide delivery across Pakistan by courier. ' +
    'Cash on Delivery (COD) is available subject to courier and location availability. Bank transfer is also accepted.',
  delivery_info:
    'Delivery charges and delivery time depend on the city and courier. Our team confirms them after the order is placed.',
  bank_details: '',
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
  order_update_template_name: '',
  order_update_template_language: 'en',
  handover_keywords: ['human', 'agent', 'representative', 'insaan', 'banda', 'manager', 'call me', 'delete my data'],
  opt_out_keywords: ['stop', 'unsubscribe', 'band karo', 'block'],
  opt_in_keywords: ['start', 'subscribe'],
};

const TYPES = {
  boolean: ['welcome_enabled', 'ai_enabled', 'notify_admin_whatsapp', 'followup_enabled', 'order_update_notifications'],
  number: ['ai_temperature', 'followup_delay_hours', 'followup_max_count', 'owner_reply_pause_hours'],
  array: ['handover_keywords', 'opt_out_keywords', 'opt_in_keywords'],
};

/** Character limits for text settings; anything not listed allows DEFAULT_TEXT_MAX. */
export const DEFAULT_TEXT_MAX = 4000;
export const TEXT_MAX = { ai_extra_instructions: 20000 };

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

export function validateSettingsPatch(patch) {
  const clean = {};
  const errors = [];
  for (const [key, value] of Object.entries(patch || {})) {
    if (!(key in DEFAULT_SETTINGS)) {
      errors.push(`Unknown setting: ${key}`);
      continue;
    }
    if (TYPES.boolean.includes(key)) {
      if (typeof value !== 'boolean') errors.push(`${key} must be true/false`);
      else clean[key] = value;
    } else if (TYPES.number.includes(key)) {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) errors.push(`${key} must be a non-negative number`);
      else if (key === 'ai_temperature' && n > 2) errors.push('ai_temperature must be between 0 and 2');
      else if (key === 'owner_reply_pause_hours' && n > 72) errors.push('owner_reply_pause_hours must be 0-72');
      else if (key === 'followup_delay_hours' && (n < 1 || n > 23)) errors.push('followup_delay_hours must be 1-23 (inside the 24h window)');
      else clean[key] = n;
    } else if (TYPES.array.includes(key)) {
      if (!Array.isArray(value)) errors.push(`${key} must be a list`);
      else clean[key] = value.map((v) => String(v).trim().toLowerCase()).filter(Boolean).slice(0, 50);
    } else {
      const max = TEXT_MAX[key] || DEFAULT_TEXT_MAX;
      if (typeof value !== 'string' || value.length > max) errors.push(`${key} must be text (max ${max} chars)`);
      else clean[key] = value;
    }
  }
  return { clean, errors };
}

export async function updateSettings(patch, adminId) {
  for (const [key, value] of Object.entries(patch)) {
    await query(
      `insert into automation_settings (key, value, updated_by, updated_at) values ($1, $2, $3, now())
       on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
      [key, JSON.stringify(value), adminId || null],
    );
  }
  invalidateSettings();
  return getSettings({ fresh: true });
}

export async function getSettingRow(key) {
  return one('select * from automation_settings where key = $1', [key]);
}
