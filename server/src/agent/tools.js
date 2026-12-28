import { many, one, query } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { formatPKRCode, ORDER_STATUS_LABELS } from '../lib/format.js';
import { normalizeLanguage } from '../lib/language.js';
import { whatsappImageUrl } from '../lib/media.js';
import { formatPhone } from '../lib/phone.js';
import { logActivity } from '../services/activity.js';
import { addCustomerTags, getCustomer } from '../services/customers.js';
import { activateHandover } from '../services/handover.js';
import { sendToCustomer } from '../services/messaging.js';
import {
  acceptPaymentTerms, confirmOrderApproval, sendOrderSummary, sendPaymentTerms, submitCustomerReference,
} from '../services/orderFlow.js';
import {
  cancelDraft, deliveryCharge, DRAFT_STATUSES, getOrder, getOrderByNumber, OrderError, PRE_CONFIRM_STATUSES, saveOrderDraft, SUMMARY_STATUSES,
} from '../services/orders.js';
import { matchCustomerPhoto } from '../services/photoMatch.js';
import { getProductBySku, productForAI, searchProducts } from '../services/products.js';
import { lotTotal } from '../services/settings.js';
import { orderedPhotos, spotlightCaption } from '../services/spotlight.js';
import { createWholesaleLead, sendWholesalePaymentDetails, sendWholesaleVideos, submitWholesaleReference } from '../services/wholesale.js';
import { isWhatsAppConfigured, whatsappFor } from '../services/whatsapp.js';

const ORDER_FIELDS = {
  customer_name: { type: 'string', description: 'Full name (first and last name) for the parcel' },
  contact_number: { type: 'string', description: 'Pakistani mobile number for the courier, e.g. 03001234567' },
  whatsapp_number: { type: 'string', description: 'Only if different from the current WhatsApp number' },
  address: { type: 'string', description: 'Complete delivery address: house/flat, street, area/mohalla' },
  city: { type: 'string' },
  province: { type: 'string', description: 'Punjab, Sindh, Khyber Pakhtunkhwa, Balochistan, Islamabad, Gilgit-Baltistan or AJK' },
  postal_code: { type: 'string', description: 'Optional 5-digit postal code' },
};

/** The size system a listed size is in: "UK 7" → UK. A plain number from 30 up ("44") is a European size. */
function sizeSystem(size) {
  const named = /^\s*(eu|uk|us)r?(?![a-z])/i.exec(size);
  if (named) return named[1].toUpperCase();
  return Number.parseFloat(size) >= 30 ? 'EU' : null;
}

// The European sizes a size could be, deliberately wide: only decides whether asking for the other size makes sense.
const EUR_RANGE = { EU: [0, 0], UK: [32, 36], US: [30, 35] };
const sizeNumber = (size) => Number.parseFloat(String(size).replace(/^\s*(eur?|uk|us)\s*/i, '').replace(',', '.'));

/** Pairs without the asked size, but with a size of another system ("44" against "UK 9.5") that could be the same. */
export function otherSizeSystem(requested, items) {
  const n = sizeNumber(String(requested || '').trim());
  if (!Number.isFinite(n)) return { items: [], sizes: [] };
  const asked = sizeSystem(String(requested).trim()) || 'UK';
  const range = (system, v) => EUR_RANGE[system].map((d) => v + d);
  const [from, to] = range(asked, n);
  const fits = (s) => {
    const system = sizeSystem(s);
    if (!system || system === asked) return false;
    const [a, b] = range(system, sizeNumber(s));
    return a <= to && from <= b;
  };
  const found = items.filter((p) => (p.sizes || []).some(fits));
  return { items: found, sizes: found.flatMap((p) => p.sizes.filter(fits)) };
}

/** Note for the AI about such pairs: it must not call the size unavailable for good, and not convert it. Null when there are none. */
export function sizeSystemHint(requested, items) {
  const listed = new Map();
  for (const s of otherSizeSystem(requested, items).sizes) if (!listed.has(sizeSystem(s))) listed.set(sizeSystem(s), sizeNumber(s));
  if (!listed.size) return null;
  const name = (system) => (system === 'EU' ? 'EUR' : system);
  const systems = [...listed.keys()].map(name).join('/');
  const examples = [...listed].map(([system, n]) => `${name(system)} ${n}`).join(', ');
  return `No pair is listed in size ${String(requested).trim()}, but these real pairs are listed in ${systems} sizes (for example ${examples}) and one may still fit. `
    + 'Never convert sizes yourself and never say that all our shoes are in one size system. '
    + `Say that there is no pair marked ${String(requested).trim()} right now, and ask for their ${systems} size, which is usually printed inside the tongue of the shoes they wear.`;
}

// Words customers use for a whole group of shoes, which are not a type in the inventory.
const SHOE_KINDS = [
  [/^(sports?|sporty|athletic|gym|joggers?|jogging)$/, ['sport', 'athletic', 'running', 'runner', 'training', 'trainer', 'trail', 'jogg', 'gym', 'court', 'golf', 'cricket', 'turf', 'weightlifting', 'cushion']],
  [/^(casual|lifestyle|streetwear|daily)$/, ['casual', 'lifestyle', 'streetwear', 'retro']],
];
/** "sports", "Sports shoes" → the types in the inventory that belong to it; null for a real type or name. */
export function shoeKinds(text) {
  const word = String(text || '').toLowerCase().replace(/\b(shoes?|sneakers?|joot[aeiy]y?|wear|wal[aeiy]y?)\b/g, '').trim();
  return SHOE_KINDS.find(([re]) => re.test(word))?.[1] || null;
}

/** Gemini function declarations (OpenAPI schema subset). */
export const TOOL_DECLARATIONS = [
  {
    name: 'search_products',
    description: 'Search the REAL REVIVE PK inventory. Use before recommending anything. Returns only active products.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Free text such as "nike running", "white sneakers", "formal loafers"' },
        category: { type: 'string', description: 'Only when the customer asked for it, e.g. sports, casual, sneakers, formal, sandals, boots' },
        brand: { type: 'string' },
        gender: { type: 'string', enum: ['men', 'women', 'unisex', 'kids'] },
        size: { type: 'string', description: 'Shoe size exactly as the customer said, e.g. "44" or "UK 8". Never converted.' },
        color: { type: 'string', description: 'Colour the customer wants, e.g. "black", "white", "brown"' },
        shoe_type: { type: 'string', description: 'e.g. running, high-top, loafer, chelsea boot, slide' },
        max_price: { type: 'number', description: 'Budget upper limit in PKR' },
        min_price: { type: 'number' },
        purpose: { type: 'string', enum: ['retail', 'wholesale'] },
        include_out_of_stock: { type: 'boolean' },
        limit: { type: 'integer', description: 'Max results (default 6, max 10)' },
      },
    },
  },
  {
    name: 'get_product_details',
    description: 'Get full verified details of one product by its product ID / SKU (e.g. RV-1023). Also marks it as the selected product.',
    parameters: { type: 'object', properties: { product_id: { type: 'string' } }, required: ['product_id'] },
  },
  {
    name: 'send_product_photos',
    description:
      'Send the real product photos on WhatsApp with the PRODUCT SPOTLIGHT caption (verified name, size, price, quality). ' +
      'One product: all its photos, ordered by viewing angle. Several products (max 4): the cover photo of each.',
    parameters: {
      type: 'object',
      properties: {
        product_ids: { type: 'array', items: { type: 'string' }, description: '1 to 4 product IDs' },
        all_photos: { type: 'boolean', description: 'For one product: false sends only the cover photo (default true)' },
        start_from: { type: 'integer', description: 'Skip this many photos (to send the next batch when more are available)' },
      },
      required: ['product_ids'],
    },
  },
  {
    name: 'send_product_video',
    description: 'Send the real product video to the customer on WhatsApp (when they ask for a video, or to close a sale on one item).',
    parameters: { type: 'object', properties: { product_id: { type: 'string' } }, required: ['product_id'] },
  },
  {
    name: 'match_product_photo',
    description: "Compare the customer's latest shoe photo with the real photos of up to 4 inventory products (from search_products).",
    parameters: {
      type: 'object',
      properties: { product_ids: { type: 'array', items: { type: 'string' }, description: '1 to 4 candidate product IDs' } },
      required: ['product_ids'],
    },
  },
  {
    name: 'save_customer_details',
    description: 'Save what you learned about the customer to the CRM (name, city, address, type, language, tags, preferences).',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        city: { type: 'string' },
        address: { type: 'string' },
        customer_type: { type: 'string', enum: ['retail', 'wholesale', 'general'] },
        language: { type: 'string', enum: ['en', 'ur', 'roman_urdu', 'hi', 'ps', 'fa', 'brh'], description: 'Language the customer writes or speaks' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Short interest tags, e.g. "sneakers", "size-42", "budget-5000"' },
        preferences: {
          type: 'object',
          description: 'What the customer told you they like, remembered for future chats',
          properties: {
            sizes: { type: 'array', items: { type: 'string' } },
            brands: { type: 'array', items: { type: 'string' } },
            colors: { type: 'array', items: { type: 'string' } },
            categories: { type: 'array', items: { type: 'string' } },
            budget_max_pkr: { type: 'number' },
          },
        },
      },
    },
  },
  {
    name: 'update_order',
    description:
      'Create or update the order this customer is placing: the product(s) and/or delivery details, as soon as you learn them. ' +
      'The system validates everything, tells you what is missing, and automatically sends the payment terms once all details are complete.',
    parameters: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          description: 'The complete list of items (replaces earlier items)',
          items: {
            type: 'object',
            properties: { product_id: { type: 'string' }, size: { type: 'string' }, quantity: { type: 'integer' } },
            required: ['product_id', 'quantity'],
          },
        },
        ...ORDER_FIELDS,
        order_type: { type: 'string', enum: ['retail', 'wholesale'] },
        notes: { type: 'string' },
        order_number: { type: 'string', description: 'Only to change a specific earlier order that is not confirmed yet' },
        new_order: { type: 'boolean', description: 'true only when the customer wants another, separate order' },
      },
    },
  },
  {
    name: 'accept_payment_terms',
    description: 'The customer clearly agreed (in text) to the payment terms of their order. The system then sends the payment account details.',
    parameters: { type: 'object', properties: { order_number: { type: 'string' } }, required: ['order_number'] },
  },
  {
    name: 'submit_payment_reference',
    description: 'Record the transaction ID (TID) the customer TYPED for their advance payment. The team verifies it; you never do.',
    parameters: {
      type: 'object',
      properties: { order_number: { type: 'string' }, transaction_id: { type: 'string' } },
      required: ['order_number', 'transaction_id'],
    },
  },
  {
    name: 'send_order_summary',
    description: 'Send a fresh order summary with CONFIRM / CHANGE buttons, after the customer finished changing details. Only works once the payment is verified.',
    parameters: { type: 'object', properties: { order_number: { type: 'string' } }, required: ['order_number'] },
  },
  {
    name: 'confirm_order',
    description: 'The customer explicitly approved the LATEST order summary in a typed message (not a voice note). Confirms and reserves stock.',
    parameters: { type: 'object', properties: { order_number: { type: 'string' } }, required: ['order_number'] },
  },
  {
    name: 'cancel_order',
    description: 'Cancel an order that is not paid yet (customer no longer wants it).',
    parameters: { type: 'object', properties: { order_number: { type: 'string' }, reason: { type: 'string' } }, required: ['order_number'] },
  },
  {
    name: 'get_order_status',
    description: "Look up this customer's orders (optionally one order number): status, payment and tracking entered by the team.",
    parameters: { type: 'object', properties: { order_number: { type: 'string' } } },
  },
  {
    name: 'create_wholesale_lead',
    description: 'Save or update a wholesale/bulk-stock lead and alert the team.',
    parameters: {
      type: 'object',
      properties: {
        business_name: { type: 'string' },
        contact_name: { type: 'string' },
        city: { type: 'string' },
        approx_quantity: { type: 'integer', description: 'Approximate number of pairs' },
        categories: { type: 'string', description: 'Preferred categories/brands' },
        contact_number: { type: 'string' },
        notes: { type: 'string', description: 'Anything the team must answer, e.g. the rate per pair they asked for' },
      },
    },
  },
  {
    name: 'get_wholesale_price',
    description: 'Exact price of the wholesale lot for a number of pairs.',
    parameters: { type: 'object', properties: { pairs: { type: 'integer' } }, required: ['pairs'] },
  },
  {
    name: 'send_wholesale_videos',
    description: 'Wholesale: send the video of the pairs the team selected for this buyer again, when they ask. The first time the team sends it.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'send_wholesale_payment_details',
    description: 'Wholesale: send what is due now with the payment account. First the whole process and the token account, as soon as the number of pairs is saved; after the TCS tracking ID the remaining payment. Also when the customer asks for the details again.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'submit_wholesale_payment_reference',
    description: 'Record the transaction ID (TID) a wholesale customer TYPED for their token or remaining payment. The team checks it; you never do.',
    parameters: { type: 'object', properties: { transaction_id: { type: 'string' } }, required: ['transaction_id'] },
  },
  {
    name: 'request_human_handover',
    description: 'Hand the chat to a human team member and pause the AI. Sends the handover message automatically.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Short explanation for the team' },
        category: {
          type: 'string',
          enum: ['customer_request', 'complaint', 'refund_exchange', 'missing_info', 'wholesale_negotiation', 'payment_verification',
            'payment_dispute', 'order_issue', 'other'],
        },
        order_number: { type: 'string' },
      },
      required: ['reason', 'category'],
    },
  },
];

const FIELD_LABELS = {
  items: 'product and size', customer_name: 'full name', phone: 'contact number', whatsapp_number: 'WhatsApp number',
  address: 'complete address', city: 'city', province: 'province',
};

function orderView(order) {
  return {
    order_number: order.order_number,
    status: order.status,
    status_label: ORDER_STATUS_LABELS[order.status],
    items: order.items.map((i) => ({ product_id: i.sku, name: i.product_name, size: i.size, quantity: i.quantity, price_pkr: Number(i.line_total) })),
    amounts: {
      product_total_pkr: Number(order.subtotal),
      bundle_discount_pkr: Number(order.bundle_discount) || 0,
      advance_delivery_charge_pkr: Number(order.advance_amount),
      cash_on_delivery_pkr: Number(order.cod_amount),
    },
    delivery_details: {
      customer_name: order.customer_name, contact_number: order.phone ? formatPhone(order.phone) : null,
      whatsapp_number: order.whatsapp_number ? formatPhone(order.whatsapp_number) : null, address: order.address, city: order.city,
      province: order.province, postal_code: order.postal_code,
    },
    payment: order.payment ? { status: order.payment.status, transaction_id_received: Boolean(order.payment.transaction_ref_norm) } : null,
  };
}

async function latestCustomerImage(conversationId) {
  return one(
    `select id, media_id from messages where conversation_id = $1 and direction = 'inbound' and type = 'image' and media_id is not null
      order by id desc limit 1`,
    [conversationId],
  );
}

async function setSelectedProduct(conversationId, p) {
  await query(`update conversations set context = context || $2::jsonb where id = $1`, [
    conversationId, JSON.stringify({ selected_product: { sku: p.sku, name: p.name, at: new Date().toISOString() } }),
  ]);
}

/**
 * Remember which products this chat is about (newest first, at most 6). Tool results are gone by the customer's next
 * message, so their facts are read again from the inventory for every reply (discussedProducts).
 */
async function rememberProducts(conversationId, items) {
  const skus = items.map((p) => p.sku);
  if (!skus.length) return;
  const row = await one('select context from conversations where id = $1', [conversationId]);
  const seen = [...new Set([...skus, ...(row?.context?.seen_products || [])])].slice(0, 6);
  await query('update conversations set context = context || $2::jsonb where id = $1', [conversationId, JSON.stringify({ seen_products: seen })]);
}

/** Current facts of the products discussed in this chat, as the AI may state them. */
export async function discussedProducts(conversation, customer) {
  const { seen_products: seen = [], selected_product: selected } = conversation.context || {};
  const skus = [...new Set([selected?.sku, ...seen].filter(Boolean))].slice(0, 6);
  const rows = await Promise.all(skus.map((sku) => getProductBySku(sku)));
  const audience = customer.customer_type === 'wholesale' ? 'wholesale' : 'retail';
  return rows.filter((p) => p?.active).map((p) => productForAI(p, { audience }));
}

const voiceOnly = (ctx) => ctx.lastInbound?.type === 'audio';

async function customerOrder(ctx, orderNumber) {
  const order = await getOrderByNumber(orderNumber);
  if (!order || order.customer_id !== ctx.customer.id) return null;
  return order;
}

const ASKS = /[?؟]|\b(kya|kia|kitn\w*|kab|kahan|kaise|kesy|rate|price|how|what|when|where|which)\b|کیا|کتن|کب|کہاں|کیس|ریٹ|قیمت/i;

/**
 * Execute one tool call. ctx = { customer, conversation, settings, effects, lastInbound }
 * effects collects side effects the agent loop must know about (handover, auto-sent messages).
 */
export async function executeTool(name, args, ctx) {
  const { conversation, settings, effects } = ctx;
  args = args || {};
  // Wholesale prices are only shown to wholesale buyers (price separation).
  const audience = ctx.customer.customer_type === 'wholesale' || args.purpose === 'wholesale' ? 'wholesale' : 'retail';
  try {
    switch (name) {
      case 'search_products': {
        const kinds = [args.query, args.category, args.shoe_type].map(shoeKinds);
        const filters = {
          q: kinds[0] ? undefined : args.query,
          category: kinds[1] ? undefined : args.category,
          shoeType: kinds[2] ? undefined : args.shoe_type,
          types: kinds.find(Boolean) || undefined,
          brand: args.brand,
          gender: args.gender,
          size: args.size,
          color: args.color,
          maxPrice: args.max_price,
          minPrice: args.min_price,
          purpose: args.purpose,
          inStockOnly: !args.include_out_of_stock,
          limit: Math.min(args.limit || 6, 10),
        };
        const { items, total } = await searchProducts(filters);
        const view = (p) => productForAI(p, { audience });
        if (items.length) {
          await rememberProducts(conversation.id, items);
          return { results: items.map(view), total };
        }
        // Nothing matches exactly: look for real alternatives by leaving out one wish at a time, then several.
        // The size goes last: a pair that does not fit is no alternative.
        const wishes = {
          color: ['color'], type: ['types', 'shoeType', 'category'], 'search words': ['q'], budget: ['maxPrice', 'minPrice'], brand: ['brand'], size: ['size'],
        };
        const isSet = (k) => filters[k] !== undefined && filters[k] !== null && filters[k] !== '';
        const given = Object.keys(wishes).filter((w) => wishes[w].some(isSet));
        const soft = given.filter((w) => w !== 'size');
        const attempts = soft.map((w) => [w]);
        if (given.includes('size')) {
          for (const keep of [['budget', 'brand'], ['budget'], []]) attempts.push(soft.filter((w) => !keep.includes(w)));
          attempts.push(['size'], given);
        }
        const tried = new Set();
        for (const dropped of attempts) {
          const key = dropped.join(', ');
          if (!key || tried.has(key)) continue;
          tried.add(key);
          const change = Object.fromEntries(dropped.flatMap((w) => wishes[w]).map((k) => [k, undefined]));
          const noSize = dropped.includes('size');
          const alt = await searchProducts({ ...filters, ...change, limit: noSize ? 100 : 4 });
          const hint = noSize ? sizeSystemHint(filters.size, alt.items) : null;
          alt.items = (hint ? otherSizeSystem(filters.size, alt.items).items : alt.items).slice(0, 4);
          if (alt.items.length && (hint || dropped.length === 1 || !noSize)) {
            await rememberProducts(conversation.id, alt.items);
            return {
              results: [],
              total: 0,
              alternatives: alt.items.map(view),
              alternatives_ignore: key,
              note: hint || `Nothing matches exactly. These real items match everything except the ${key}.${given.includes('size') && !noSize ? ` They are in the customer's size ${filters.size}: show them.` : ''} Tell the customer honestly, then offer them.`,
            };
          }
        }
        return { results: [], total: 0, note: 'No matching products in inventory. Tell the customer honestly; ask if they would like something else or a human to check new stock.' };
      }

      case 'get_product_details': {
        const p = await getProductBySku(args.product_id);
        if (!p || !p.active) return { error: `No product with ID ${args.product_id}` };
        await setSelectedProduct(conversation.id, p);
        await rememberProducts(conversation.id, [p]);
        await logActivity({ type: 'product_viewed', conversationId: conversation.id, customerId: ctx.customer.id, productId: p.id });
        return { product: productForAI(p, { audience }) };
      }

      case 'send_product_photos': {
        const ids = [...new Set((args.product_ids || []).map((s) => String(s).trim()).filter(Boolean))].slice(0, 4);
        const single = ids.length === 1;
        const all = single && args.all_photos !== false;
        const max = Number(settings.photo_max_per_product) || 10;
        const start = all ? Math.max(0, Number.parseInt(args.start_from, 10) || 0) : 0;
        const sent = [];
        const problems = [];
        for (const id of ids) {
          const p = await getProductBySku(id);
          if (!p || !p.active) {
            problems.push(`${id}: not found`);
            continue;
          }
          await rememberProducts(conversation.id, [p]);
          const caption = spotlightCaption(p, { audience });
          const ordered = orderedPhotos(p.images, 1000).photos;
          const batch = all ? ordered.slice(start, start + max) : ordered.slice(0, 1);
          const remaining = Math.max(0, ordered.length - (all ? start + batch.length : 1));
          if (single) await setSelectedProduct(conversation.id, p);
          if (!batch.length) {
            if (start === 0) {
              await sendToCustomer({ ...ctx, sender: 'ai', text: caption, metadata: { product_sku: p.sku } });
              effects.autoSent = true;
            }
            problems.push(start ? `${p.sku}: no more photos` : `${p.sku}: no photo uploaded yet (details sent as text)`);
            continue;
          }
          let ok = 0;
          let failed = 0;
          let captionDelivered = start > 0;
          for (let i = 0; i < batch.length; i++) {
            const withCaption = i === 0 && start === 0;
            const r = await sendToCustomer({
              ...ctx, sender: 'ai', kind: 'image', imageUrl: whatsappImageUrl(batch[i].url), text: withCaption ? caption : undefined,
              metadata: { product_sku: p.sku, photo_id: batch[i].id, angle: batch[i].angle || null }, retries: 2,
            });
            if (r.ok) {
              ok += 1;
              if (withCaption) captionDelivered = true;
            } else failed += 1;
          }
          // Never lose the product details because the captioned photo failed.
          if (!captionDelivered) await sendToCustomer({ ...ctx, sender: 'ai', text: caption, metadata: { product_sku: p.sku } });
          if (ok || !captionDelivered) effects.autoSent = true;
          if (failed) problems.push(`${p.sku}: ${failed} photo(s) could not be delivered`);
          await logActivity({
            type: 'photos_sent', conversationId: conversation.id, customerId: ctx.customer.id, productId: p.id, ok: failed === 0, value: ok,
            detail: { failed, requested: batch.length },
          });
          sent.push({ product_id: p.sku, photos_sent: ok, more_photos_available: remaining });
        }
        const more = sent.find((s) => s.more_photos_available > 0 && single);
        return {
          sent,
          problems,
          note: 'Photos with the PRODUCT SPOTLIGHT caption are already delivered. Do not repeat the details; ask one short question.' +
            (more ? ` ${more.more_photos_available} more photos are available: offer them (send_product_photos with start_from=${start + more.photos_sent}).` : ''),
        };
      }

      case 'send_product_video': {
        const p = await getProductBySku(args.product_id);
        if (!p || !p.active) return { error: `No product with ID ${args.product_id}` };
        if (!p.videos.length) {
          return { sent: false, note: 'No video uploaded for this product. Offer the photos instead (send_product_photos).' };
        }
        const r = await sendToCustomer({
          ...ctx, sender: 'ai', kind: 'video', videoUrl: p.videos[0].url, text: `🎥 ${p.name} (${p.sku})`, metadata: { product_sku: p.sku }, retries: 1,
        });
        await logActivity({ type: 'video_sent', conversationId: conversation.id, customerId: ctx.customer.id, productId: p.id, ok: r.ok });
        if (!r.ok) return { sent: false, error: 'Sending the video failed. Offer photos instead.' };
        effects.autoSent = true;
        return { sent: true, note: 'Video delivered. Ask a short follow-up question.' };
      }

      case 'match_product_photo': {
        const msg = await latestCustomerImage(conversation.id);
        if (!msg) return { error: 'The customer has not sent a photo in this chat' };
        if (!(await isWhatsAppConfigured(ctx.customer.account_id))) return { error: 'Photos cannot be downloaded right now' };
        const candidates = [];
        for (const id of [...new Set(args.product_ids || [])].slice(0, 4)) {
          const p = await getProductBySku(id);
          if (p?.active) candidates.push(p);
        }
        if (!candidates.length) return { error: 'None of these product IDs exist; search the inventory first' };
        const media = await (await whatsappFor(ctx.customer.account_id)).downloadMedia(msg.media_id, { maxBytes: 5 * 1024 * 1024 });
        const result = await matchCustomerPhoto({ image: media, candidates, model: settings.ai_model || undefined });
        const best = result.matches?.find((m) => m.same_model === 'yes' && m.same_colour === 'yes' && m.confidence === 'high');
        await logActivity({ type: 'photo_match', conversationId: conversation.id, customerId: ctx.customer.id, ok: Boolean(best), detail: { candidates: candidates.map((c) => c.sku), best: best?.product_id || null } });
        return {
          ...result,
          note: best
            ? `The photos match ${best.product_id}. You may say we have this item; send its photos.`
            : 'No certain match. Do not say it is the same item; describe the closest ones as similar and show their photos.',
        };
      }

      case 'save_customer_details': {
        const cols = [];
        const vals = [];
        for (const k of ['name', 'city', 'address', 'customer_type', 'language']) {
          let v = args[k];
          if (k === 'language') v = normalizeLanguage(v);
          if (v) {
            cols.push(k);
            vals.push(String(v).slice(0, 500));
          }
        }
        if (cols.length) {
          await query(`update customers set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} where id = $1`, [ctx.customer.id, ...vals]);
          if (args.customer_type && args.customer_type !== 'general') {
            await query('update conversations set intent = $2 where id = $1', [conversation.id, args.customer_type]);
          }
        }
        if (args.preferences && typeof args.preferences === 'object') {
          const clean = {};
          for (const k of ['sizes', 'brands', 'colors', 'categories']) {
            if (Array.isArray(args.preferences[k])) {
              clean[k] = [...new Set(args.preferences[k].map((x) => String(x).trim().slice(0, 40)).filter(Boolean))].slice(0, 10);
            }
          }
          const budget = Number(args.preferences.budget_max_pkr);
          if (Number.isFinite(budget) && budget > 0) clean.budget_max_pkr = Math.round(budget);
          if (Object.keys(clean).length) {
            await query(`update customers set preferences = preferences || $2::jsonb where id = $1`, [ctx.customer.id, JSON.stringify(clean)]);
          }
        }
        const tags = [...(args.tags || [])];
        if (args.customer_type) tags.push(args.customer_type);
        await addCustomerTags(ctx.customer.id, tags);
        ctx.customer = await getCustomer(ctx.customer.id);
        return { saved: true };
      }

      case 'update_order': {
        const input = { ...args, phone: args.contact_number };
        const result = await saveOrderDraft({ customer: ctx.customer, conversation, input, settings, createdBy: 'ai' });
        ctx.customer = await getCustomer(ctx.customer.id);
        if (!result.order) {
          return {
            order: null, problems: result.problems.map((p) => p.message), problem_codes: result.problems.map((p) => p.code),
            note: result.problems.length ? 'Nothing was saved. Tell the customer what is not possible and offer real alternatives.' : 'Nothing saved yet: the product (ID and size) is needed first.',
          };
        }
        const order = await getOrder(result.order.id);
        const out = {
          ...orderView(order),
          missing: result.missing.map((k) => FIELD_LABELS[k] || k),
          problems: result.problems.map((p) => p.message),
          problem_codes: result.problems.map((p) => p.code),
        };
        if (result.created) await logActivity({ type: 'order_started', conversationId: conversation.id, customerId: ctx.customer.id, orderId: order.id });
        if (result.becameReady) {
          const terms = await sendPaymentTerms(ctx, order);
          effects.autoSent = true;
          effects.suppressReply = true;
          if (terms.handover) effects.handover = true;
          out.payment_terms_sent = terms.sent;
          out.note = terms.sent
            ? 'All details are valid. The payment terms (advance delivery charge + cash on delivery) were sent with an I AGREE button. Do not repeat them; wait for the customer.'
            : 'Payment terms could not be sent; the team was alerted.';
        } else if (out.problems.length) {
          out.note = 'Tell the customer exactly what to correct (problems). Do not invent missing details.';
        } else if (out.missing.length) {
          out.note = `Ask for the missing details together in one short message: ${out.missing.join(', ')}.`;
        } else if (!DRAFT_STATUSES.includes(order.status) && Number(order.advance_amount) > deliveryCharge(settings, order.items.reduce((n, i) => n + i.quantity, 0), order.order_type)) {
          out.note = 'Saved. The customer paid the advance for more pairs than the order has now; the paid amount stays on the order. If they ask about the difference, call request_human_handover (refund_exchange).'
            + (order.status === 'payment_verified' ? ' When they have nothing else to change, call send_order_summary.' : '');
        } else if (order.status === 'payment_verified') {
          out.note = 'Details updated. When the customer has nothing else to change, call send_order_summary.';
        } else {
          out.note = 'Saved.';
        }
        return out;
      }

      case 'accept_payment_terms': {
        const order = await customerOrder(ctx, args.order_number);
        if (!order) return { error: 'Order not found for this customer' };
        const r = await acceptPaymentTerms(ctx, order, 'text');
        effects.autoSent = true;
        effects.suppressReply = true;
        if (r.handover) effects.handover = true;
        return r.ok
          ? { payment_details_sent: true, note: 'The payment account details were sent. Wait for the screenshot and transaction ID.' }
          : { payment_details_sent: false, reason: r.reason };
      }

      case 'submit_payment_reference': {
        if (voiceOnly(ctx)) {
          return { error: 'Transaction IDs are not taken from voice notes. Ask the customer to TYPE the transaction ID or send the payment screenshot.' };
        }
        const order = await customerOrder(ctx, args.order_number);
        if (!order) return { error: 'Order not found for this customer' };
        const r = await submitCustomerReference(ctx, order, args.transaction_id);
        if (r.recorded || r.customer_informed) {
          effects.autoSent = true;
          effects.suppressReply = true;
        }
        return r;
      }

      case 'send_order_summary': {
        const order = await customerOrder(ctx, args.order_number);
        if (!order) return { error: 'Order not found for this customer' };
        const r = await sendOrderSummary(order.id, { by: 'ai' });
        if (r.sent) {
          effects.autoSent = true;
          effects.suppressReply = true;
          return { summary_sent: true, note: 'The summary with CONFIRM / CHANGE buttons was sent. Wait for the customer.' };
        }
        return { summary_sent: false, reason: r.reason };
      }

      case 'confirm_order': {
        const order = await customerOrder(ctx, args.order_number);
        if (!order) return { error: 'Order not found for this customer' };
        if (!SUMMARY_STATUSES.includes(order.status)) {
          return { error: `Order is "${ORDER_STATUS_LABELS[order.status]}". Orders are confirmed only after the payment is verified and the customer approves the summary.` };
        }
        if (voiceOnly(ctx)) {
          return { error: 'Orders are never confirmed from a voice note. Ask the customer to tap ✅ CONFIRM ORDER on the summary or type their confirmation.' };
        }
        const r = await confirmOrderApproval(ctx, order, { version: order.summary_version, channel: 'text' });
        effects.autoSent = true;
        effects.suppressReply = true;
        if (r.code === 'out_of_stock') effects.handover = true;
        return r.ok ? { order_number: order.order_number, status: 'confirmed', confirmation_sent: true } : { error: r.error, code: r.code };
      }

      case 'cancel_order': {
        const order = await customerOrder(ctx, args.order_number);
        if (!order) return { error: 'Order not found for this customer' };
        if (!PRE_CONFIRM_STATUSES.includes(order.status)) {
          return { error: 'This order is already confirmed. Hand over to the team (request_human_handover, category order_issue).' };
        }
        await cancelDraft(order.id, { by: 'ai', note: args.reason ? `Customer: ${String(args.reason).slice(0, 200)}` : 'Customer cancelled in chat' });
        return { order_number: order.order_number, status: 'cancelled' };
      }

      case 'get_order_status': {
        const rows = await many(
          `select o.order_number, o.status, o.payment_status, o.subtotal, o.advance_amount, o.cod_amount, o.courier, o.tracking_number,
                  o.created_at, p.status as advance_payment
             from orders o left join payments p on p.order_id = o.id
            where o.customer_id = $1 ${args.order_number ? 'and upper(o.order_number) = upper($2)' : ''}
            order by o.created_at desc limit 5`,
          args.order_number ? [ctx.customer.id, args.order_number] : [ctx.customer.id],
        );
        return rows.length
          ? { orders: rows.map((r) => ({ ...r, status_label: ORDER_STATUS_LABELS[r.status] })), note: 'Tracking numbers come only from the team; never invent one.' }
          : { orders: [], note: 'No orders found for this WhatsApp number.' };
      }

      case 'create_wholesale_lead': {
        const { lead, updated } = await createWholesaleLead({ customer: ctx.customer, conversation, data: args });
        return {
          lead_id: lead.id, updated,
          total_price: lotTotal(settings, lead.approx_quantity) ? formatPKRCode(lotTotal(settings, lead.approx_quantity)) : undefined,
          note: `Team has been notified.${settings.wholesale_price > 0 ? '' : ' The rate is given by the team only.'}${lead.approx_quantity && lead.token_status === 'none' ? ' Next step: call send_wholesale_payment_details.' : ''}`,
        };
      }

      case 'get_wholesale_price': {
        const pairs = Number(args.pairs);
        const { wholesale_min_pairs: min, wholesale_max_pairs: max, wholesale_price: price } = settings;
        if (!(price > 0)) return { error: 'The team gives the rate. Save the question with create_wholesale_lead (notes).' };
        if (!Number.isInteger(pairs) || pairs < min) return { error: `Wholesale starts at ${min} pairs (${formatPKRCode(min * price)}). For fewer pairs offer the retail stock.` };
        if (pairs > max) return { error: `More than ${max} pairs is arranged by the team: call request_human_handover (wholesale_negotiation).` };
        return { pairs, price_per_pair: formatPKRCode(price), total: formatPKRCode(lotTotal(settings, pairs)), note: 'The token they pay is deducted from this total.' };
      }

      case 'send_wholesale_videos':
      case 'send_wholesale_payment_details': {
        const r = await (name === 'send_wholesale_videos' ? sendWholesaleVideos : sendWholesalePaymentDetails)(ctx);
        if (r.sent || r.payment_details_sent) effects.autoSent = true;
        if (r.payment_details_sent) {
          effects.suppressReply = true;
          // The payment message says everything; the AI adds a line only when the customer also asked something.
          effects.complete = !ASKS.test(ctx.lastInbound?.body || '');
        }
        return r;
      }

      case 'submit_wholesale_payment_reference': {
        if (voiceOnly(ctx)) {
          return { error: 'Transaction IDs are not taken from voice notes. Ask the customer to TYPE the transaction ID or send the payment screenshot.' };
        }
        const r = await submitWholesaleReference(ctx, args.transaction_id);
        if (r.recorded) {
          effects.autoSent = true;
          effects.suppressReply = true;
        }
        return r;
      }

      case 'request_human_handover': {
        await activateHandover({ conversation, customer: ctx.customer, reason: `${args.reason || 'AI requested'}${args.order_number ? ` (order ${args.order_number})` : ''}`, category: args.category, triggeredBy: 'ai' });
        await sendToCustomer({ ...ctx, sender: 'system', text: settings.handover_message });
        effects.handover = true;
        effects.suppressReply = true;
        return { handed_over: true };
      }

      default:
        return { error: `Unknown tool ${name}` };
    }
  } catch (err) {
    if (err instanceof OrderError) return { error: err.message, code: err.code };
    if (err?.service || err?.status) {
      await logger.error(`agent.tool.${name}`, err, { conversationId: conversation.id });
      return { error: 'That did not work right now. Continue without it or offer the team’s help.' };
    }
    throw err;
  }
}
