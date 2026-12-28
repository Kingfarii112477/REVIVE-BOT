/**
 * Uplift AI (Orator): Pakistani Urdu text-to-speech for the voice notes. https://docs.upliftai.org/orator
 * All its voices speak Urdu and read English words inside it; text must be in Urdu letters. Other languages stay with Gemini.
 */
import { config } from '../config.js';
import { ExternalApiError } from '../lib/errors.js';
import { parseWav, toMono } from '../lib/audio.js';

/** Name of this provider wherever the speech models are listed. */
export const UPLIFT_MODEL = 'uplift-orator';

/** Voices that suit a shop, from the provider's catalog of 82 (stories, children and villains left out). */
export const UPLIFT_VOICES = {
  female: [
    { id: 'helpdesk-agent', name: 'Helpdesk Agent', about: 'warm customer service' },
    { id: 'female-narrator', name: 'Female Narrator', about: 'clean and balanced' },
    { id: 'news-reader', name: 'News Reader', about: 'soft, slightly fast' },
    { id: 'paediatrician', name: 'Paediatrician', about: 'warm and calm' },
    { id: 'college-girl', name: 'College Girl', about: 'young, conversational' },
    { id: 'punjabi-masi', name: 'Punjabi Masi', about: 'warm, Punjabi accent' },
  ],
  male: [
    { id: 'broadband-support', name: 'Broadband Support', about: 'polished customer support' },
    { id: 'wholesale-trader', name: 'Wholesale Trader', about: 'steady Karachi trader' },
    { id: 'shopkeeper', name: 'Shopkeeper', about: 'friendly kiryana shopkeeper' },
    { id: 'male-narrator', name: 'Male Narrator', about: 'authoritative' },
    { id: 'podcast-host', name: 'Podcast Host', about: 'measured pace' },
    { id: 'punjabi-manager', name: 'Punjabi Manager', about: 'professional, Punjabi accent' },
  ],
};
export const UPLIFT_VOICE_IDS = Object.values(UPLIFT_VOICES).flat().map((v) => v.id);

export const isUpliftConfigured = () => Boolean(config.voice.uplift.apiKey);
/** voice_uplift_voice: '' = default voice of the chosen gender, 'off' = Urdu is spoken by Gemini. */
export const upliftOn = (settings) => isUpliftConfigured() && settings.voice_uplift_voice !== 'off';
export const upliftVoice = (settings) => settings.voice_uplift_voice || (UPLIFT_VOICES[settings.voice_gender] || UPLIFT_VOICES.female)[0].id;

/** Urdu text → { pcm, rate } (16-bit mono). */
export async function upliftSpeak({ text, voice }) {
  const res = await fetch(`${config.voice.uplift.apiBase}/synthesis/text-to-speech`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.voice.uplift.apiKey}` },
    body: JSON.stringify({ voiceId: voice, text, outputFormat: 'WAV_22050_16' }),
    signal: AbortSignal.timeout(config.voice.uplift.timeoutMs),
  });
  const body = Buffer.from(await res.arrayBuffer());
  if (!res.ok) {
    let message;
    try { message = JSON.parse(body.toString('utf8')).message; } catch { /* not JSON */ }
    throw new ExternalApiError('Uplift AI', res.status, message || res.statusText, { voice });
  }
  try {
    const wav = parseWav(body);
    return { pcm: toMono(wav.pcm, wav.channels), rate: wav.sampleRate };
  } catch (err) {
    throw new ExternalApiError('Uplift AI', 200, err.message, { voice });
  }
}
