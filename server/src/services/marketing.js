import { config } from '../config.js';
import { many, one, query } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { formatPKR } from '../lib/format.js';
import { logger } from '../lib/logger.js';
import { isActive, listAccounts } from './accounts.js';
import { generateJson, isGeminiConfigured } from './gemini.js';
import { searchProducts } from './products.js';
import { getSettings } from './settings.js';
import { whatsappFor } from './whatsapp.js';

export const PLATFORMS = ['facebook', 'instagram', 'whatsapp'];
export const CONTENT_TYPES = {
  marketing_post: { label: 'Marketing post', needsProducts: true },
  product_launch: { label: 'Product launch announcement', needsProducts: true },
  retail_ad: { label: 'Retail advertisement', needsProducts: true, audience: 'retail' },
  wholesale_ad: { label: 'Wholesale advertisement', needsProducts: true, audience: 'wholesale' },
  engagement_post: { label: 'Interactive engagement post (poll / question / this-or-that)', needsProducts: false },
  promotional_campaign: { label: 'Promotional campaign (3-post series)', needsProducts: false },
  video_script: { label: 'Short-form video script (Reel / Status)', needsProducts: true },
  product_description: { label: 'Product description', needsProducts: true },
  engagement_questions: { label: 'Customer engagement questions', needsProducts: false },
};
export const LANGUAGES = { english: 'English', urdu: 'Urdu (Urdu script)', roman_urdu: 'Roman Urdu (Urdu written in English letters)' };
export const STYLES = ['professional', 'premium', 'catchy', 'emotional', 'sales_focused', 'interactive', 'wholesale_focused', 'retail_focused'];

const PLATFORM_GUIDE = {
  facebook: 'Facebook post: strong first line, 3-8 short lines, emojis in moderation, clear call to action, 3-8 hashtags at the end.',
  instagram: 'Instagram caption: hook in the first line, short lines with line breaks, emojis, call to action ("DM" or WhatsApp link in bio), 10-20 relevant hashtags.',
  whatsapp: 'WhatsApp message/Status: short and direct, WhatsApp formatting (*bold*, _italic_), no more than 3 hashtags, call to action to reply with the product ID.',
};

const VARIATION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    variations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING', description: 'Internal name for this variation, max 8 words' },
          body: { type: 'STRING', description: 'The ready-to-post text (hashtags NOT included)' },
          hashtags: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Hashtags without spaces, each starting with #' },
          call_to_action: { type: 'STRING' },
          video_script: {
            type: 'ARRAY',
            description: 'Only for video scripts: the scenes in order, otherwise empty',
            items: {
              type: 'OBJECT',
              properties: {
                seconds: { type: 'STRING', description: 'e.g. 0-3s' },
                visual: { type: 'STRING' },
                on_screen_text: { type: 'STRING' },
                voiceover: { type: 'STRING' },
              },
              required: ['seconds', 'visual', 'on_screen_text', 'voiceover'],
            },
          },
        },
        required: ['title', 'body', 'hashtags', 'call_to_action', 'video_script'],
      },
    },
  },
  required: ['variations'],
};

const cachedNumbers = new Map(); // account id -> digits
/**
 * The account that really receives customers: connected, with the newest customer message. An account can look
 * connected while no message arrives (for example after its number was unlinked), so the messages decide.
 */
async function busiestAccount() {
  const usable = (await listAccounts()).filter((a) => isActive(a) && a.status === 'connected').map((a) => a.id);
  if (!usable.length) return 1;
  const row = await one('select account_id from customers where account_id = any($1::int[]) and last_inbound_at is not null order by last_inbound_at desc limit 1', [usable]);
  return Number(row?.account_id || usable[0]);
}

/**
 * Number for click-to-chat links: the chosen account's own number, or without a choice the setting,
 * else the account customers are writing to.
 */
export async function businessWhatsAppNumber(accountId = null) {
  const settings = await getSettings();
  const fromSetting = String(settings.public_whatsapp_number || '').replace(/\D/g, '');
  if (!accountId && fromSetting.length >= 10) return fromSetting;
  const id = accountId || await busiestAccount();
  if (cachedNumbers.has(id)) return cachedNumbers.get(id);
  try {
    const info = await (await whatsappFor(id)).phoneNumberInfo();
    const digits = String(info.display_phone_number || '').replace(/\D/g, '');
    if (digits.length >= 10) cachedNumbers.set(id, digits);
  } catch (err) {
    logger.warn('marketing.number_lookup_failed', { error: err.message });
  }
  return cachedNumbers.get(id) || null;
}

export function whatsappLink(number, text) {
  return number ? `https://wa.me/${number}${text ? `?text=${encodeURIComponent(text)}` : ''}` : null;
}

/**
 * Load the chosen products and refuse anything that must not be advertised:
 * archived, out of stock, or not in the inventory for this audience.
 */
export async function loadAdvertisableProducts(productIds, audience) {
  if (!productIds.length) return [];
  const { items } = await searchProducts({ ids: productIds, includeInactive: true, limit: 20, maxLimit: 20 });
  const byId = new Map(items.map((p) => [Number(p.id), p]));
  const problems = [];
  for (const id of productIds) {
    const p = byId.get(Number(id));
    if (!p) problems.push(`Product #${id} does not exist`);
    else if (!p.active) problems.push(`${p.sku} is archived`);
    else if (p.quantity <= 0) problems.push(`${p.sku} is out of stock`);
    else if (audience === 'wholesale' && !p.is_wholesale) problems.push(`${p.sku} is not in the wholesale inventory`);
    else if (audience === 'retail' && !p.is_retail) problems.push(`${p.sku} is wholesale-only`);
  }
  if (problems.length) throw new HttpError(400, `These products can't be advertised: ${problems.join('; ')}`);
  return productIds.map((id) => byId.get(Number(id)));
}

/** Only verified facts go to the copywriter. Cost price never does. */
export function productFacts(p, { audience, includePrice }) {
  const low = p.quantity <= p.low_stock_threshold;
  return {
    product_id: p.sku,
    name: p.name,
    brand: p.brand || undefined,
    model: p.model || undefined,
    category: p.category || undefined,
    shoe_type: p.shoe_type || undefined,
    for: p.gender || undefined,
    color: p.color || undefined,
    material: p.material || undefined,
    sizes_in_stock: p.sizes.length ? p.sizes : 'ask the team',
    condition_grade: p.condition_grade,
    condition_notes: p.condition_notes || undefined,
    availability: low ? `Only ${p.quantity} left` : 'In stock',
    price: includePrice
      ? audience === 'wholesale'
        ? p.wholesale_price != null
          ? `${formatPKR(p.wholesale_price)} per pair${p.wholesale_min_qty ? `, minimum ${p.wholesale_min_qty} pairs` : ''}`
          : 'Wholesale rate on request (do not state a number)'
        : p.price != null ? formatPKR(p.price) : 'Price on request (do not state a number)'
      : 'Do not mention any price',
    selling_points: p.selling_points?.length ? p.selling_points : undefined,
    description: p.description ? p.description.slice(0, 500) : undefined,
    photos: (p.images || []).length,
    videos: (p.videos || []).length,
  };
}

const PRICE_RE = /(?:rs\.?|pkr|₨)\s*([\d][\d,]*)|([\d][\d,]{2,})\s*(?:rs\b|pkr\b|\/-)/gi;
const LEFT_RE = /only\s+(\d+)\s+(?:pairs?\s+)?left|sirf\s+(\d+)\s+(?:pairs?\s+)?(?:baqi|bachay|left)/gi;

/** Flag prices or stock counts in the text that are not in the inventory data. */
export function checkFacts(text, products, { audience, includePrice }) {
  const warnings = [];
  const allowedPrices = new Set();
  if (includePrice) {
    for (const p of products) {
      const v = audience === 'wholesale' ? p.wholesale_price : p.price;
      if (v != null) allowedPrices.add(Math.round(Number(v)));
    }
  }
  for (const m of text.matchAll(PRICE_RE)) {
    const n = Number((m[1] || m[2]).replace(/,/g, ''));
    if (!allowedPrices.has(n)) warnings.push(`Mentions a price (${m[0].trim()}) that is not in your inventory: remove or correct it.`);
  }
  const quantities = new Set(products.map((p) => Number(p.quantity)));
  for (const m of text.matchAll(LEFT_RE)) {
    const n = Number(m[1] || m[2]);
    if (!quantities.has(n)) warnings.push(`Says "${m[0].trim()}" but stock does not match: correct it.`);
  }
  return [...new Set(warnings)];
}

const cleanTags = (tags) => [...new Set((Array.isArray(tags) ? tags : [])
  .map((t) => `#${String(t).replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '')}`)
  .filter((t) => t.length > 1 && t.length <= 60))].slice(0, 25);

/**
 * Write marketing content from real inventory. Nothing is posted anywhere: the owner copies,
 * edits, saves or downloads it.
 */
export async function generateMarketing(input) {
  if (!isGeminiConfigured()) throw new HttpError(400, 'The marketing agent needs GEMINI_API_KEY. Add it in Netlify → Environment variables.');
  const type = CONTENT_TYPES[input.content_type];
  const audience = type.audience || input.audience;
  if (type.needsProducts && !input.product_ids.length) throw new HttpError(400, `Choose at least one product for a ${type.label.toLowerCase()}`);
  const products = await loadAdvertisableProducts(input.product_ids, audience);
  const settings = await getSettings();
  const number = await businessWhatsAppNumber(input.account_id || null);
  const ask = products.length === 1 ? `Hi, I want ${products[0].sku}` : products.length ? `Hi, I'm interested in ${products.map((p) => p.sku).join(', ')}` : 'Hi REVIVE PK';
  const link = whatsappLink(number, ask);
  const facts = products.map((p) => productFacts(p, { audience, includePrice: input.include_price }));

  const system = `You are the social media copywriter of REVIVE PK ("Give Quality a Second Life! ♻️"), a Pakistani business.
# Business
${settings.business_info}
Delivery: ${settings.delivery_info}
Payment: the delivery charge (per pair) is paid in advance via ${settings.payment_method_name || 'Easypaisa'}; the product price is paid in cash on delivery (COD).

# Rules (never break)
1. Use ONLY the product facts given. Never invent specifications, sizes, colours, materials, quantities, prices, discounts, offers, delivery times or guarantees.
2. Prices: write a price only exactly as given in the facts. If a fact says "do not mention any price" or "on request", write no number.
3. Stock: you may say "In stock" or the exact "Only N left" given. Never invent scarcity.
4. Items are imported pre-loved (second-hand) footwear: be positive but honest about condition. Do not add new authenticity guarantees.
5. Never mention products that are not in the facts.
6. ${audience === 'wholesale' ? 'Audience: resellers and shop owners buying in bulk. Talk about lots, margins and restocking, never retail single-pair pricing.' : audience === 'retail' ? 'Audience: individual shoppers buying single pairs. Never mention wholesale prices.' : 'Audience: general followers.'}
7. End with a clear call to action.${link ? ` Use this WhatsApp link for ordering: ${link}` : ' Ask customers to message REVIVE PK on WhatsApp with the product ID.'}`;

  const prompt = `Write ${input.variations} different variation(s).
Platform: ${input.platform}. ${PLATFORM_GUIDE[input.platform]}
Content type: ${type.label}.
Language: ${LANGUAGES[input.language]}. Write the whole text in this language${input.language === 'roman_urdu' ? ' (mix in common English words naturally, like Pakistani Instagram shops do)' : ''}.
Writing style: ${input.style.replace(/_/g, ' ')}.
${input.content_type === 'video_script' ? 'Fill video_script with 4-7 scenes for a 15-30 second vertical video using the real product photos/videos; body is the caption.' : 'Leave video_script empty.'}
${input.content_type === 'promotional_campaign' ? 'Each variation is one post of a 3-post campaign (teaser, reveal, last call). No discounts unless given in the owner notes.' : ''}
${input.content_type === 'engagement_post' || input.content_type === 'engagement_questions' ? 'Make it interactive: polls, "this or that", questions, comment prompts.' : ''}
${input.instructions ? `Owner notes (follow them unless they break the rules): ${input.instructions}` : ''}

Products (verified inventory data):
${facts.length ? JSON.stringify(facts, null, 1) : 'No specific products: write brand-level content about REVIVE PK only.'}`;

  const raw = await generateJson({
    model: settings.ai_model || undefined,
    systemInstruction: system,
    parts: [{ text: prompt }],
    schema: VARIATION_SCHEMA,
    temperature: 0.9,
  });
  const variations = (Array.isArray(raw?.variations) ? raw.variations : []).slice(0, input.variations).map((v, i) => {
    const body = String(v?.body || '').trim().slice(0, 6000);
    const cta = String(v?.call_to_action || '').trim().slice(0, 500);
    const script = Array.isArray(v?.video_script) ? v.video_script.slice(0, 10).map((s) => ({
      seconds: String(s?.seconds || '').slice(0, 20), visual: String(s?.visual || '').slice(0, 400),
      on_screen_text: String(s?.on_screen_text || '').slice(0, 200), voiceover: String(s?.voiceover || '').slice(0, 400),
    })) : [];
    const allText = [body, cta, ...script.map((s) => `${s.on_screen_text} ${s.voiceover}`)].join('\n');
    return {
      title: String(v?.title || `Variation ${i + 1}`).trim().slice(0, 120),
      body,
      hashtags: cleanTags(v?.hashtags),
      call_to_action: cta,
      video_script: script,
      warnings: checkFacts(allText, products, { audience, includePrice: input.include_price }),
    };
  }).filter((v) => v.body);
  if (!variations.length) throw new HttpError(502, 'The AI did not return any content. Please try again.');
  return {
    variations,
    whatsapp_link: link,
    whatsapp_number_missing: !number,
    audience,
    products: products.map((p) => ({ id: Number(p.id), sku: p.sku, name: p.name, images: p.images.map((x) => x.url), videos: p.videos.map((x) => x.url) })),
    model: settings.ai_model || config.gemini.model,
  };
}

// ------------------------------------------------------------ saved content
export async function listMarketing({ q, platform, limit = 50, offset = 0 } = {}) {
  const rows = await many(
    `select m.*, count(*) over() as total_count,
            coalesce((select json_agg(json_build_object('id', p.id, 'sku', p.sku, 'name', p.name, 'active', p.active, 'quantity', p.quantity))
                        from products p where p.id = any(m.product_ids)), '[]'::json) as products
       from marketing_contents m
      where ($1::text is null or m.platform = $1)
        and ($2::text is null or lower(m.title || ' ' || m.body) like '%' || lower($2) || '%')
      order by m.created_at desc limit $3 offset $4`,
    [platform || null, q || null, Math.min(Number(limit) || 50, 100), Math.max(Number(offset) || 0, 0)],
  );
  return { items: rows.map(({ total_count, ...r }) => r), total: Number(rows[0]?.total_count || 0) };
}

export async function saveMarketing(data) {
  return one(
    `insert into marketing_contents (title, platform, content_type, language, style, audience, product_ids, body, hashtags, call_to_action)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning *`,
    [data.title, data.platform, data.content_type, data.language, data.style, data.audience, data.product_ids,
      data.body, cleanTags(data.hashtags), data.call_to_action || null],
  );
}

export async function updateMarketing(id, data) {
  const cols = ['title', 'body', 'hashtags', 'call_to_action'].filter((c) => data[c] !== undefined);
  if (!cols.length) return one('select * from marketing_contents where id = $1', [id]);
  const vals = cols.map((c) => (c === 'hashtags' ? cleanTags(data[c]) : data[c]));
  const row = await one(
    `update marketing_contents set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} where id = $1 returning *`,
    [id, ...vals],
  );
  if (!row) throw new HttpError(404, 'Saved content not found');
  return row;
}

export async function deleteMarketing(id) {
  const r = await query('delete from marketing_contents where id = $1', [id]);
  if (!r.rowCount) throw new HttpError(404, 'Saved content not found');
}
