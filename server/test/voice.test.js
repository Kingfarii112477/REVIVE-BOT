// Voice agent: incoming voice notes (download → transcription → language → AI) and outgoing voice notes
// (AI text → speech → Ogg/Opus → WhatsApp upload → voice message), with the per-language provider test.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { call, say, setupApp, toneWav } from './helpers.js';
import { decodeOggOpus, encodeOggOpus, oggOpusDuration, opusInfo, parseWav } from '../src/lib/audio.js';

let t;
let api;
before(async () => { t = await setupApp(); });
after(async () => { await t.close(); });

const C = '923001234567';
const URDU_ASK = 'مجھے Nike کا سائز 42 والا جوتا چاہیے';
const URDU_REPLY = 'جی بالکل، یہ جوتا سائز 42 میں دستیاب ہے۔ قیمت 5500 روپے ہے۔';

function voiceNote(id = 'voice-1', seconds = 1) {
  const w = parseWav(toneWav(seconds, 16000));
  t.mocks.graph.media[id] = { mimeType: 'audio/ogg; codecs=opus', buffer: encodeOggOpus(w.pcm, w.sampleRate).ogg };
  return t.inbound(C, { type: 'audio', audio: { id, mime_type: 'audio/ogg; codecs=opus', voice: true } });
}
const stt = (transcript, language = 'ur', extra = {}) => say(JSON.stringify({ transcript, language, mixed_with_english: false, confidence: 'high', ...extra }));
const markTested = (language, status = 'passed', model = 'gemini-3.8-flash-tts') => t.pool.query(
  `insert into voice_language_tests (language, status, tts_model, stt_model, voice_name, sample_text, similarity)
   values ($1, $2, $3, 'gemini-test', 'Kore', 'x', 1)`, [language, status, model]);

beforeEach(async () => {
  await t.reset();
  await t.pool.query(`insert into products (sku, name, brand, sizes, price, quantity) values ('RV-1', 'Nike Air Force 1', 'Nike', '{42}', 5500, 2)`);
  await t.sendWebhook(t.text(C, 'hi'));
  t.mocks.graph.sent.length = 0;
  api = await t.login();
});

describe('incoming voice notes', () => {
  // Listening and answering in text; the spoken answers have their own tests below.
  beforeEach(async () => { await api('PATCH', '/api/settings', { voice_enabled: false }); });

  test('a voice note is downloaded, transcribed with its language, stored, and answered like a typed message', async () => {
    t.mocks.gemini.script.push(
      stt(URDU_ASK, 'ur', { mixed_with_english: true }),
      (body) => {
        assert.equal(body.contents.at(-1).parts.at(-1).text, URDU_ASK, 'the customer\'s words arrive without any label');
        assert.match(body.contents.at(-1).parts.at(-2).text, /^<context>The customer SAID this aloud, in Urdu\./);
        return call('search_products', { brand: 'nike', size: '42' });
      },
      say('جی، Nike سائز 42 میں دستیاب ہے۔'),
    );
    await t.sendWebhook(voiceNote());
    const sttReq = t.mocks.gemini.requests[0].body;
    assert.equal(sttReq.contents[0].parts[0].inlineData.mimeType, 'audio/ogg');
    assert.ok(Buffer.from(sttReq.contents[0].parts[0].inlineData.data, 'base64').subarray(0, 4).equals(Buffer.from('OggS')));
    assert.match(sttReq.systemInstruction.parts[0].text, /Never answer, translate/);
    assert.equal(sttReq.generationConfig.responseMimeType, 'application/json');
    assert.equal(sttReq.generationConfig.temperature, 0);

    const { rows: [m] } = await t.pool.query(`select body, metadata from messages where type = 'audio'`);
    assert.equal(m.body, URDU_ASK);
    assert.deepEqual([m.metadata.voice.transcribed, m.metadata.voice.language, m.metadata.voice.mixed], [true, 'ur', true]);
    assert.ok(Math.abs(m.metadata.voice.duration_sec - 1) < 0.05);
    assert.equal(lastSent().text.body, 'جی، Nike سائز 42 میں دستیاب ہے۔', 'voice replies are off by default: text answer');
    const { rows: [a] } = await t.pool.query(`select ok, language from activity_events where type = 'voice_in'`);
    assert.deepEqual([a.ok, a.language], [true, 'ur']);
  });

  test("a brand-new customer's first voice note gets the welcome and an answer to what they said", async () => {
    const w = parseWav(toneWav(2, 16000));
    t.mocks.graph.media['voice-new'] = { mimeType: 'audio/ogg; codecs=opus', buffer: encodeOggOpus(w.pcm, w.sampleRate).ogg };
    t.mocks.gemini.script.push(stt(URDU_ASK), (body) => {
      assert.equal(body.contents.at(-1).parts.at(-1).text, URDU_ASK);
      assert.match(body.contents.at(-1).parts.at(-2).text, /SAID this aloud, in Urdu/);
      return say('جی، Nike سائز 42 میں دستیاب ہے۔');
    });
    await t.sendWebhook(t.inbound('923339990000', { type: 'audio', audio: { id: 'voice-new', mime_type: 'audio/ogg; codecs=opus', voice: true } }));
    const toNew = t.mocks.graph.sent.filter((m) => m.to === '923339990000');
    assert.equal(toNew.length, 2);
    assert.match(toNew[0].text.body, /REVIVE PK\* mein khush aamdeed/);
    assert.equal(toNew[1].text.body, 'جی، Nike سائز 42 میں دستیاب ہے۔');
  });

  test('a transcript in English letters counts as Roman Urdu; unclear speech makes the AI ask again', async () => {
    t.mocks.gemini.script.push(stt('mujhe nike ka 42 size chahiye', 'ur'), say('Ji bilkul!'));
    await t.sendWebhook(voiceNote('voice-r'));
    let { rows: [m] } = await t.pool.query(`select metadata from messages where type = 'audio' order by id desc limit 1`);
    assert.equal(m.metadata.voice.language, 'roman_urdu');

    t.mocks.gemini.script.push(stt('', 'unclear', { confidence: 'low' }), (body) => {
      assert.match(body.contents.at(-1).parts.at(-1).text, /no clear speech\. Politely ask them to repeat it or type/);
      return say('Maazrat, awaz saaf nahi aayi. Dobara bhej dein ya likh dein?');
    });
    await t.sendWebhook(voiceNote('voice-u'));
    ({ rows: [m] } = await t.pool.query(`select body, metadata from messages where type = 'audio' order by id desc limit 1`));
    assert.equal(m.body, null);
    assert.equal(m.metadata.voice.language, 'unclear');
  });

  test('transcription can be switched off, and download failures are logged and handled', async () => {
    t.mocks.gemini.script.push(say('Voice note sun nahi saka, meherbani karke likh dein.'));
    await t.sendWebhook(t.inbound(C, { type: 'audio', audio: { id: 'voice-404', mime_type: 'audio/ogg; codecs=opus', voice: true } }));
    assert.match(t.mocks.gemini.requests[0].body.contents.at(-1).parts.at(-1).text, /could not be transcribed/);
    const { rows: [m] } = await t.pool.query(`select metadata from messages where type = 'audio'`);
    assert.equal(m.metadata.voice.transcribed, false);
    const { rows: errs } = await t.pool.query(`select source from error_logs where source = 'voice.transcribe'`);
    assert.equal(errs.length, 1);

    assert.equal((await api('PATCH', '/api/settings', { voice_transcribe_incoming: false })).status, 200);
    t.mocks.gemini.script.push(say('Likh kar bata dein?'));
    await t.sendWebhook(voiceNote('voice-2'));
    assert.equal(t.mocks.gemini.requests.length, 2, 'no transcription request');
  });
});

function lastSent() {
  return t.mocks.graph.sent.at(-1);
}

describe('voice replies', () => {
  test('Text + Voice: the AI reply is also sent as a WhatsApp voice note (Ogg/Opus) in the tested language', async () => {
    await api('PATCH', '/api/settings', { voice_enabled: true, voice_reply_mode: 'text_voice', voice_gender: 'male', voice_style: 'conversational' });
    await markTested('ur');
    // Third Gemini call: the generated voice note is transcribed to check the price and size before sending.
    t.mocks.gemini.script.push(stt(URDU_ASK), say(URDU_REPLY), stt(URDU_REPLY.replace('5500', '۵۵۰۰')));
    await t.sendWebhook(voiceNote());

    assert.equal(t.mocks.gemini.tts.length, 1);
    const check = t.mocks.gemini.requests.at(-1).body;
    assert.match(check.systemInstruction.parts[0].text, /The speaker uses Urdu/);
    assert.equal(check.contents[0].parts[0].inlineData.mimeType, 'audio/ogg');
    const tts = t.mocks.gemini.tts[0].body;
    assert.equal(tts.model, 'gemini-3.8-flash-tts');
    assert.equal(tts.store, false);
    assert.equal(tts.input[0].text, URDU_REPLY);
    assert.match(tts.input[0].annotations[0].style, /Pakistani Urdu pronunciation/);
    assert.deepEqual(tts.generation_config.speech_config, [{ voice: 'Charon', language: 'ur' }]);
    assert.deepEqual(tts.response_format, { type: 'audio' });

    assert.equal(t.mocks.graph.uploads.length, 1);
    const up = t.mocks.graph.uploads[0];
    assert.equal(up.type, 'audio/ogg');
    const info = opusInfo(up.file);
    assert.equal(info.channels, 1);
    assert.ok(Math.abs(oggOpusDuration(up.file) - 1.2) < 0.03, 'duration of the generated speech');
    const decoded = decodeOggOpus(up.file, { sampleRate: 16000 });
    assert.ok(decoded.durationSec > 1.1);

    const [txt, audio] = t.mocks.graph.sent.slice(-2);
    assert.equal(txt.text.body, URDU_REPLY);
    assert.deepEqual(audio.audio, { id: 'upmedia-1', voice: true });
    assert.equal(audio.type, 'audio');
    const { rows: [m] } = await t.pool.query(`select type, media_id, body, metadata from messages where direction = 'outbound' and type = 'audio'`);
    assert.equal(m.media_id, 'upmedia-1');
    assert.equal(m.body, URDU_REPLY);
    assert.equal(m.metadata.voice_name, 'Charon');
    const { rows: [a] } = await t.pool.query(`select ok, language from activity_events where type = 'voice_out'`);
    assert.deepEqual([a.ok, a.language], [true, 'ur']);
  });

  test('by default a voice note is answered with a voice note only, and a typed message with text only', async () => {
    t.mocks.gemini.script.push(stt(URDU_ASK), (body) => {
      const prompt = body.systemInstruction.parts[0].text;
      assert.match(prompt, /sent as a VOICE NOTE only/);
      assert.match(prompt, /Write it in URDU SCRIPT/);
      return say(`[Voice note, auto-transcribed (Urdu)]: "${URDU_REPLY}"`); // a copied label must be neither spoken nor shown
    }, stt(URDU_REPLY));
    await t.sendWebhook(voiceNote());
    assert.deepEqual(t.mocks.graph.sent.map((m) => m.type), ['audio'], 'one voice note, no text copy');
    assert.equal(t.mocks.gemini.tts[0].body.input[0].text, URDU_REPLY);

    t.mocks.gemini.script.push((body) => {
      assert.doesNotMatch(body.systemInstruction.parts[0].text, /VOICE NOTE only/);
      return say('Ji, 5,500 rupees.');
    });
    await t.sendWebhook(t.text(C, 'price kitni hai bhai'));
    assert.deepEqual(t.mocks.graph.sent.map((m) => m.type), ['audio', 'text']);

    // A longer spoken answer stays a voice note, and so does the question to repeat something unclear.
    const long = `جی، ${'یہ جوتا بہت اچھی حالت میں ہے اور آرام دہ بھی ہے۔ '.repeat(12)}`.trim();
    assert.ok(long.length > 500);
    t.mocks.gemini.script.push(stt('اس کے بارے میں بتائیں'), say(long), stt('', 'unclear', { confidence: 'low' }), say('معذرت، دوبارہ بتا دیں؟'));
    await t.sendWebhook(voiceNote('voice-5'));
    await t.sendWebhook(voiceNote('voice-6'));
    assert.deepEqual(t.mocks.graph.sent.map((m) => m.type), ['audio', 'text', 'audio', 'audio']);
  });

  test('photos asked for by voice: the photos arrive, then the spoken answer', async () => {
    await t.pool.query(`insert into product_images (product_id, url) values (1, 'https://img.example/rv1.jpg')`);
    t.mocks.gemini.script.push(stt('تصویر دکھائیں'), call('send_product_photos', { product_ids: ['RV-1'] }), say('یہ رہی تصویر۔ پسند آئی؟'));
    await t.sendWebhook(voiceNote());
    assert.deepEqual(t.mocks.graph.sent.map((m) => m.type), ['image', 'audio']);
  });

  test('live voice models speak first; a full quota moves on to the next model and is not asked again at once', async () => {
    const { config } = await import('../src/config.js');
    config.voice.liveModels = ['live-a', 'live-b'];
    try {
      const g = t.mocks.gemini;
      const ask = async (id) => {
        g.script.push(stt(URDU_ASK), say(URDU_REPLY), stt(URDU_REPLY));
        await t.sendWebhook(voiceNote(id));
        assert.equal(lastSent().type, 'audio');
      };
      g.liveScript.push('quota');
      await ask('l1');
      assert.deepEqual(g.live.map((x) => x.model), ['live-a', 'live-b']);
      assert.equal(g.live[1].text, URDU_REPLY);
      assert.equal(g.live[1].setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Kore');
      assert.match(g.live[1].setup.systemInstruction.parts[0].text, /word for word[\s\S]*Pakistani Urdu/);
      assert.equal(g.live[1].closed, true);
      assert.ok(Math.abs(oggOpusDuration(t.mocks.graph.uploads[0].file) - 1.2) < 0.05);
      await ask('l2');
      assert.deepEqual(g.live.map((x) => x.model), ['live-a', 'live-b', 'live-b'], 'live-a rests');
      g.liveScript.push({ stopAfter: 2 }); // breaks off in the middle: never send half an answer
      await ask('l3');
      assert.equal(g.tts.length, 1);
    } finally {
      config.voice.liveModels = [];
    }
  });

  test('when the chat model is rate-limited the second model answers, with a signature placeholder', async () => {
    const { config } = await import('../src/config.js');
    const { generateContent } = await import('../src/services/gemini.js');
    config.gemini.fallbackModel = 'gemini-spare';
    try {
      const g = t.mocks.gemini;
      const from = g.requests.length;
      let n = 0;
      g.beforeRespond = () => { n++; g.failWith = n === 1 ? 429 : null; };
      g.script.push([{ functionCall: { name: 'x', args: {} }, thoughtSignature: 'spare-sig' }], say('ok'));
      const user = { role: 'user', parts: [{ text: 'a' }] };
      const { content } = await generateContent({ contents: [user] });
      await generateContent({ contents: [user, content] });
      const reqs = g.requests.slice(from);
      assert.deepEqual(reqs.map((r) => /models\/([^:]+)/.exec(r.url)[1]), ['gemini-test', 'gemini-spare', 'gemini-test']);
      assert.equal(reqs[2].body.contents[1].parts[0].thoughtSignature, 'skip_thought_signature_validator');
    } finally {
      config.gemini.fallbackModel = '';
    }
  });

  test('when Gemini hangs, the second model answers: no customer is left waiting or handed to the team', async () => {
    const { config } = await import('../src/config.js');
    const { generateContent } = await import('../src/services/gemini.js');
    const g = t.mocks.gemini;
    const model = (r) => /models\/([^:]+)/.exec(r.url)[1];
    const old = config.gemini.timeoutMs;
    config.gemini.timeoutMs = 400;
    config.gemini.fallbackModel = 'gemini-spare';
    try {
      let from = g.requests.length;
      g.hang = 1;
      g.script.push(say('Ji, size 42 hai.'));
      await t.sendWebhook(t.text(C, 'size 42 hai?'));
      assert.equal(lastSent().text.body, 'Ji, size 42 hai.');
      assert.deepEqual(g.requests.slice(from).map(model), ['gemini-test', 'gemini-spare']);

      // The same while a voice note is being written down.
      g.hang = 1;
      g.script.push(stt(URDU_ASK), say(URDU_REPLY), stt(URDU_REPLY));
      await t.sendWebhook(voiceNote('hang-voice'));
      const { rows: [m] } = await t.pool.query(`select body from messages where direction = 'inbound' and type = 'audio'`);
      assert.equal(m.body, URDU_ASK);
      const { rows: [c] } = await t.pool.query('select mode from conversations');
      assert.equal(c.mode, 'ai');

      // Both hang: it ends after two tries, with the real reason.
      from = g.requests.length;
      g.hang = 9;
      await assert.rejects(generateContent({ contents: [{ role: 'user', parts: [{ text: 'a' }] }] }), { name: 'TimeoutError' });
      assert.equal(g.requests.length - from, 2);

      // No second model: the same one is asked once more.
      config.gemini.fallbackModel = '';
      g.hang = 1;
      g.script.push(say('ok'));
      await generateContent({ contents: [{ role: 'user', parts: [{ text: 'a' }] }] });
      assert.deepEqual(g.requests.slice(-2).map(model), ['gemini-test', 'gemini-test']);
    } finally {
      config.gemini.timeoutMs = old;
      config.gemini.fallbackModel = '';
    }
  });

  test('the language of a reply is decided in code: spoken Urdu in Urdu letters, typed text the way it was typed', async () => {
    const { replyLanguage } = await import('../src/agent/agent.js');
    const typed = (body) => ({ direction: 'inbound', type: 'text', body });
    const spoken = (language) => ({ direction: 'inbound', type: 'audio', body: 'x', metadata: { voice: { transcribed: true, language } } });
    const cases = [[[spoken('ur')], 'ur'], [[spoken('ps')], 'ur'], [[spoken('en')], 'en'], [[typed('سلام، زه د Nike بوټ غواړم')], 'ur'], [[typed('price kitni hai bhai')], 'roman_urdu'],
      [[spoken('ur'), typed('tasveer dikhao')], 'roman_urdu'], [[typed('Do you have size 42?')], 'en'], [[typed('kya size 42 hai'), typed('42')], 'roman_urdu'], [[typed('42')], null]];
    for (const [history, want] of cases) assert.equal(replyLanguage(history), want, JSON.stringify(history));
  });

  test('Voice only: a rate-limited model falls back to the second model; if speech fails, the text is sent', async () => {
    await api('PATCH', '/api/settings', { voice_enabled: true, voice_reply_mode: 'voice' });
    await markTested('ur');
    t.mocks.gemini.ttsFail.push(429);
    t.mocks.gemini.script.push(stt(URDU_ASK), say(URDU_REPLY), stt(URDU_REPLY));
    await t.sendWebhook(voiceNote());
    assert.deepEqual(t.mocks.gemini.tts.map((x) => x.body.model), ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']);
    assert.equal(lastSent().type, 'audio');
    assert.equal(t.mocks.graph.sent.filter((m) => m.type === 'text').length, 0, 'voice only: no text copy');

    t.mocks.gemini.ttsFail.push(429, 429);
    t.mocks.gemini.script.push(stt(URDU_ASK), say(URDU_REPLY));
    await t.sendWebhook(voiceNote('voice-3'));
    assert.equal(lastSent().text.body, URDU_REPLY, 'never leaves the customer without an answer');
    const { rows } = await t.pool.query(`select ok from activity_events where type = 'voice_out' order by id`);
    assert.deepEqual(rows.map((r) => r.ok), [true, false]);
    const { rows: errs } = await t.pool.query(`select message from error_logs where source = 'voice.reply'`);
    assert.match(errs[0].message, /Resource exhausted/);
  });

  test('a voice note whose price or size does not come back exactly is never sent; the customer gets the text', async () => {
    await api('PATCH', '/api/settings', { voice_enabled: true, voice_reply_mode: 'voice' });
    const wrong = () => stt(URDU_REPLY.replace('5500', '5900'));
    t.mocks.gemini.script.push(stt(URDU_ASK), say(URDU_REPLY), wrong(), stt(URDU_REPLY));
    await t.sendWebhook(voiceNote());
    assert.equal(lastSent().type, 'audio', 'another voice said it correctly');
    assert.deepEqual(t.mocks.gemini.tts.map((x) => x.body.model), ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']);
    t.mocks.graph.uploads.length = 0;
    await t.pool.query('delete from activity_events');

    t.mocks.gemini.script.push(stt(URDU_ASK), say(URDU_REPLY), wrong(), wrong());
    await t.sendWebhook(voiceNote('voice-8'));
    assert.equal(t.mocks.gemini.tts.length, 4);
    assert.equal(t.mocks.graph.uploads.length, 0, 'the wrong voice note is not even uploaded');
    assert.equal(lastSent().type, 'text');
    assert.equal(lastSent().text.body, URDU_REPLY);
    const { rows: [a] } = await t.pool.query(`select ok, detail from activity_events where type = 'voice_out' order by id`);
    assert.equal(a.ok, false);
    assert.deepEqual([a.detail.reason, a.detail.said, a.detail.heard], ['number_check', ['42', '5500'], ['42', '5900']]);

    // If the check itself cannot run (quota, outage), the voice note is not sent either.
    t.mocks.gemini.script.push(stt(URDU_ASK), say(URDU_REPLY));
    await t.sendWebhook(voiceNote('voice-9'));
    assert.equal(t.mocks.graph.uploads.length, 0);
    assert.equal(lastSent().text.body, URDU_REPLY);
  });

  test('voice goes out only in languages that passed the provider test; typed messages get text', async () => {
    await api('PATCH', '/api/settings', { voice_enabled: true, voice_reply_mode: 'text_voice' });
    await markTested('ps', 'partial');
    t.mocks.gemini.script.push(stt('زه د 42 نمبر بوټ غواړم', 'ps'), say('هو، دا بوټ په 42 نمبر کې شته.'));
    await t.sendWebhook(voiceNote());
    assert.equal(t.mocks.gemini.tts.length, 0);
    assert.equal(lastSent().text.body, 'هو، دا بوټ په 42 نمبر کې شته.');
    const { rows: [skip] } = await t.pool.query(`select language, detail from activity_events where type = 'voice_skipped'`);
    assert.deepEqual([skip.language, skip.detail.reason], ['ps', 'language_not_tested']);

    await markTested('en');
    t.mocks.gemini.script.push(say('Yes, size 42 is available.'));
    await t.sendWebhook(t.text(C, 'is size 42 available?'));
    assert.equal(t.mocks.gemini.tts.length, 0, 'answers to typed messages stay text ("when the customer sends a voice note")');

    await api('PATCH', '/api/settings', { voice_reply_when: 'always' });
    t.mocks.gemini.script.push(say('Yes, size 42 is available.'), stt('Yes, size 42 is available.', 'en'));
    await t.sendWebhook(t.text(C, 'and the price?'));
    assert.equal(t.mocks.gemini.tts.length, 1);
    assert.deepEqual(t.mocks.gemini.tts[0].body.generation_config.speech_config, [{ voice: 'Kore', language: 'en' }]);
    assert.equal(lastSent().type, 'audio');

    // Long replies (lists, summaries) stay text.
    t.mocks.gemini.script.push(say(`Yes. ${'This pair is in great condition and ready to ship. '.repeat(10)}`));
    await t.sendWebhook(t.text(C, 'tell me everything'));
    assert.equal(t.mocks.gemini.tts.length, 1);
  });
});

describe('voice settings and language tests', () => {
  test('Test Voice runs a real round trip per language and stores the result', async () => {
    const { TEST_SAMPLES } = await import('../src/services/voice.js');
    t.mocks.gemini.script.push(stt(TEST_SAMPLES.ur));
    const ur = await api('POST', '/api/voice/test', { language: 'ur' });
    assert.equal(ur.status, 200);
    assert.equal(ur.data.status, 'passed');
    assert.equal(Number(ur.data.similarity), 1);
    assert.equal(ur.data.tts_model, 'gemini-3.8-flash-tts');
    assert.ok(Math.abs(Number(ur.data.duration_sec) - 1.2) < 0.11);
    assert.ok(Buffer.from(ur.data.audio_wav_base64, 'base64').subarray(0, 4).equals(Buffer.from('RIFF')), 'playable preview');
    const sttReq = t.mocks.gemini.requests.at(-1).body;
    assert.match(sttReq.systemInstruction.parts[0].text, /The speaker uses Urdu/);
    assert.equal(sttReq.contents[0].parts[0].inlineData.mimeType, 'audio/ogg', 'the generated voice note itself is transcribed');

    t.mocks.gemini.script.push(stt('something completely different', 'en'));
    const ps = await api('POST', '/api/voice/test', { language: 'ps' });
    assert.equal(ps.data.status, 'failed');

    const brh = await api('POST', '/api/voice/test', { language: 'brh' });
    assert.equal(brh.status, 400, 'no built-in Brahui sentence: a native speaker must write one');
    t.mocks.gemini.ttsFail.push(400);
    const brh2 = await api('POST', '/api/voice/test', { language: 'brh', text: 'Brahui test sentence from a native speaker' });
    assert.equal(brh2.data.status, 'failed', 'the provider refused the language');
    assert.match(brh2.data.error, /mock tts failure/);

    // A full quota or an outage says nothing about the language: 503, and no result is stored.
    t.mocks.gemini.ttsFail.push(429, 429);
    const quota = await api('POST', '/api/voice/test', { language: 'en' });
    assert.equal(quota.status, 503);
    assert.match(quota.data.error, /rate-limiting|limit/);
    t.mocks.gemini.ttsFail.push(503, 503);
    assert.equal((await api('POST', '/api/voice/test', { language: 'en' })).status, 503);

    // Persian came back 98% the same in a real test, but 5500 was heard as 5900: that is a failure.
    t.mocks.gemini.script.push(stt(TEST_SAMPLES.fa.replace('5500', '۵۹۰۰').replace('8', '۸'), 'fa'));
    const fa = await api('POST', '/api/voice/test', { language: 'fa' });
    assert.ok(Number(fa.data.similarity) >= 0.9);
    assert.equal(fa.data.status, 'failed');
    assert.match(fa.data.error, /numbers changed.*5500.*5900/i);

    const v = await api('GET', '/api/voice');
    assert.deepEqual(Object.keys(v.data.tests).sort(), ['brh', 'fa', 'ps', 'ur'], 'no English row from the failed attempts');
    assert.equal(v.data.tests.ur.status, 'passed');
    assert.deepEqual(v.data.languages.map((l) => l.code), ['en', 'ur', 'hi', 'ps', 'fa', 'brh']);
    assert.ok(v.data.voices.female.includes('Kore') && v.data.voices.male.includes('Charon'));
    assert.deepEqual(v.data.tts_models, ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']);

    // Urdu and English are always ready; for other languages a passed test only counts for the model it was run with.
    await markTested('hi');
    await api('PATCH', '/api/settings', { voice_tts_model: 'gemini-2.5-flash-preview-tts' });
    const { languageReady } = await import('../src/services/voice.js');
    const { getSettings } = await import('../src/services/settings.js');
    assert.equal(await languageReady('hi', await getSettings({ fresh: true })), false, 'Hindi was tested with another model: test again');
    assert.equal(await languageReady('ur', await getSettings()), true);
    await api('PATCH', '/api/settings', { voice_tts_model: '' });
    assert.equal(await languageReady('ur', await getSettings({ fresh: true })), true);
  });

  test('voice settings are validated and saved', async () => {
    const bad = await api('PATCH', '/api/settings', { voice_speed: 'turbo', voice_name: 'Morgan Freeman' });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /voice_speed/);
    assert.match(bad.data.error, /voice_name/);
    const ok = await api('PATCH', '/api/settings', {
      voice_enabled: true, voice_reply_mode: 'voice', voice_gender: 'female', voice_name: 'Aoede', voice_language_mode: 'fixed',
      voice_preferred_language: 'en', voice_accent: 'pakistani', voice_speed: 'slow', voice_pitch: 'low', voice_response_length: 'medium',
    });
    assert.equal(ok.status, 200);
    const s = (await api('GET', '/api/settings')).data.settings;
    assert.deepEqual([s.voice_enabled, s.voice_reply_mode, s.voice_name, s.voice_speed], [true, 'voice', 'Aoede', 'slow']);
    const { speakingStyle } = await import('../src/services/voice.js');
    assert.match(speakingStyle(s, 'en'), /Pakistani accent[\s\S]*Speak slowly[\s\S]*lower, deeper pitch/);
  });
});

describe('Uplift AI speaks Urdu, Gemini is the backup', () => {
  let config;
  before(async () => { ({ config } = await import('../src/config.js')); config.voice.uplift.apiKey = 'sk_api_test'; });
  after(() => { config.voice.uplift.apiKey = ''; });
  const answer = async (id, reply = URDU_REPLY, heard = [reply]) => {
    t.mocks.gemini.script.push(stt(URDU_ASK), say(reply), ...heard.map((h) => stt(h)));
    await t.sendWebhook(voiceNote(id));
  };

  test('an Urdu voice note is spoken by Uplift and sent as a real WhatsApp voice note after the number check', async () => {
    await answer('up-1');
    const [r] = t.mocks.uplift.requests;
    assert.equal(r.url, '/v1/synthesis/text-to-speech');
    assert.equal(r.auth, 'Bearer sk_api_test');
    assert.deepEqual(r.body, { voiceId: 'helpdesk-agent', text: URDU_REPLY, outputFormat: 'WAV_22050_16' });
    assert.equal(t.mocks.gemini.tts.length, 0);
    const up = t.mocks.graph.uploads[0];
    assert.equal(up.type, 'audio/ogg');
    assert.equal(opusInfo(up.file).channels, 1);
    assert.ok(Math.abs(oggOpusDuration(up.file) - 1.1) < 0.03, '22.05 kHz speech keeps its length');
    assert.equal(lastSent().audio.voice, true);
    const { rows: [m] } = await t.pool.query(`select metadata from messages where direction = 'outbound' and type = 'audio'`);
    assert.deepEqual([m.metadata.tts_model, m.metadata.voice_name], ['uplift-orator', 'helpdesk-agent']);
  });

  test('used-up credit, a wrong key, an outage or silence: Gemini speaks, and the owner can see why', async () => {
    t.mocks.uplift.fail.push(402);
    await answer('up-2');
    assert.equal(lastSent().type, 'audio');
    assert.equal(t.mocks.gemini.tts[0].body.generation_config.speech_config[0].voice, 'Kore', 'a Gemini voice, not the Uplift one');
    const { rows: [e] } = await t.pool.query(`select message from error_logs where source = 'voice.uplift'`);
    assert.match(e.message, /Uplift AI API error \(402\)/);
    await answer('up-3');
    assert.equal(t.mocks.uplift.requests.length, 1, 'not asked again while the credit is used up');

    const { forgetResting } = await import('../src/services/voice.js');
    for (const [i, prepare] of [() => t.mocks.uplift.fail.push(401), () => t.mocks.uplift.fail.push(500), () => { t.mocks.uplift.audio = Buffer.from('no audio'); },
      () => { t.mocks.uplift.audio = Buffer.concat([toneWav(1).subarray(0, 44), Buffer.alloc(48000)]); }].entries()) {
      forgetResting();
      t.mocks.gemini.tts.length = 0;
      prepare();
      await answer(`up-x${i}`);
      assert.equal(lastSent().type, 'audio');
      assert.equal(t.mocks.gemini.tts.length, 1, `case ${i}`);
    }
  });

  test('a wrong price from Uplift is never sent: Gemini says it again', async () => {
    await answer('up-4', URDU_REPLY, [URDU_REPLY.replace('5500', '5900'), URDU_REPLY]);
    assert.equal(t.mocks.uplift.requests.length, 1);
    assert.equal(t.mocks.gemini.tts.length, 1);
    assert.equal(t.mocks.graph.uploads.length, 1);
    assert.equal(lastSent().type, 'audio');
  });

  test('English and Roman Urdu text stay with Gemini; the voice can be chosen or switched off', async () => {
    const { speechModels } = await import('../src/services/voice.js');
    const { DEFAULT_SETTINGS: d } = await import('../src/services/settings.js');
    const first = (s, o) => speechModels({ ...d, ...s }, o)[0];
    assert.equal(first({}, { language: 'ur', text: URDU_REPLY }), 'uplift-orator');
    assert.equal(first({ voice_tts_model: 'gemini-x' }, { language: 'ur', text: URDU_REPLY }), 'uplift-orator');
    assert.notEqual(first({}, { language: 'ur', text: 'Ji bilkul, size 42 hai' }), 'uplift-orator');
    assert.notEqual(first({}, { language: 'en', text: 'Yes' }), 'uplift-orator');
    assert.notEqual(first({ voice_uplift_voice: 'off' }, { language: 'ur', text: URDU_REPLY }), 'uplift-orator');

    assert.equal((await api('PATCH', '/api/settings', { voice_uplift_voice: 'churail' })).status, 400);
    assert.equal((await api('PATCH', '/api/settings', { voice_gender: 'male' })).status, 200);
    await answer('up-5');
    assert.equal(t.mocks.uplift.requests.at(-1).body.voiceId, 'broadband-support');
    await api('PATCH', '/api/settings', { voice_uplift_voice: 'shopkeeper' });
    await answer('up-6');
    assert.equal(t.mocks.uplift.requests.at(-1).body.voiceId, 'shopkeeper');
    await api('PATCH', '/api/settings', { voice_uplift_voice: 'off' });
    await answer('up-7');
    assert.equal(t.mocks.uplift.requests.length, 2);
  });

  test('Test voice shows which voice spoke and why Uplift did not; the key never leaves the server', async () => {
    const { TEST_SAMPLES } = await import('../src/services/voice.js');
    t.mocks.gemini.script.push(stt(TEST_SAMPLES.ur));
    let r = await api('POST', '/api/voice/test', { language: 'ur' });
    assert.deepEqual([r.data.status, r.data.tts_model, r.data.voice_name, r.data.failed_models], ['passed', 'uplift-orator', 'helpdesk-agent', []]);
    t.mocks.uplift.fail.push(401);
    t.mocks.gemini.script.push(stt(TEST_SAMPLES.ur));
    r = await api('POST', '/api/voice/test', { language: 'ur' });
    assert.equal(r.data.status, 'passed');
    assert.match(r.data.failed_models[0].error, /401/);
    const { forgetResting } = await import('../src/services/voice.js');
    forgetResting();
    t.mocks.uplift.fail.push(402);
    t.mocks.gemini.ttsFail.push(429, 429);
    r = await api('POST', '/api/voice/test', { language: 'ur' });
    assert.equal(r.status, 503, 'no credit says nothing about the language');
    assert.match(r.data.error, /Uplift AI could not speak/);
    const v = await api('GET', '/api/voice');
    assert.equal(v.data.uplift.configured, true);
    assert.equal(v.data.speech_models[0], 'uplift-orator');
    assert.ok(!JSON.stringify(v.data).includes('sk_api_test'));
  });
});
