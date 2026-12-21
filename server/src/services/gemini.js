import { config } from '../config.js';
import { ExternalApiError } from '../lib/errors.js';

/**
 * Google Gemini REST client (generateContent with function calling).
 * Docs: https://ai.google.dev/gemini-api/docs/function-calling
 */
export function isGeminiConfigured() {
  return Boolean(config.gemini.apiKey);
}

export async function generateContent({ model, systemInstruction, contents, tools, temperature = 0.6, maxOutputTokens = 1024 }) {
  if (!config.gemini.apiKey) throw new ExternalApiError('Gemini', 0, 'GEMINI_API_KEY is not configured');
  const useModel = model || config.gemini.model;
  const body = {
    contents,
    generationConfig: { temperature, maxOutputTokens },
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

  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${config.gemini.apiBase}/models/${encodeURIComponent(useModel)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.gemini.apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.gemini.timeoutMs),
    });
    const text = await res.text();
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
      return { content: candidate.content, finishReason: candidate.finishReason, usage: data.usageMetadata };
    }
    lastErr = new ExternalApiError('Gemini', res.status, data?.error?.message || res.statusText);
    // Retry on rate limits / transient server errors.
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, config.isTest ? 10 : 800 * (attempt + 1)));
      continue;
    }
    break;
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
