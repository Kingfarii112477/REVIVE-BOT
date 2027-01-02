import 'dotenv/config';

function bool(v, def = false) {
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
}
function int(v, def) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
}

const env = process.env;
const isProduction = env.NODE_ENV === 'production';
// Set by the Netlify Functions entry files: many short-lived copies of the app instead of one server.
const serverless = bool(env.REVIVE_SERVERLESS);

/**
 * Every copy opens its own database connections. Supabase's session pooler (port 5432) allows only a few in total;
 * its transaction pooler (port 6543, same address and password) is made for this.
 */
export function databaseUrlFor(url, isServerless) {
  return isServerless ? url.replace(/(\.pooler\.supabase\.com):5432(?=[/?]|$)/, '$1:6543') : url;
}

export const config = {
  env: env.NODE_ENV || 'development',
  isProduction,
  isTest: env.NODE_ENV === 'test',
  port: int(env.PORT, 3000),
  appBaseUrl: (env.APP_BASE_URL || `http://localhost:${int(env.PORT, 3000)}`).replace(/\/$/, ''),
  trustProxy: int(env.TRUST_PROXY, isProduction ? 1 : 0),

  serverless,
  databaseUrl: databaseUrlFor(env.DATABASE_URL || '', serverless),
  databaseSsl: env.DATABASE_SSL ? bool(env.DATABASE_SSL) : /supabase\.(co|com)/.test(env.DATABASE_URL || ''),
  databasePoolMax: int(env.DATABASE_POOL_MAX, serverless ? 3 : 5),

  jwtSecret: env.JWT_SECRET || '',
  adminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
  adminPassword: env.ADMIN_PASSWORD || '',
  cronSecret: env.CRON_SECRET || '',
  loginRateLimit: int(env.LOGIN_RATE_LIMIT, 10), // attempts per 15 minutes per IP
  apiRateLimit: int(env.API_RATE_LIMIT, 300), // dashboard requests per minute per IP
  metaCheckRateLimit: int(env.META_CHECK_RATE_LIMIT, 20), // connect / check a WhatsApp number, per minute per IP
  shopLimitFactor: int(env.SHOP_LIMIT_FACTOR, 1), // the limits of the public shop, multiplied (tests log in many times)
  aiRateLimit: int(env.AI_RATE_LIMIT, 30), // AI questions from the dashboard, per minute per IP

  gemini: {
    apiKey: env.GEMINI_API_KEY || '',
    paidApiKey: env.GEMINI_PAID_API_KEY || '', // of another project, with billing; used only when the free limits are full
    model: env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    // Used when the main model is rate-limited or overloaded. Free-tier limits are counted per model.
    fallbackModel: env.GEMINI_FALLBACK_MODEL ?? 'gemini-3.1-flash-lite',
    apiBase: (env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, ''),
    timeoutMs: int(env.GEMINI_TIMEOUT_MS, 30000),
  },

  meta: {
    appId: env.META_APP_ID || '',
    // The ads API retires versions faster than WhatsApp's, so it has its own (docs/META_ADS.md).
    adsApiVersion: env.META_ADS_API_VERSION || 'v27.0',
    dialogBase: (env.META_DIALOG_BASE || 'https://www.facebook.com').replace(/\/$/, ''),
  },
  // Netlify sets URL to the site's main address; Facebook Login must return to exactly this address.
  publicUrl: (env.PUBLIC_URL || (env.NETLIFY ? env.URL : '') || '').replace(/\/$/, ''),

  whatsapp: {
    accessToken: env.WHATSAPP_ACCESS_TOKEN || '',
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || '',
    businessAccountId: env.WHATSAPP_BUSINESS_ACCOUNT_ID || '',
    verifyToken: env.WHATSAPP_VERIFY_TOKEN || '',
    appSecret: env.META_APP_SECRET || '',
    apiVersion: env.WHATSAPP_API_VERSION || 'v23.0',
    apiBase: (env.WHATSAPP_API_BASE || 'https://graph.facebook.com').replace(/\/$/, ''),
  },

  cloudinary: {
    cloudName: env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: env.CLOUDINARY_API_KEY || '',
    apiSecret: env.CLOUDINARY_API_SECRET || '',
    folder: env.CLOUDINARY_FOLDER || 'revive-pk/products',
    apiBase: (env.CLOUDINARY_API_BASE || 'https://api.cloudinary.com/v1_1').replace(/\/$/, ''),
    deliveryBase: (env.CLOUDINARY_DELIVERY_BASE || 'https://res.cloudinary.com').replace(/\/$/, ''),
  },

  // Supabase project keys. The backend talks to Supabase Postgres directly via
  // DATABASE_URL; these are optional and only reported on the settings page.
  supabase: {
    url: env.SUPABASE_URL || '',
    anonKey: env.SUPABASE_ANON_KEY || '',
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY || '',
  },

  // Default payment details for the advance delivery charge. Kept in private environment variables
  // (not in the code repository); the owner can change them in Dashboard → Payment settings.
  payment: {
    methodName: env.PAYMENT_METHOD_NAME || 'Easypaisa',
    bankName: env.PAYMENT_BANK_NAME || 'EASYPAISA',
    accountTitle: env.PAYMENT_ACCOUNT_TITLE || '',
    accountNumber: env.PAYMENT_ACCOUNT_NUMBER || '',
    advanceCharge: int(env.ADVANCE_DELIVERY_CHARGE, 520),
  },

  // Reply to option 1 of the welcome message (catalog, group links, team numbers). "\\n" in the value is a line break.
  welcomeReply1: (env.WELCOME_REPLY_1 || '').replace(/\\n/g, '\n').trim(),

  // First values for the shop address and the wholesale price per pair (0 = the team gives the rate). The owner changes them in the dashboard.
  businessAddress: (env.BUSINESS_ADDRESS || '').trim(),
  wholesalePrice: int(env.WHOLESALE_PRICE, 0),
  wholesaleAdvertisedPrice: int(env.WHOLESALE_ADVERTISED_PRICE, 0),

  voice: {
    ttsModel: env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts',
    ttsFallbackModel: env.GEMINI_TTS_FALLBACK_MODEL ?? 'gemini-3.8-flash-lite-tts',
    // Its own model, so listening does not use up the chat model's requests per minute.
    sttModel: env.GEMINI_STT_MODEL || 'gemini-3.1-flash-lite',
    // Native-audio models that speak the voice notes, in order of preference. The text-to-speech models above are the backup.
    liveModels: (env.GEMINI_LIVE_MODELS ?? 'gemini-3.1-flash-live-preview,gemini-3.8-live,gemini-4-live,gemini-2.5-flash-native-audio-latest')
      .split(',').map((s) => s.trim()).filter(Boolean),
    // Uplift AI speaks the Urdu voice notes when its key is set; Gemini stays the backup.
    uplift: {
      apiKey: (env.UPLIFT_API_KEY || env.UPLIFTAI_API_KEY || env.UPLIFT_AI_API_KEY || '').trim(),
      apiBase: (env.UPLIFT_API_BASE || 'https://api.upliftai.org/v1').replace(/\/$/, ''),
      timeoutMs: int(env.UPLIFT_TIMEOUT_MS, 20000),
    },
  },

  inboundDebounceMs: int(env.INBOUND_DEBOUNCE_MS, 2500),
  schedulerIntervalMs: int(env.SCHEDULER_INTERVAL_MS, 10 * 60 * 1000),
  enableScheduler: bool(env.ENABLE_SCHEDULER, true),
  privacyContactEmail: env.PRIVACY_CONTACT_EMAIL || '',
  historyLimit: int(env.AI_HISTORY_LIMIT, 40),
};

export function integrationStatus() {
  return {
    database: Boolean(config.databaseUrl),
    gemini: Boolean(config.gemini.apiKey),
    upliftVoice: Boolean(config.voice.uplift.apiKey),
    whatsapp: Boolean(config.whatsapp.accessToken && config.whatsapp.phoneNumberId),
    whatsappWebhook: Boolean(config.whatsapp.verifyToken && config.whatsapp.appSecret),
    whatsappTemplates: Boolean(config.whatsapp.accessToken && config.whatsapp.businessAccountId),
    cloudinary: Boolean(config.cloudinary.cloudName && config.cloudinary.apiKey && config.cloudinary.apiSecret),
    supabaseKeys: Boolean(config.supabase.url),
  };
}

/**
 * Fail fast on settings the server cannot run without. WhatsApp settings are
 * only warned about: the webhook refuses all traffic until they are set, so the
 * dashboard can go live before the Meta app is ready. Returns the warnings.
 */
export function assertRequiredConfig() {
  const missing = [];
  if (!config.databaseUrl) missing.push('DATABASE_URL');
  if (!config.jwtSecret || config.jwtSecret.length < 32) missing.push('JWT_SECRET (min 32 chars)');
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
  const warnings = [];
  if (config.isProduction) {
    if (!config.whatsapp.appSecret) warnings.push('META_APP_SECRET is not set: WhatsApp webhook POSTs are rejected (503)');
    if (!config.whatsapp.verifyToken) warnings.push('WHATSAPP_VERIFY_TOKEN is not set: Meta webhook verification will fail');
  }
  return warnings;
}
