import { config } from '../config.js';
import { many, one, query } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { toWhatsAppFormat } from '../lib/format.js';
import { extractFunctionCalls, extractText, generateContent, isGeminiConfigured } from '../services/gemini.js';
import { activateHandover } from '../services/handover.js';
import { getHistory, sendToCustomer } from '../services/messaging.js';
import { getPendingDraft } from '../services/orders.js';
import { getSettings } from '../services/settings.js';
import { whatsapp, isWhatsAppConfigured } from '../services/whatsapp.js';
import { buildSystemPrompt, SUMMARY_PROMPT } from './prompt.js';
import { executeTool, TOOL_DECLARATIONS } from './tools.js';

const MAX_TOOL_ROUNDS = 6;
const MAX_INLINE_IMAGE_BYTES = 4 * 1024 * 1024;

function messageToText(m) {
  if (m.direction === 'inbound') {
    const base = m.body || '';
    if (m.type === 'image') return `[Customer sent a photo]${base ? ` ${base}` : ''}`;
    if (m.type === 'audio') return '[Customer sent a voice note — you cannot listen to it; politely ask them to type]';
    if (m.type === 'video') return `[Customer sent a video]${base ? ` ${base}` : ''}`;
    if (m.type === 'location') return `[Customer shared a location] ${base}`;
    if (m.type === 'sticker') return '[Customer sent a sticker]';
    return base || `[${m.type} message]`;
  }
  if (m.type === 'image') return `[Sent product photo]\n${m.body || ''}`;
  if (m.sender === 'admin') return `(Message from REVIVE PK team member) ${m.body || ''}`;
  return m.body || '';
}

/** Convert stored messages to Gemini contents, merging consecutive same-role turns. */
export async function buildContents(history) {
  const contents = [];
  // The latest unanswered inbound photos are attached so Gemini can actually see them.
  const lastOutboundIdx = history.map((m) => m.direction).lastIndexOf('outbound');
  for (let idx = 0; idx < history.length; idx++) {
    const m = history[idx];
    const role = m.direction === 'inbound' ? 'user' : 'model';
    const parts = [{ text: messageToText(m) }];
    if (role === 'user' && m.type === 'image' && m.media_id && idx > lastOutboundIdx && isWhatsAppConfigured()) {
      try {
        const media = await whatsapp.downloadMedia(m.media_id);
        if (media.buffer.length <= MAX_INLINE_IMAGE_BYTES && media.mimeType.startsWith('image/')) {
          parts.push({ inlineData: { mimeType: media.mimeType, data: media.buffer.toString('base64') } });
        }
      } catch (err) {
        await logger.error('agent.media_download', err, { messageId: m.id });
      }
    }
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else contents.push({ role, parts });
  }
  if (contents[0]?.role === 'model') contents.unshift({ role: 'user', parts: [{ text: '(Customer started the chat)' }] });
  return contents;
}

/**
 * Generate and send the AI reply for a conversation whose latest message is from the customer.
 * Returns { replied, reason }.
 */
export async function runAgent(conversationId) {
  const conversation = await one('select * from conversations where id = $1', [conversationId]);
  if (!conversation) return { replied: false, reason: 'no_conversation' };
  const customer = await one('select * from customers where id = $1', [conversation.customer_id]);
  const settings = await getSettings();

  if (conversation.mode === 'human') return { replied: false, reason: 'human_mode' };
  if (!settings.ai_enabled) return { replied: false, reason: 'ai_disabled' };

  const history = await getHistory(conversationId, config.historyLimit);
  const last = history[history.length - 1];
  if (!last || last.direction !== 'inbound') return { replied: false, reason: 'nothing_to_answer' };

  if (!isGeminiConfigured()) {
    await escalateOnFailure({ conversation, customer, settings, reason: 'GEMINI_API_KEY is not configured' });
    return { replied: false, reason: 'gemini_not_configured' };
  }

  const draftOrder = await getPendingDraft(conversationId);
  const recentOrders = await many(
    `select order_number, status, payment_status from orders where customer_id = $1 and status <> 'pending_confirmation'
      order by created_at desc limit 3`,
    [customer.id],
  );
  const ctx = { customer, conversation, settings, effects: {} };
  const contents = await buildContents(history);

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const systemInstruction = buildSystemPrompt({ settings, customer: ctx.customer, conversation, draftOrder, recentOrders });
      const { content } = await generateContent({
        model: settings.ai_model || undefined,
        systemInstruction,
        contents,
        tools: TOOL_DECLARATIONS,
        temperature: settings.ai_temperature,
      });
      const calls = extractFunctionCalls(content);
      if (!calls.length) {
        const text = toWhatsAppFormat(extractText(content));
        // The owner may have taken over (e.g. replied from the phone) while the model was thinking.
        if (text && (await takenOver(conversationId))) return { replied: false, reason: 'human_mode' };
        if (text && !ctx.effects.suppressReply) {
          await sendToCustomer({ conversation, customer: ctx.customer, sender: 'ai', text });
          return { replied: true };
        }
        if (text && ctx.effects.suppressReply && !ctx.effects.handover && text.length <= 200) {
          // A short add-on line after an automatic summary/confirmation is fine.
          await sendToCustomer({ conversation, customer: ctx.customer, sender: 'ai', text });
        }
        return { replied: Boolean(ctx.effects.autoSent || text), reason: text ? undefined : 'empty_reply' };
      }
      // Echo the model turn verbatim (keeps thought signatures intact), then the tool results.
      contents.push(content);
      const responses = [];
      for (const call of calls) {
        const result = await executeTool(call.name, call.args, ctx);
        logger.info('agent.tool', { conversationId, tool: call.name });
        responses.push({ functionResponse: { name: call.name, response: result } });
      }
      contents.push({ role: 'user', parts: responses });
      if (ctx.effects.handover) return { replied: true, reason: 'handover' };
    }
    await logger.error('agent.loop', new Error('Tool loop limit reached'), { conversationId });
    if (!ctx.effects.autoSent) await escalateOnFailure({ conversation, customer, settings, reason: 'AI tool loop limit reached' });
    return { replied: Boolean(ctx.effects.autoSent), reason: 'loop_limit' };
  } catch (err) {
    await logger.error('agent.run', err, { conversationId });
    if (!ctx.effects.autoSent) await escalateOnFailure({ conversation, customer, settings, reason: `AI error: ${err.message}` });
    return { replied: false, reason: 'error' };
  }
}

async function takenOver(conversationId) {
  const row = await one('select mode from conversations where id = $1', [conversationId]);
  return row?.mode === 'human';
}

/** When the AI cannot answer, never leave the customer hanging: hand over to a human. */
async function escalateOnFailure({ conversation, customer, settings, reason }) {
  await activateHandover({ conversation, customer, reason, category: 'ai_error', triggeredBy: 'system' });
  await sendToCustomer({ conversation, customer, sender: 'system', text: settings.handover_message });
}

export async function summarizeConversation(conversationId) {
  if (!isGeminiConfigured()) throw new Error('GEMINI_API_KEY is not configured');
  const history = await getHistory(conversationId, 80);
  if (!history.length) return null;
  const transcript = history
    .map((m) => `${m.direction === 'inbound' ? 'Customer' : m.sender === 'admin' ? 'Team' : 'Bot'}: ${messageToText(m)}`)
    .join('\n');
  const settings = await getSettings();
  const { content } = await generateContent({
    model: settings.ai_model || undefined,
    systemInstruction: SUMMARY_PROMPT,
    contents: [{ role: 'user', parts: [{ text: transcript.slice(-30000) }] }],
    temperature: 0.2,
    maxOutputTokens: 400,
  });
  const summary = extractText(content);
  await query('update conversations set summary = $2, summary_at = now() where id = $1', [conversationId, summary]);
  return summary;
}
