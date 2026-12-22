import { many, query } from '../db/pool.js';
import { formatPKR } from '../lib/format.js';
import { addCustomerTags, getCustomer } from '../services/customers.js';
import { activateHandover } from '../services/handover.js';
import { sendToCustomer } from '../services/messaging.js';
import {
  changeOrderStatus, createOrderDraft, getOrderByNumber, OrderError, orderConfirmedText, orderSummaryText,
} from '../services/orders.js';
import { whatsappImageUrl } from '../lib/media.js';
import { getProductBySku, productForAI, searchProducts } from '../services/products.js';
import { createWholesaleLead } from '../services/wholesale.js';

/** Gemini function declarations (OpenAPI schema subset). */
export const TOOL_DECLARATIONS = [
  {
    name: 'search_products',
    description: 'Search the REAL REVIVE PK inventory. Use before recommending anything. Returns only active products.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Free text such as "nike running", "white sneakers", "formal loafers"' },
        category: { type: 'string', description: 'e.g. sneakers, joggers, formal, loafers, sandals, boots' },
        brand: { type: 'string' },
        gender: { type: 'string', enum: ['men', 'women', 'unisex', 'kids'] },
        size: { type: 'string', description: 'Shoe size exactly as the customer said, e.g. "42" or "UK 8"' },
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
    description: 'Get full verified details of one product by its product ID (e.g. RV-1023).',
    parameters: { type: 'object', properties: { product_id: { type: 'string' } }, required: ['product_id'] },
  },
  {
    name: 'send_product_photos',
    description:
      'Send real product photos to the customer on WhatsApp, each captioned with name, ID, size, price and availability from the database.',
    parameters: {
      type: 'object',
      properties: {
        product_ids: { type: 'array', items: { type: 'string' }, description: '1 to 4 product IDs' },
        all_photos: { type: 'boolean', description: 'Send every photo of a single product (customer wants more pictures)' },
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
    name: 'save_customer_details',
    description: 'Save what you learned about the customer to the CRM (name, city, address, type, language, tags).',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        city: { type: 'string' },
        address: { type: 'string' },
        customer_type: { type: 'string', enum: ['retail', 'wholesale', 'general'] },
        language: { type: 'string', enum: ['english', 'urdu', 'roman_urdu'] },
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
    name: 'create_order_draft',
    description:
      'Create (or replace) the order awaiting confirmation once ALL details are collected. Automatically sends the summary with Confirm/Change buttons.',
    parameters: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: { product_id: { type: 'string' }, size: { type: 'string' }, quantity: { type: 'integer' } },
            required: ['product_id', 'quantity'],
          },
        },
        customer_name: { type: 'string' },
        phone: { type: 'string', description: 'Contact number; use the WhatsApp number if the customer agreed' },
        address: { type: 'string', description: 'Complete delivery address' },
        city: { type: 'string' },
        payment_method: { type: 'string', enum: ['cod', 'bank_transfer'] },
        order_type: { type: 'string', enum: ['retail', 'wholesale'] },
        notes: { type: 'string' },
      },
      required: ['items', 'customer_name', 'phone', 'address', 'city', 'payment_method'],
    },
  },
  {
    name: 'confirm_order',
    description: 'Confirm the pending order ONLY after the customer explicitly confirmed the summary. Sends confirmation automatically.',
    parameters: { type: 'object', properties: { order_number: { type: 'string' } }, required: ['order_number'] },
  },
  {
    name: 'cancel_order_draft',
    description: 'Cancel an order that is still awaiting confirmation (customer changed their mind).',
    parameters: { type: 'object', properties: { order_number: { type: 'string' } }, required: ['order_number'] },
  },
  {
    name: 'get_order_status',
    description: "Look up this customer's orders (optionally one order number).",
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
        notes: { type: 'string' },
      },
    },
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
          enum: ['customer_request', 'complaint', 'refund_exchange', 'missing_info', 'wholesale_negotiation', 'payment_verification', 'other'],
        },
        order_number: { type: 'string' },
      },
      required: ['reason', 'category'],
    },
  },
];

function photoCaption(p, audience = 'retail') {
  const price = audience === 'wholesale' && p.is_wholesale
    ? `${formatPKR(p.wholesale_price)} per pair (wholesale)${p.wholesale_min_qty ? `, min ${p.wholesale_min_qty} pairs` : ''}`
    : p.is_retail ? formatPKR(p.price) : 'Wholesale only';
  const avail = p.quantity <= 0 ? '❌ Out of stock' : p.stock_status === 'low_stock' ? `⚡ Only ${p.quantity} left` : '✅ Available';
  return [
    `*${p.name}*${p.brand ? ` (${p.brand})` : ''}`,
    `ID: ${p.sku}`,
    p.sizes.length ? `Size: ${p.sizes.join(', ')}` : null,
    p.color ? `Colour: ${p.color}` : null,
    `Condition: ${p.condition_grade}`,
    `Price: ${price}`,
    avail,
  ].filter(Boolean).join('\n');
}

/**
 * Execute one tool call. ctx = { customer, conversation, settings, effects }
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
        const filters = {
          q: args.query,
          category: args.category,
          brand: args.brand,
          gender: args.gender,
          size: args.size,
          color: args.color,
          shoeType: args.shoe_type,
          maxPrice: args.max_price,
          minPrice: args.min_price,
          purpose: args.purpose,
          inStockOnly: !args.include_out_of_stock,
          limit: Math.min(args.limit || 6, 10),
        };
        const { items, total } = await searchProducts(filters);
        const view = (p) => productForAI(p, { audience });
        if (items.length) return { results: items.map(view), total };
        // Nothing matches exactly: look for real alternatives by relaxing one filter at a time.
        const relaxations = [
          ['color', { color: undefined }], ['size', { size: undefined }], ['budget', { maxPrice: undefined, minPrice: undefined }],
          ['brand', { brand: undefined }], ['type', { shoeType: undefined, category: undefined }], ['search words', { q: undefined }],
        ];
        for (const [dropped, change] of relaxations) {
          if (Object.keys(change).every((k) => filters[k] === undefined || filters[k] === null || filters[k] === '')) continue;
          const alt = await searchProducts({ ...filters, ...change, limit: 4 });
          if (alt.items.length) {
            return {
              results: [],
              total: 0,
              alternatives: alt.items.map(view),
              alternatives_ignore: dropped,
              note: `Nothing matches exactly. These real items match everything except the ${dropped}. Tell the customer honestly, then offer them.`,
            };
          }
        }
        return { results: [], total: 0, note: 'No matching products in inventory. Tell the customer honestly; ask if they would like something else or a human to check new stock.' };
      }

      case 'get_product_details': {
        const p = await getProductBySku(args.product_id);
        if (!p || !p.active) return { error: `No product with ID ${args.product_id}` };
        return { product: productForAI(p, { audience }) };
      }

      case 'send_product_photos': {
        const ids = [...new Set(args.product_ids || [])].slice(0, 4);
        const sent = [];
        const problems = [];
        for (const id of ids) {
          const p = await getProductBySku(id);
          if (!p || !p.active) {
            problems.push(`${id}: not found`);
            continue;
          }
          const images = args.all_photos && ids.length === 1 ? p.images.slice(0, 6) : p.images.slice(0, 1);
          if (!images.length) {
            await sendToCustomer({ ...ctx, sender: 'ai', text: photoCaption(p, audience), metadata: { product_sku: p.sku } });
            problems.push(`${p.sku}: no photo uploaded yet (details sent as text)`);
            effects.autoSent = true;
            continue;
          }
          for (let i = 0; i < images.length; i++) {
            const r = await sendToCustomer({
              ...ctx,
              sender: 'ai',
              kind: 'image',
              imageUrl: whatsappImageUrl(images[i].url),
              text: i === 0 ? photoCaption(p, audience) : undefined,
              metadata: { product_sku: p.sku },
            });
            if (r.ok) effects.autoSent = true;
            else problems.push(`${p.sku}: sending failed`);
          }
          sent.push(p.sku);
        }
        return { sent, problems, note: 'Photos with captions are already delivered. Do not repeat the details; ask a short follow-up question.' };
      }

      case 'send_product_video': {
        const p = await getProductBySku(args.product_id);
        if (!p || !p.active) return { error: `No product with ID ${args.product_id}` };
        if (!p.videos.length) {
          return { sent: false, note: 'No video uploaded for this product. Offer more photos instead (send_product_photos with all_photos).' };
        }
        const r = await sendToCustomer({
          ...ctx,
          sender: 'ai',
          kind: 'video',
          videoUrl: p.videos[0].url,
          text: `🎥 ${p.name} (${p.sku})`,
          metadata: { product_sku: p.sku },
        });
        if (!r.ok) return { sent: false, error: 'Sending the video failed. Offer photos instead.' };
        effects.autoSent = true;
        return { sent: true, note: 'Video delivered. Ask a short follow-up question.' };
      }

      case 'save_customer_details': {
        const cols = [];
        const vals = [];
        for (const k of ['name', 'city', 'address', 'customer_type', 'language']) {
          if (args[k]) {
            cols.push(k);
            vals.push(String(args[k]).slice(0, 500));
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

      case 'create_order_draft': {
        const order = await createOrderDraft({ customer: ctx.customer, conversation, input: args, createdBy: 'ai' });
        const r = await sendToCustomer({
          ...ctx,
          sender: 'ai',
          kind: 'buttons',
          text: orderSummaryText(order),
          buttons: [
            { id: `confirm_order:${order.order_number}`, title: '✅ Confirm order' },
            { id: `change_order:${order.order_number}`, title: '✏️ Change' },
          ],
          metadata: { order_number: order.order_number },
        });
        effects.autoSent = true;
        effects.suppressReply = true;
        return {
          order_number: order.order_number,
          status: 'pending_confirmation',
          total_pkr: order.total,
          summary_sent: r.ok,
          note: 'Summary with Confirm/Change buttons was sent. Wait for the customer to confirm.',
        };
      }

      case 'confirm_order': {
        const order = await getOrderByNumber(args.order_number);
        if (!order || order.customer_id !== ctx.customer.id) return { error: 'Order not found for this customer' };
        if (order.status !== 'pending_confirmation') return { error: `Order is already ${order.status}` };
        const confirmed = await changeOrderStatus(order.id, 'confirmed', { by: 'ai', note: 'Customer confirmed on WhatsApp' });
        await addCustomerTags(ctx.customer.id, ['customer']);
        await sendToCustomer({ ...ctx, sender: 'ai', text: orderConfirmedText(confirmed, settings), metadata: { order_number: confirmed.order_number } });
        effects.autoSent = true;
        effects.suppressReply = true;
        return { order_number: confirmed.order_number, status: 'confirmed', confirmation_sent: true };
      }

      case 'cancel_order_draft': {
        const order = await getOrderByNumber(args.order_number);
        if (!order || order.customer_id !== ctx.customer.id) return { error: 'Order not found for this customer' };
        if (order.status !== 'pending_confirmation') {
          return { error: 'Only unconfirmed orders can be cancelled by you. Hand over to a human for confirmed orders.' };
        }
        await changeOrderStatus(order.id, 'cancelled', { by: 'ai', note: 'Customer cancelled before confirming' });
        return { order_number: order.order_number, status: 'cancelled' };
      }

      case 'get_order_status': {
        const rows = await many(
          `select order_number, status, payment_status, total, courier, tracking_number, created_at
             from orders where customer_id = $1 ${args.order_number ? 'and upper(order_number) = upper($2)' : ''}
            order by created_at desc limit 5`,
          args.order_number ? [ctx.customer.id, args.order_number] : [ctx.customer.id],
        );
        return rows.length ? { orders: rows } : { orders: [], note: 'No orders found for this WhatsApp number.' };
      }

      case 'create_wholesale_lead': {
        const { lead, updated } = await createWholesaleLead({ customer: ctx.customer, conversation, data: args });
        return { lead_id: lead.id, updated, note: 'Team has been notified. Custom prices are decided by the team only.' };
      }

      case 'request_human_handover': {
        if (args.category === 'payment_verification' && args.order_number) {
          await query(
            `update orders set payment_status = 'awaiting_verification'
              where upper(order_number) = upper($1) and customer_id = $2 and payment_status = 'unpaid'`,
            [args.order_number, ctx.customer.id],
          );
        }
        await activateHandover({ conversation, customer: ctx.customer, reason: args.reason || 'AI requested', category: args.category, triggeredBy: 'ai' });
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
    throw err;
  }
}
