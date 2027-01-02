import { config } from '../config.js';
import { many, one, query } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { cleanReply, toWhatsAppFormat } from '../lib/format.js';
import { detectLanguage, languageName } from '../lib/language.js';
import { logActivity } from '../services/activity.js';
import { extractFunctionCalls, extractText, generateContent, isGeminiConfigured } from '../services/gemini.js';
import { activateHandover } from '../services/handover.js';
import { getHistory, sendToCustomer } from '../services/messaging.js';
import { getActiveOrder } from '../services/orders.js';
import { getSettings } from '../services/settings.js';
import { answersAloud, sendVoiceNote, voiceDecision } from '../services/voice.js';
import { getAccount } from '../services/accounts.js';
import { messageLanguage } from '../services/orderMessages.js';
import { currentLead } from '../services/wholesale.js';
import { isWhatsAppConfigured, whatsappFor } from '../services/whatsapp.js';
import { buildSystemPrompt, lastQuestionOf, SUMMARY_PROMPT } from './prompt.js';
import { discussedProducts, executeTool, TOOL_DECLARATIONS } from './tools.js';

const MAX_TOOL_ROUNDS = 6;
const MAX_INLINE_IMAGE_BYTES = 4 * 1024 * 1024;

/** What a message from the WhatsApp catalogue is about, in words. */
function catalogueText(c) {
  const list = c.items.map((i) => `${i.sku}${c.cart ? ` x${i.quantity}` : ''}`).join(', ');
  return [
    list && (c.cart
      ? `The customer sent a cart from our WhatsApp catalogue: ${list}. It is a wish, not an order yet: check the stock and go on as with any order.`
      : `The customer wrote this about a pair in our WhatsApp catalogue: ${list}.`),
    c.unknown && `${c.cart ? `${c.unknown} item(s) of the cart` : 'The catalogue item the customer wrote about'} could not be found: not in our inventory. Ask which shoe and size they mean, do not guess.`,
  ].filter(Boolean).join(' ');
}

/** One line per message for the team's conversation summary (never shown to the reply model). */
function messageToText(m) {
  if (m.direction === 'inbound') {
    const base = m.body || '';
    if (m.type === 'image') return `[Customer sent a photo]${base ? ` ${base}` : ''}`;
    if (m.type === 'audio') {
      const v = m.metadata?.voice;
      if (v?.transcribed && base) {
        const lang = v.language && v.language !== 'unclear' ? languageName(v.language) : 'language unclear';
        return `[Voice note, auto-transcribed (${lang}${v.confidence === 'low' ? ', low confidence' : ''})]: "${base}"`;
      }
      if (v?.transcribed) return '[Voice note with no clear speech: politely ask the customer to repeat or type the message]';
      return '[Customer sent a voice note that could not be transcribed: politely ask them to type the message or send it again]';
    }
    if (m.type === 'video') return `[Customer sent a video]${base ? ` ${base}` : ''}`;
    if (m.type === 'location') return `[Customer shared a location] ${base}`;
    if (m.type === 'sticker') return '[Customer sent a sticker]';
    if (m.metadata?.catalogue) return `[${catalogueText(m.metadata.catalogue)}] ${base}`;
    return base || `[${m.type} message]`;
  }
  if (m.type === 'image') return `[Sent product photo]\n${m.body || ''}`;
  if (m.type === 'audio') return `[Sent as a voice note] ${m.body || ''}`;
  if (m.type === 'interactive' || m.type === 'template') return m.body || '';
  if (m.sender === 'admin') return `(Message from REVIVE PK team member) ${m.body || ''}`;
  return m.body || '';
}

const note = (s) => `<context>${s}</context>`;

/**
 * The language of the next reply ('ur' | 'roman_urdu' | 'en' | null), decided here and told to the model on every turn.
 * Speech in anything but English is answered in Urdu letters, which the voice pronounces correctly.
 */
export function replyLanguage(history) {
  for (const m of history.filter((x) => x.direction === 'inbound').reverse()) {
    const spoken = m.type === 'audio' && m.metadata?.voice?.language;
    if (spoken && spoken !== 'unclear') return spoken === 'en' ? 'en' : 'ur';
    const { language, confident } = detectLanguage(m.body);
    if (confident || language === 'roman_urdu') return ['en', 'roman_urdu'].includes(language) ? language : 'ur';
  }
  return null;
}

/**
 * A stored message as { role, texts, note }. Everything that is not the customer's or our own words is a note.
 * Notes are only ever placed in USER turns: the model imitates its own earlier turns, so a label there would come
 * back in the next reply and reach the customer.
 */
function historyParts(m) {
  if (m.direction === 'inbound') {
    const base = m.body || '';
    if (m.type === 'image') return { role: 'user', texts: [note('The customer sent a photo.'), base] };
    if (m.type === 'audio') {
      const v = m.metadata?.voice;
      if (v?.transcribed && base) {
        const lang = v.language && v.language !== 'unclear' ? `, in ${languageName(v.language)}` : '';
        return { role: 'user', texts: [note(`The customer SAID this aloud${lang}. Written by speech recognition${v.confidence === 'low' ? ' with low confidence' : ''}, so single words may be wrong.`), base] };
      }
      return { role: 'user', texts: [note(v?.transcribed
        ? 'The customer sent a voice note with no clear speech. Politely ask them to repeat it or type the message.'
        : 'The customer sent a voice note that could not be transcribed. Politely ask them to type the message or send it again.')] };
    }
    if (m.type === 'video') return { role: 'user', texts: [note('The customer sent a video.'), base] };
    if (m.type === 'location') return { role: 'user', texts: [note('The customer shared a location.'), base] };
    if (m.type === 'sticker') return { role: 'user', texts: [note('The customer sent a sticker.')] };
    if (m.metadata?.catalogue) return { role: 'user', texts: [note(catalogueText(m.metadata.catalogue)), base] };
    return { role: 'user', texts: [base || note(`The customer sent a message of type ${m.type}.`)] };
  }
  // Older rows can still hold a copied label: it is cleaned here too, so it cannot teach the model again.
  const body = m.sender === 'ai' ? cleanReply(m.body) : m.body || '';
  return {
    role: 'model',
    texts: [body],
    note: m.type === 'image' ? 'photo' : m.type === 'video' ? 'video' : m.sender === 'admin' ? 'team' : null,
  };
}

function deliveryNote(sent) {
  const parts = [];
  if (sent.photo) parts.push(`${sent.photo} product photo${sent.photo > 1 ? 's were' : ' was'} delivered`);
  if (sent.video) parts.push('a product video was delivered');
  if (sent.team) parts.push('the last message before this was written by a REVIVE PK team member, not by you');
  return parts.length ? note(`Before this message: ${parts.join('; ')}.`) : null;
}

/** Convert stored messages to Gemini contents, merging consecutive same-role turns. */
export async function buildContents(history, accountId) {
  const contents = [];
  const canDownload = await isWhatsAppConfigured(accountId);
  // The latest unanswered inbound photos are attached so Gemini can actually see them.
  const lastOutboundIdx = history.map((m) => m.direction).lastIndexOf('outbound');
  let sent = {};
  for (let idx = 0; idx < history.length; idx++) {
    const m = history[idx];
    const { role, texts, note: sentNote } = historyParts(m);
    if (sentNote) sent[sentNote] = (sent[sentNote] || 0) + 1;
    else if (role === 'model') delete sent.team;
    if (role === 'user') {
      texts.unshift(deliveryNote(sent));
      sent = {};
    }
    const parts = texts.filter(Boolean).map((text) => ({ text }));
    if (!parts.length) continue;
    if (role === 'user' && m.type === 'image' && m.media_id && idx > lastOutboundIdx && canDownload) {
      try {
        const media = await (await whatsappFor(accountId)).downloadMedia(m.media_id);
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
  if (contents[0]?.role === 'model') contents.unshift({ role: 'user', parts: [{ text: note('The customer started the chat.') }] });
  return contents;
}

/**
 * Automatic messages the system sent right after the customer's latest message (the welcome for a new chat,
 * a queued order summary) are moved before that message, so the model sees the customer's message last and
 * answers it. A reply from the AI or the team after the customer's message keeps the order (nothing to answer).
 */
export function answerOrder(history) {
  let i = history.length;
  while (i > 0 && history[i - 1].direction === 'outbound' && history[i - 1].sender === 'system') i--;
  if (i === history.length) return history;
  let j = i;
  while (j > 0 && history[j - 1].direction === 'inbound') j--;
  if (j === i) return history;
  return [...history.slice(0, j), ...history.slice(i), ...history.slice(j, i)];
}

/**
 * A message that arrived while the AI was still writing is stored BEFORE that answer, although the answer knew nothing
 * about it. It is moved behind the answer, so it counts as unanswered and the next run replies to it.
 * Once the team has written after it, the message is theirs and the order stays.
 */
export function lateMessagesLast(history) {
  const idx = history.findLastIndex((m) => m.direction === 'outbound' && m.sender === 'ai' && m.metadata?.seen_up_to);
  if (idx < 0) return history;
  const seen = Number(history[idx].metadata.seen_up_to);
  const late = history.slice(0, idx).filter((m) => m.direction === 'inbound' && m.id > seen);
  if (!late.length || history.some((m) => m.sender === 'admin' && m.id > late[0].id)) return history;
  return [...history.slice(0, idx + 1).filter((m) => !late.includes(m)), ...late, ...history.slice(idx + 1)];
}

/**
 * Generate and send the AI reply for a conversation whose latest message is from the customer.
 * quiet: a second try after a failure; when it fails again the customer and the team hear nothing new.
 * Returns { replied, reason, error }.
 */
export async function runAgent(conversationId, { quiet = false } = {}) {
  const run = { seenUpTo: null, quiet };
  try {
    return await answer(conversationId, run);
  } finally {
    // Every message of this answer remembers the last customer message it knew about (see lateMessagesLast).
    if (run.seenUpTo) await query(
      `update messages set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('seen_up_to', $2::bigint)
        where conversation_id = $1 and id > $2 and direction = 'outbound' and sender = 'ai'`,
      [conversationId, run.seenUpTo],
    ).catch((err) => logger.error('agent.seen', err, { conversationId }));
  }
}

async function answer(conversationId, run) {
  const conversation = await one('select * from conversations where id = $1', [conversationId]);
  if (!conversation) return { replied: false, reason: 'no_conversation' };
  const customer = await one('select * from customers where id = $1', [conversation.customer_id]);
  const settings = await getSettings();

  if (conversation.mode === 'human') return { replied: false, reason: 'human_mode' };
  if (!settings.ai_enabled) return { replied: false, reason: 'ai_disabled' };

  const stored = await getHistory(conversationId, config.historyLimit);
  const history = answerOrder(lateMessagesLast(stored));
  const last = history[history.length - 1];
  if (!last || last.direction !== 'inbound') return { replied: false, reason: 'nothing_to_answer' };
  run.seenUpTo = Math.max(...stored.filter((m) => m.direction === 'inbound').map((m) => m.id));

  if (!isGeminiConfigured()) {
    await escalateOnFailure({ conversation, customer, settings, reason: 'GEMINI_API_KEY is not configured' });
    return { replied: false, reason: 'gemini_not_configured' };
  }

  const draftOrder = await getActiveOrder(conversationId);
  const recentOrders = await many(
    `select order_number, status, payment_status from orders where customer_id = $1 and id <> $2
      order by created_at desc limit 3`,
    [customer.id, draftOrder?.id || 0],
  );
  const ctx = { customer, conversation, settings, effects: {}, lastInbound: last };
  const account = await getAccount(conversation.account_id);
  const contents = await buildContents(history, conversation.account_id);
  const language = replyLanguage(history);
  // Messages the system writes itself (payment details, order summaries) follow the language the customer writes in.
  if (language && (!customer.language || messageLanguage(customer) !== language)) {
    await query('update customers set language = $2 where id = $1', [customer.id, language]);
    customer.language = language;
  }
  const products = await discussedProducts(conversation, customer);
  const lead = await currentLead(customer.id);
  const spoken = answersAloud(settings, last);

  let askedAgain = false;
  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const systemInstruction = buildSystemPrompt({ settings, customer: ctx.customer, conversation, draftOrder, recentOrders, account, language, spoken, products, lead, lastQuestion: lastQuestionOf(history) });
      const { content } = await generateContent({
        model: settings.ai_model || undefined,
        systemInstruction,
        contents,
        tools: TOOL_DECLARATIONS,
        temperature: settings.ai_temperature,
      });
      const calls = extractFunctionCalls(content);
      if (!calls.length) {
        const text = cleanReply(toWhatsAppFormat(extractText(content)));
        // Nothing usable (empty, or only internal notes): ask once more instead of leaving the customer without an answer.
        if (!text && !ctx.effects.autoSent && !ctx.effects.suppressReply && !askedAgain) {
          askedAgain = true;
          contents.push({ role: 'user', parts: [{ text: note('Your last reply was empty. Write the reply to the customer now, only the words they should read.') }] });
          continue;
        }
        // The owner may have taken over (e.g. replied from the phone) while the model was thinking.
        if (text && (await takenOver(conversationId))) return { replied: false, reason: 'human_mode' };
        if (text && !ctx.effects.suppressReply) {
          await deliverReply({ conversation, customer: ctx.customer, settings, text, lastInbound: last });
          return { replied: true };
        }
        if (text && ctx.effects.suppressReply && !ctx.effects.complete && !ctx.effects.handover && text.length <= 200) {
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
    if (ctx.effects.autoSent) return { replied: true, reason: 'cut_off' };
    if (!run.quiet) await escalateOnFailure({ conversation, customer, settings, reason: `AI error: ${plainReason(err)}` });
    return { replied: false, reason: 'error', error: err };
  }
}

/**
 * Send the AI's reply: a voice note is answered with a voice note, a typed message with text (voice settings).
 * Text replaces the voice note only when no correct speech could be made, so nobody is left without an answer.
 */
async function deliverReply({ conversation, customer, settings, text, lastInbound }) {
  const decision = await voiceDecision({ settings, lastInbound, replyText: text, customerLanguage: customer.language });
  if (!decision.speak) {
    if (settings.voice_enabled && lastInbound?.type === 'audio' && decision.reason !== 'text_mode') {
      await logActivity({ type: 'voice_skipped', conversationId: conversation.id, customerId: customer.id, language: decision.language, ok: false, detail: { reason: decision.reason } });
    }
    await sendToCustomer({ conversation, customer, sender: 'ai', text });
    return;
  }
  if (decision.mode === 'text_voice') await sendToCustomer({ conversation, customer, sender: 'ai', text });
  const v = await sendVoiceNote({ conversation, customer, settings, speech: decision.speech, language: decision.language });
  if (!v.ok && decision.mode === 'voice') await sendToCustomer({ conversation, customer, sender: 'ai', text });
}

async function takenOver(conversationId) {
  const row = await one('select mode from conversations where id = $1', [conversationId]);
  return row?.mode === 'human';
}

/** The alert on the team's phone says what to do, not what the server of Google wrote. */
function plainReason(err) {
  if (err.status !== 429) return err.message;
  const next = err.details?.retryAt;
  const at = next && new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', hour: 'numeric', minute: '2-digit', hour12: true }).format(next);
  return `the free ${err.details?.daily ? 'daily ' : ''}limit of Gemini is used up. Please answer this customer. ${at ? `From about ${at}` : 'When the limit is free again'} the AI answers everyone who is still waiting.`;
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
