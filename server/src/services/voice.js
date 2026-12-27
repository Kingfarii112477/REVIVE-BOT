/**
 * Voice agent: transcribes customers' WhatsApp voice notes and (optionally) answers with a voice note.
 *
 *  incoming: WhatsApp media → Gemini transcription (+ language) → stored as the message text → AI
 *  outgoing: AI reply → speech text → Uplift AI (Urdu, when its key is set), else Gemini speech (a Live native-audio
 *            model or text-to-speech) → Ogg/Opus (libopus) → WhatsApp upload → voice note
 *  web page: AI reply → speech text → Gemini Live audio, streamed to the browser while it is generated (streamSpeech)
 *
 * Audio is only handled in memory: nothing is written to disk or the database. WhatsApp keeps media for 30 days.
 * Voice replies are only sent in languages that passed the round-trip provider test (testLanguage).
 */
import { config } from '../config.js';
import { many, one, query } from '../db/pool.js';
import { ExternalApiError, HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { decodeOggOpus, encodeOggOpus, isWav, oggOpusDuration, opusInfo, parseWav, pcmRms, toMono, writeWav } from '../lib/audio.js';
import {
  detectLanguage, LANGUAGES, normalizeLanguage, numbersIn, numbersHeard, speechLanguage, speechText, textSimilarity, urduLetters,
  VOICE_LANGUAGES,
} from '../lib/language.js';
import { logActivity } from './activity.js';
import { generateJson, isGeminiConfigured } from './gemini.js';
import { liveSpeak } from './liveVoice.js';
import { sendToCustomer } from './messaging.js';
import { DEFAULT_VOICE } from './settings.js';
import { UPLIFT_MODEL, upliftOn, upliftSpeak, upliftVoice } from './upliftVoice.js';
import { whatsappFor } from './whatsapp.js';

export const VOICE_LIMITS = { short: 350, medium: 700, answer: 1000 }; // characters of speech per reply
const MAX_INBOUND_BYTES = 16 * 1024 * 1024;

// ------------------------------------------------------------------ text-to-speech
export function ttsModels(settings) {
  const list = [settings.voice_tts_model || config.voice.ttsModel, config.voice.ttsFallbackModel];
  return list.filter((m, i) => m && list.indexOf(m) === i);
}

/**
 * Every model that can speak, in the order used. The native-audio models come first: on the free tier the
 * text-to-speech models stop after about 10 voice notes a day. A model chosen in the dashboard goes before them.
 * Uplift AI goes before all, but only for Urdu written in Urdu letters (it reads Roman Urdu like English).
 */
export function speechModels(settings, { language, text } = {}) {
  const uplift = upliftOn(settings) && (!language || language === 'ur') && (!text || /[\u0600-\u06FF]/.test(text));
  const list = [uplift && UPLIFT_MODEL, settings.voice_tts_model, ...config.voice.liveModels, ...ttsModels(settings)];
  return list.filter((m, i) => m && list.indexOf(m) === i);
}
const isLive = (model) => config.voice.liveModels.includes(model);

// A model that reported a full quota is skipped for a while instead of costing every reply a failed request.
const resting = new Map(); // model -> time it may be tried again

export function restModel(model, err) {
  const s = Number(err?.status);
  if (err?.service === 'Uplift AI' && [401, 402, 403].includes(s)) resting.set(model, Date.now() + 3600_000); // key or credit
  else if (s === 429) resting.set(model, Date.now() + (/per day|daily|PerDay/i.test(err.message) ? 3600_000 : 20_000));
  else if (s === 404) resting.set(model, Date.now() + 6 * 3600_000);
  else if (s >= 500) resting.set(model, Date.now() + 10_000);
}
export const forgetResting = () => resting.clear();

function available(models) {
  const ready = models.filter((m) => !(resting.get(m) > Date.now()));
  return ready.length ? ready : models;
}

export function voiceName(settings) {
  return settings.voice_name || DEFAULT_VOICE[settings.voice_gender] || DEFAULT_VOICE.female;
}

/** Speaking-style instruction for the TTS model (accent, pace and pitch are requests, not guarantees). */
export function speakingStyle(settings, language) {
  const parts = [
    {
      conversational: 'Warm, friendly and natural, like a helpful shop assistant talking to a customer.',
      clear: 'Calm and very clear, with careful pronunciation.',
      expressive: 'Upbeat and energetic like an enthusiastic sales assistant, without shouting.',
    }[settings.voice_style] || 'Warm, friendly and natural.',
  ];
  if (settings.voice_accent === 'pakistani' && language === 'ur') parts.push('Natural Pakistani Urdu pronunciation.');
  if (settings.voice_accent === 'pakistani' && language === 'en') parts.push('English with a natural Pakistani accent.');
  parts.push({ slow: 'Speak slowly.', fast: 'Speak a little faster than normal.' }[settings.voice_speed] || 'Normal conversational pace.');
  const pitch = { low: 'Use a slightly lower, deeper pitch.', high: 'Use a slightly higher, brighter pitch.' }[settings.voice_pitch];
  if (pitch) parts.push(pitch);
  parts.push('Say prices, sizes and product IDs clearly.');
  return parts.join(' ');
}

function findAudio(data) {
  const items = [...(data?.steps || []).flatMap((s) => s.content || []), ...(data?.outputs || [])];
  return items.find((c) => c && c.type === 'audio' && c.data);
}

async function ttsRequest({ model, text, voice, language, style, timeoutMs = 45000 }) {
  const legacy = /2\.5.*tts/.test(model);
  const url = legacy ? `${config.gemini.apiBase}/models/${encodeURIComponent(model)}:generateContent` : `${config.gemini.apiBase}/interactions`;
  const body = legacy
    ? {
      contents: [{ role: 'user', parts: [{ text: style ? `${style}\nSay exactly: ${text}` : text }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } }, ...(language ? { languageCode: language } : {}) } },
    }
    : {
      model,
      store: false,
      input: [{ type: 'text', text, ...(style ? { annotations: [{ type: 'speech_metadata', style }] } : {}) }],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice, ...(language ? { language } : {}) }] },
    };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.gemini.apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await res.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = {};
  }
  if (!res.ok) throw new ExternalApiError('Gemini TTS', res.status, data?.error?.message || res.statusText, { model });
  const audio = legacy
    ? (() => {
      const p = data.candidates?.[0]?.content?.parts?.find((x) => x.inlineData);
      return p ? { data: p.inlineData.data, mime_type: p.inlineData.mimeType } : null;
    })()
    : findAudio(data);
  if (!audio) throw new ExternalApiError('Gemini TTS', 200, 'the response contained no audio', { model });
  return { buffer: Buffer.from(audio.data, 'base64'), mimeType: audio.mime_type || 'audio/wav', sampleRate: Number(audio.sample_rate) || 24000 };
}

async function ttsPcm({ model, text, voice, language, style }) {
  const out = await ttsRequest({ model, text, voice, language, style });
  if (isWav(out.buffer)) {
    const w = parseWav(out.buffer);
    return { pcm: toMono(w.pcm, w.channels), rate: w.sampleRate };
  }
  if (/l16|pcm/i.test(out.mimeType)) return { pcm: out.buffer.subarray(0, out.buffer.length - (out.buffer.length % 2)), rate: out.sampleRate };
  throw new ExternalApiError('Gemini TTS', 200, `unexpected audio format ${out.mimeType}`, { model });
}

const tryNextModel = (err) => {
  const s = Number(err.status);
  return s === 429 || s >= 500 || s === 404 || err.name === 'TimeoutError' || ['Gemini Live', 'Uplift AI'].includes(err.service) || err.message === 'fetch failed';
};

/**
 * Text → WhatsApp voice note. Returns { ogg, wav, durationSec, model, voice, language, failed: [{ model, error }] }.
 * Tries the configured model, then the others on rate limits / provider errors.
 */
export async function synthesize({ text, settings, language, skip = [] }) {
  if (!isGeminiConfigured()) throw new ExternalApiError('Gemini', 0, 'GEMINI_API_KEY is not configured');
  const lang = speechLanguage(language) || undefined;
  const style = speakingStyle(settings, lang);
  let firstErr;
  const failed = [];
  for (const model of available(speechModels(settings, { language: lang, text }).filter((m) => !skip.includes(m)))) {
    const uplift = model === UPLIFT_MODEL;
    const voice = uplift ? upliftVoice(settings) : voiceName(settings);
    try {
      const { pcm, rate } = uplift ? await upliftSpeak({ text, voice }) : isLive(model)
        ? await liveSpeak({ model, text, voice, style }).then((r) => ({ pcm: r.pcm, rate: r.sampleRate }))
        : await ttsPcm({ model, text, voice, language: lang, style });
      if (pcm.length < rate * 2 * 0.3 || pcmRms(pcm) < 30) throw new ExternalApiError(uplift ? 'Uplift AI' : 'Gemini TTS', 200, 'the generated audio is silent', { model });
      const { ogg, durationSec } = encodeOggOpus(pcm, rate);
      return { ogg, wav: writeWav(pcm, rate), durationSec, model, voice, language: lang, failed };
    } catch (err) {
      firstErr ||= err;
      failed.push({ model, error: err.message.slice(0, 200) });
      // A wrong key, used-up credit or unknown voice needs the owner: Gemini answers meanwhile, so nobody would notice.
      if (uplift && Number(err.status) >= 400 && Number(err.status) < 429) await logger.error('voice.uplift', err);
      restModel(model, err);
      if (!tryNextModel(err)) break;
    }
  }
  throw firstErr || new ExternalApiError('Gemini TTS', 0, 'no speech model is left to try');
}

// ------------------------------------------------------------------ speech-to-text
// Spoken Hindi and Urdu sound alike. Customers are in Pakistan, so both are written as Urdu; Hindi letters are only
// expected when the dashboard tests the Hindi voice.
const sttSchema = (hindi) => ({
  type: 'OBJECT',
  properties: {
    language: { type: 'STRING', enum: ['en', 'ur', ...(hindi ? ['hi'] : []), 'ps', 'fa', 'brh', 'pa', 'sd', 'other', 'unclear'] },
    transcript: {
      type: 'STRING',
      description: hindi ? 'Exact words spoken, in the script described in the instructions'
        : 'What was said: in Urdu letters (اردو رسم الخط) when language is ur, in English when language is en.',
    },
    mixed_with_english: { type: 'BOOLEAN' },
    confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
  },
  required: ['language', 'transcript', 'mixed_with_english', 'confidence'],
  propertyOrdering: ['language', 'transcript', 'mixed_with_english', 'confidence'],
});

/** Brands on sale: "ASICS" and "Hoka" are easily misheard when nobody tells the recogniser that they exist. */
async function brandNames() {
  const rows = await many(`select brand from products where active and brand is not null and brand <> '' group by brand order by count(*) desc limit 25`);
  return rows.map((r) => r.brand);
}

function sttSystem(expect, brands = []) {
  if (!expect || expect === 'ur') {
    // A narrow instruction with one example: the general one below let Urdu come back in Hindi letters.
    return `You are the speech recogniser of a shoe shop in Lahore, Pakistan. Write exactly what was said. Never answer, translate or summarise.
English speech: write English.
Urdu/Hindustani speech, also when mixed with English: write it as a Pakistani newspaper would, in Urdu letters. Brand names, sizes and English words stay in English letters, numbers as digits. Example: جی، مجھے Nike Air Max سائز 9 چاہیے، قیمت 5500 ہے؟
Pashto → Pashto script. Persian/Dari → Persian script. Punjabi and Sindhi → their Pakistani scripts.
If you cannot understand the speech, set language to "unclear" and confidence to "low"; never invent words.${brands.length ? `\nBrands of this shop, for spelling only when you hear them: ${brands.join(', ')}.` : ''}${expect ? '\nThe speaker uses Urdu.' : ''}`;
  }
  return `You transcribe WhatsApp voice notes sent to a Pakistani shoe shop. Write exactly what was said. Never translate, summarise or answer.
Script rules: Urdu → Urdu (Nastaliq/Arabic) script. Hindi → Devanagari. Pashto → Pashto script. Persian/Dari → Persian script.
English words inside other languages stay in English letters. Numbers, sizes and prices as digits.
If you cannot understand the speech or the language, set language to "unclear" and confidence to "low"; never invent words.${
  expect ? `\nThe speaker uses ${LANGUAGES[expect]?.speech || expect}; write it in that language's script.` : ''}`;
}

function sttModel(settings) {
  return settings.voice_stt_model || config.voice.sttModel || settings.ai_model || config.gemini.model;
}

/** Audio types Gemini accepts inline; WhatsApp voice notes are "audio/ogg; codecs=opus". */
function geminiAudioType(mime) {
  const m = String(mime || '').toLowerCase().split(';')[0].trim();
  if (m === 'audio/ogg' || m === 'audio/opus') return 'audio/ogg';
  if (['audio/wav', 'audio/x-wav', 'audio/mp3', 'audio/mpeg', 'audio/aac', 'audio/flac', 'audio/aiff', 'audio/mp4', 'audio/m4a', 'audio/x-m4a'].includes(m)) {
    return m === 'audio/mpeg' ? 'audio/mp3' : m === 'audio/x-wav' ? 'audio/wav' : m === 'audio/x-m4a' || m === 'audio/m4a' ? 'audio/mp4' : m;
  }
  return null;
}

/**
 * Voice note → { transcript, language, mixed, confidence, model, durationSec }.
 * language: en | ur | roman_urdu | hi | ps | fa | brh | unclear
 */
export async function transcribe({ buffer, mimeType, settings, expectLanguage }) {
  if (!isGeminiConfigured()) throw new ExternalApiError('Gemini', 0, 'GEMINI_API_KEY is not configured');
  let type = geminiAudioType(mimeType);
  let data = buffer;
  let durationSec = null;
  if (type === 'audio/ogg' && opusInfo(buffer)) durationSec = oggOpusDuration(buffer);
  if (!type) throw new HttpError(415, `Unsupported audio type ${mimeType}`);
  const model = sttModel(settings);
  const system = sttSystem(expectLanguage, await brandNames());
  const ask = async () => generateJson({
    model,
    systemInstruction: system,
    parts: [{ inlineData: { mimeType: type, data: data.toString('base64') } }, { text: expectLanguage === 'hi' ? 'Transcribe this voice note.' : 'یہ آڈیو اردو رسم الخط میں لکھیں۔ (Transcribe. English speech stays English.)' }],
    schema: sttSchema(expectLanguage === 'hi'),
    temperature: 0,
    maxOutputTokens: 2048,
    timeoutMs: 45000,
  });
  let out;
  try {
    out = await ask();
  } catch (err) {
    // Some models refuse Ogg/Opus: decode it and send plain WAV instead.
    if (Number(err.status) !== 400 || type !== 'audio/ogg' || !opusInfo(buffer)) throw err;
    const dec = decodeOggOpus(buffer, { sampleRate: 16000 });
    data = writeWav(dec.pcm, 16000);
    type = 'audio/wav';
    out = await ask();
  }
  const heard = String(out.transcript || '').trim();
  const transcript = expectLanguage === 'hi' ? heard : urduLetters(heard);
  // Languages outside the supported list (e.g. Punjabi "pa", Sindhi "sd") keep their code: the AI still reads the text.
  let language = normalizeLanguage(out.language) || (out.language && !['other', 'unclear'].includes(out.language) ? out.language : 'unclear');
  const byScript = detectLanguage(transcript);
  // A transcript written in English letters is English or Roman Urdu, whatever the model labelled it.
  if (byScript.language === 'roman_urdu' || (byScript.language === 'en' && language === 'ur')) language = byScript.language;
  if (!transcript) language = 'unclear';
  return {
    transcript,
    language,
    mixed: Boolean(out.mixed_with_english),
    confidence: transcript ? out.confidence || 'medium' : 'low',
    model,
    durationSec,
  };
}

/** Transcribe a customer's voice note and store the text on the message. Returns the stored voice info. */
export async function transcribeInbound({ message, settings, conversation, customer }) {
  let info;
  try {
    const media = await (await whatsappFor(customer.account_id)).downloadMedia(message.media_id, { maxBytes: MAX_INBOUND_BYTES });
    const t = await transcribe({ buffer: media.buffer, mimeType: message.metadata?.mime_type || media.mimeType, settings });
    info = { transcribed: true, language: t.language, mixed: t.mixed, confidence: t.confidence, model: t.model, duration_sec: t.durationSec };
    await query(`update messages set body = $2, metadata = metadata || $3::jsonb where id = $1`, [
      message.id, t.transcript || null, JSON.stringify({ voice: info }),
    ]);
    await logActivity({ type: 'voice_in', conversationId: conversation.id, customerId: customer.id, language: t.language, value: t.durationSec, ok: Boolean(t.transcript) });
    return { ...info, transcript: t.transcript };
  } catch (err) {
    info = { transcribed: false, error: err.message.slice(0, 300) };
    await query(`update messages set metadata = metadata || $2::jsonb where id = $1`, [message.id, JSON.stringify({ voice: info })]);
    await logger.error('voice.transcribe', err, { messageId: message.id });
    await logActivity({ type: 'voice_in', conversationId: conversation.id, customerId: customer.id, ok: false, detail: { error: err.message.slice(0, 200) } });
    return info;
  }
}

// ------------------------------------------------------------------ provider test per language
export const TEST_SAMPLES = {
  en: 'Yes, this pair is available in size 8. The price is 5500 rupees.',
  ur: 'جی بالکل، یہ جوتا سائز 8 میں دستیاب ہے۔ قیمت 5500 روپے ہے۔',
  hi: 'जी हाँ, यह जूता साइज़ 8 में उपलब्ध है। कीमत 5500 रुपये है।',
  ps: 'هو، دا بوټ په 8 نمبر کې شته. بیه یې 5500 روپۍ ده.',
  fa: 'بله، این کفش در سایز 8 موجود است. قیمت آن 5500 روپیه است.',
  // No built-in Brahui sentence: a native speaker must provide one, otherwise the test means nothing.
};

/**
 * Round trip: speak the sample with the TTS model, check the Ogg/Opus voice note decodes, transcribe it back
 * and compare with the sample. passed ≥ 80% similar, partial ≥ 50%, failed below.
 */
export async function testLanguage({ language, settings, sampleText, adminId }) {
  if (!VOICE_LANGUAGES.includes(language)) throw new HttpError(400, 'Unknown language');
  const sample = String(sampleText || TEST_SAMPLES[language] || '').trim();
  if (!sample) throw new HttpError(400, `There is no built-in ${LANGUAGES[language].name} sentence: type one written by a native speaker to test.`);
  if (sample.length > 300) throw new HttpError(400, 'Keep the test sentence under 300 characters');
  const row = { language, sample_text: sample, voice_name: voiceName(settings), stt_model: sttModel(settings) };
  let wav = null;
  let failed = [];
  try {
    const tts = await synthesize({ text: sample, settings, language });
    row.tts_model = tts.model;
    row.voice_name = tts.voice;
    failed = tts.failed;
    row.duration_sec = Math.round(tts.durationSec * 10) / 10;
    wav = tts.wav;
    const decoded = decodeOggOpus(tts.ogg, { sampleRate: 16000 });
    if (decoded.durationSec < 0.5 || pcmRms(decoded.pcm) < 30) throw new Error('The generated voice note is silent or too short');
    const stt = await transcribe({ buffer: tts.ogg, mimeType: 'audio/ogg', settings, expectLanguage: language });
    row.transcript = stt.transcript;
    row.detected_language = stt.language;
    row.similarity = Math.round(textSimilarity(sample, stt.transcript) * 100) / 100;
    row.status = row.similarity >= 0.8 ? 'passed' : row.similarity >= 0.5 ? 'partial' : 'failed';
    // Prices and sizes must come back exactly: a voice that says 5900 for 5500 is never used.
    if (!numbersHeard(sample, stt.transcript)) {
      row.status = 'failed';
      row.error = `The numbers changed: the sentence has ${numbersIn(sample).join(', ') || 'none'}, the voice note was heard as ${
        numbersIn(stt.transcript).join(', ') || 'none'}. Prices and sizes must be spoken exactly, so this language is not used for voice.`;
    }
  } catch (err) {
    // A full quota or an unreachable provider says nothing about the language: keep the earlier result.
    if (providerUnavailable(err)) throw new HttpError(503, unavailableMessage(err));
    row.status = 'failed';
    row.error = err.message.slice(0, 500);
    row.tts_model = row.tts_model || ttsModels(settings)[0];
  }
  const saved = await one(
    `insert into voice_language_tests (language, status, tts_model, stt_model, voice_name, sample_text, transcript, similarity,
                                       detected_language, duration_sec, error, tested_by, tested_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now())
     on conflict (language) do update set status = excluded.status, tts_model = excluded.tts_model, stt_model = excluded.stt_model,
       voice_name = excluded.voice_name, sample_text = excluded.sample_text, transcript = excluded.transcript,
       similarity = excluded.similarity, detected_language = excluded.detected_language, duration_sec = excluded.duration_sec,
       error = excluded.error, tested_by = excluded.tested_by, tested_at = now()
     returning *`,
    [language, row.status, row.tts_model || null, row.stt_model, row.voice_name, sample, row.transcript || null, row.similarity ?? null,
      row.detected_language || null, row.duration_sec ?? null, row.error || null, adminId || null],
  );
  return { ...saved, failed_models: failed, audio_wav_base64: wav ? wav.toString('base64') : null };
}

/** Rate limits, provider outages, timeouts and missing keys: the test could not run. */
export function providerUnavailable(err) {
  const st = Number(err?.status);
  return st === 0 || (err?.service === 'Uplift AI' && st !== 200) || st === 429 || st >= 500 || ['AbortError', 'TimeoutError'].includes(err?.name)
    || /timed? ?out|aborted|ECONN|ENOTFOUND|EAI_AGAIN|fetch failed/i.test(err?.message || '');
}

function unavailableMessage(err) {
  const msg = err?.message || '';
  if (err?.service === 'Uplift AI') return `Uplift AI could not speak (${msg.slice(0, 160)}) and no other voice was free. The language keeps its earlier result.`;
  if (Number(err?.status) === 429) {
    return /per day|daily/i.test(msg)
      ? "Gemini's daily speech limit is used up (the free tier allows about 10 voice notes a day per model). Test again tomorrow, or enable billing in Google AI Studio. The language keeps its earlier result."
      : 'Gemini is rate-limiting speech requests. Wait a minute and test again. The language keeps its earlier result.';
  }
  if (Number(err?.status) === 0 && /not configured/i.test(msg)) return 'GEMINI_API_KEY is not configured.';
  return `Gemini could not be reached (${msg.slice(0, 120)}). Test again later. The language keeps its earlier result.`;
}

export async function languageTests() {
  const rows = await many('select * from voice_language_tests');
  return Object.fromEntries(rows.map((r) => [r.language, r]));
}

/** Checked by round trips with these models; every voice note's numbers are checked again before it is sent. */
export const READY_LANGUAGES = ['ur', 'en'];

/** Other languages are spoken only after they passed the test with one of the speech models in use. */
export async function languageReady(language, settings) {
  const lang = speechLanguage(language);
  if (!lang) return false;
  if (READY_LANGUAGES.includes(lang)) return true;
  const row = await one('select status, tts_model from voice_language_tests where language = $1', [lang]);
  return Boolean(row && row.status === 'passed' && speechModels(settings).includes(row.tts_model));
}

// ------------------------------------------------------------------ voice replies
/** Will the answer to this message be spoken? A voice note is answered with a voice note, a typed message with text. */
export const answersAloud = (settings, lastInbound) => Boolean(settings.voice_enabled && settings.voice_reply_mode !== 'text' && isGeminiConfigured()
  && (settings.voice_reply_when === 'always' || lastInbound?.type === 'audio'));

/** Should this AI reply also (or only) go out as a voice note? */
export async function voiceDecision({ settings, lastInbound, replyText, customerLanguage }) {
  if (!settings.voice_enabled) return { speak: false, reason: 'voice_disabled' };
  if (settings.voice_reply_mode === 'text') return { speak: false, reason: 'text_mode' };
  if (settings.voice_reply_when === 'customer_voice' && lastInbound?.type !== 'audio') return { speak: false, reason: 'customer_typed' };
  if (!isGeminiConfigured()) return { speak: false, reason: 'gemini_not_configured' };
  let language;
  if (settings.voice_language_mode === 'fixed') language = settings.voice_preferred_language;
  else {
    const d = detectLanguage(replyText);
    language = d.language !== 'unclear' ? speechLanguage(d.language) : speechLanguage(customerLanguage) || settings.voice_preferred_language;
  }
  const speech = speechText(replyText);
  // Somebody who spoke gets a spoken answer, even when it became a little longer than planned.
  const limit = lastInbound?.type === 'audio' ? VOICE_LIMITS.answer : VOICE_LIMITS[settings.voice_response_length] || VOICE_LIMITS.short;
  if (!speech) return { speak: false, reason: 'nothing_to_say' };
  if (speech.length > limit) return { speak: false, reason: 'too_long', language };
  if (!(await languageReady(language, settings))) return { speak: false, reason: 'language_not_tested', language };
  return { speak: true, language, speech, mode: settings.voice_reply_mode };
}

/** Generate and send one voice note. Returns { ok, reason }. */
export async function sendVoiceNote({ conversation, customer, settings, speech, language, sender = 'ai' }) {
  const started = Date.now();
  try {
    // Prices, sizes and product IDs are checked by listening to the generated voice note before it is sent.
    // When a number is wrong, another voice model gets one chance.
    let tts;
    const skip = [];
    for (;;) {
      tts = await synthesize({ text: speech, settings, language, skip });
      if (!numbersIn(speech).length) break;
      const check = await transcribe({ buffer: tts.ogg, mimeType: 'audio/ogg', settings, expectLanguage: language });
      if (numbersHeard(speech, check.transcript)) break;
      await logActivity({ type: 'voice_out', conversationId: conversation.id, customerId: customer.id, language, ok: false,
        detail: { reason: 'number_check', said: numbersIn(speech), heard: numbersIn(check.transcript), model: tts.model } });
      logger.warn('Voice note not sent: the numbers in the generated speech did not match', { conversationId: conversation.id, language, model: tts.model });
      skip.push(tts.model);
      if (skip.length > 1 || !speechModels(settings, { language, text: speech }).some((m) => !skip.includes(m))) return { ok: false, reason: 'number_check_failed' };
    }
    const mediaId = await (await whatsappFor(customer.account_id)).uploadMedia(tts.ogg, 'audio/ogg', 'reply.ogg');
    const r = await sendToCustomer({
      conversation, customer, sender, kind: 'audio', text: speech, retries: 1,
      audio: { mediaId, voice: true, meta: { tts_model: tts.model, voice_name: tts.voice, language, duration_sec: Math.round(tts.durationSec * 10) / 10 } },
    });
    await logActivity({ type: 'voice_out', conversationId: conversation.id, customerId: customer.id, language, ok: r.ok, value: tts.durationSec, detail: { ms: Date.now() - started, model: tts.model, error: r.error || null } });
    return { ok: r.ok, reason: r.error };
  } catch (err) {
    await logger.error('voice.reply', err, { conversationId: conversation.id, language });
    await logActivity({ type: 'voice_out', conversationId: conversation.id, customerId: customer.id, language, ok: false, detail: { error: err.message.slice(0, 200) } });
    return { ok: false, reason: err.message };
  }
}
