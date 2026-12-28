import { config } from '../config.js';
import { ExternalApiError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

/**
 * Google Gemini REST client (generateContent with function calling).
 * Docs: https://ai.google.dev/gemini-api/docs/function-calling
 */
export function isGeminiConfigured() {
  return Boolean(config.gemini.apiKey);
}

/** What a full quota says about itself: is it the one of the day, and when is it free again? */
function quotaDetails(message = '') {
  const m = /retry in (?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i.exec(message);
  const wait = m ? ((Number(m[1] || 0) * 60 + Number(m[2] || 0)) * 60 + Number(m[3] || 0)) * 1000 : 0;
  return { daily: /per day/i.test(message), ...(wait > 60_000 && { retryAt: new Date(Date.now() + wait) }) };
}

/** Thought signatures belong to the model that wrote them; another model gets the documented placeholder. */
const writtenBy = new WeakMap(); // a model turn → the model that wrote it
function contentsFor(model, contents) {
  return contents.map((c) => (c.parts?.some((p) => p.thoughtSignature) && writtenBy.get(c) !== model
    ? { ...c, parts: c.parts.map((p) => (p.thoughtSignature ? { ...p, thoughtSignature: 'skip_thought_signature_validator' } : p)) }
    : c));
}

const PAID = Symbol('paid key');

export async function generateContent({
  model, systemInstruction, contents, tools, temperature = 0.6, maxOutputTokens = 1024, responseSchema, timeoutMs,
}) {
  if (!config.gemini.apiKey) throw new ExternalApiError('Gemini', 0, 'GEMINI_API_KEY is not configured');
  const useModel = model || config.gemini.model;
  const body = {
    contents,
    generationConfig: {
      temperature,
      maxOutputTokens,
      ...(responseSchema ? { responseMimeType: 'application/json', responseSchema } : {}),
    },
    safetySettings: [
      { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
      { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
    ],
  };
  if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };
  if (tools?.length) {
    body.tools = [{ functionDeclarations: tools }];
    body.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
  }

  // Rate-limited or overloaded: the second model answers at once (its quota is separate), then both are tried again.
  // Sometimes a request just hangs. It then gets half the time before the second model is asked, and two hangs end it.
  const spare = [config.gemini.fallbackModel, config.gemini.fallbackModel && config.gemini.model].find((m) => m && m !== useModel) || null;
  const plan = spare ? [useModel, spare, useModel, spare] : [useModel, useModel, useModel];
  // A key of a project with billing answers only when the free limits are used up, so only the overflow costs money.
  if (config.gemini.paidApiKey) plan.push(PAID, PAID);
  let paid = false;
  const full = new Set(); // models whose limit of the day is used up: asking them again is useless
  const limit = timeoutMs || config.gemini.timeoutMs;
  let lastErr;
  let lost = 0;
  for (const [attempt, step] of plan.entries()) {
    if (full.has(step)) continue;
    if (step === PAID && lastErr?.status !== 429 && !paid) break;
    paid = step === PAID;
    const tryModel = paid ? useModel : step;
    let res;
    let text;
    try {
      res = await fetch(`${config.gemini.apiBase}/models/${encodeURIComponent(tryModel)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': paid ? config.gemini.paidApiKey : config.gemini.apiKey },
        body: JSON.stringify({ ...body, contents: contentsFor(tryModel, contents) }),
        signal: AbortSignal.timeout(spare && attempt === 0 ? limit / 2 : limit),
      });
      text = await res.text();
    } catch (err) {
      // No answer in time, or the connection broke.
      logger.warn('Gemini gave no answer', { model: tryModel, error: err.message });
      lastErr = err;
      if (++lost === 2) break;
      continue;
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
    if (res.ok) {
      const candidate = data.candidates?.[0];
      if (!candidate?.content) {
        throw new ExternalApiError('Gemini', 200, `no content (finishReason=${candidate?.finishReason || data.promptFeedback?.blockReason || 'unknown'})`);
      }
      writtenBy.set(candidate.content, tryModel);
      return { content: candidate.content, finishReason: candidate.finishReason, usage: data.usageMetadata };
    }
    const err = new ExternalApiError('Gemini', res.status, data?.error?.message || res.statusText,
      { model: tryModel, ...(res.status === 429 && quotaDetails(data?.error?.message)) });
    // A problem of the spare model alone (for example it was retired) must not hide what happened to the main one.
    if (!lastErr || tryModel === useModel) lastErr = err;
    // Retry on rate limits / transient server errors.
    if (tryModel === useModel && res.status !== 429 && res.status < 500) break;
    if (err.details.daily) full.add(step);
    if (plan.slice(attempt + 1).every((s) => full.has(s))) break;
    if (!(spare && attempt === 0)) await new Promise((r) => setTimeout(r, config.isTest ? 10 : 800 * (attempt + 1)));
  }
  throw lastErr;
}

export function extractText(content) {
  return (content?.parts || [])
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('')
    .trim();
}

export function extractFunctionCalls(content) {
  return (content?.parts || []).filter((p) => p.functionCall).map((p) => p.functionCall);
}

/**
 * One-shot structured answer: Gemini returns JSON matching `schema` (OpenAPI subset, Gemini types).
 * parts may mix text and inline images ({ inlineData: { mimeType, data } }).
 */
export async function generateJson({ model, systemInstruction, parts, schema, temperature = 0.4, maxOutputTokens = 8192, timeoutMs }) {
  const { content, finishReason } = await generateContent({
    model,
    systemInstruction,
    contents: [{ role: 'user', parts }],
    temperature,
    maxOutputTokens,
    responseSchema: schema,
    timeoutMs: timeoutMs || Math.max(config.gemini.timeoutMs, 60000),
  });
  const text = extractText(content);
  const attempts = [text, text.replace(/^```(?:json)?\s*|\s*```$/g, ''), (text.match(/\{[\s\S]*\}/) || [''])[0]];
  for (const a of attempts) {
    try {
      if (a) return JSON.parse(a);
    } catch {
      // try the next form
    }
  }
  throw new ExternalApiError('Gemini', 200, finishReason === 'MAX_TOKENS'
    ? 'The AI answer was cut off. Try fewer variations or shorter instructions.'
    : 'The AI returned an unreadable answer. Please try again.');
}
