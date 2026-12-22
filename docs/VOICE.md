# Voice agent

The AI understands customer **voice notes** and can answer with **WhatsApp voice notes**. Everything uses the official APIs:

- **Gemini** writes down the speech (speech-to-text) and generates the voice (text-to-speech).
- **WhatsApp Cloud API** downloads incoming voice notes and sends voice notes (Ogg/Opus, uploaded as media).

Settings are in *Dashboard → Configuration → Voice agent*. You need the *Voice settings* permission.

## Incoming voice notes

1. The voice note is downloaded from WhatsApp (16 MB maximum) and transcribed. The language is detected, including Urdu mixed with English.
2. The transcript is stored as the message text. The AI answers it like a typed message, in the customer's language. Roman Urdu speakers are answered in Roman Urdu text.
3. If the speech is unclear, the AI politely asks the customer to type or send it again. It never guesses.
4. The dashboard chat shows a voice note card with ▶ Play, the transcript, the language and the duration. Audio plays from WhatsApp's media storage through the server; it is not copied into the database.

**Safety rules:**

- A voice note can never confirm an order or verify a payment. Customers must tap the button or type the confirmation, and payments are always verified by the team.
- Payment details, order summaries and confirmations are always sent as **text**.

## Voice replies

| Setting | Options |
|---|---|
| Voice notes on/off, transcription on/off | Two switches |
| Reply as | Text only · Voice only · Text + Voice |
| Send voice | When the customer sends voice · Always |
| Reply length | Short (≈20 s) · Medium (≈40 s). Longer answers, such as lists or prices of many shoes, stay text. |
| Voice gender and voice | Female or male Gemini voices. They are synthetic voices and do not imitate real people. |
| Language | The customer's language (auto), or always one language, plus a fallback language |
| Accent style | Pakistani · Neutral |
| Speaking style | Natural · Clear · Expressive |
| Speed and pitch | Slow/Normal/Fast · Low/Medium/High |

*Accent*, *style*, *speed* and *pitch* are instructions to the voice model, not separate voices. Listen to the test to judge them.

**A voice reply is sent only when all of these are true:**

- voice is on,
- the reply is short enough,
- the language **passed the test** below with the speech model currently in use,
- **every number in the reply survived:** before a voice note with a price, size or product ID is sent, it is transcribed once more, and every number must come back exactly. A voice note that says 5900 instead of 5500 is never sent.

Otherwise the customer gets the normal text reply. If generating, checking or sending the voice note fails, the text is sent instead and the reason is logged. Nothing is ever lost.

## Test voice per language

For each language, **Test voice** does the following:

1. speaks a sentence with a size and a price, using your saved voice settings,
2. turns it into a real WhatsApp voice note (Ogg/Opus),
3. transcribes it again,
4. compares the result with the original sentence.

You can play the generated audio in the dashboard. A language is used for voice replies only if this test **passes**:

- at least 80% of the words must match,
- **all numbers must be exactly the same**.

Changing the speech model means testing again. If Gemini's quota is used up or Gemini can't be reached, the test says so and the language keeps its earlier result. It is not marked as failed.

### Provider support: real test results (22 December 2026)

These are real round trips through the app's own code: Gemini speech → Ogg/Opus voice note → Gemini transcription. The models were `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts` and `gemini-3.5-flash-lite`. Google's own language list could not be checked from the build environment, so the app relies on these tests instead of on claims.

| Language | Speaking (voice replies) | Understanding customer voice notes | Verdict |
|---|---|---|---|
| English | ✅ 100% match, numbers exact | ✅ correct, labelled English | Usable after the dashboard test passes |
| Urdu | ✅ 100% match, numbers exact | ✅ correct. Urdu mixed with English (*"Mujhe Nike ka size 42 wala shoe chahiye"*) is understood | Usable after the dashboard test passes |
| Hindi | ✅ 96% match, numbers exact, in Devanagari | ✅ correct | Usable after the dashboard test passes |
| Persian (Farsi/Dari) | ⚠️ the words were right (98%), but with the lite model the price 5500 was heard as 5900 by two different models. Prices written as words were spoken correctly. | ✅ correct | Fails the test with the lite model because of the number. Test it with the main model; until it passes, Persian customers get text replies. |
| Pashto | ❌ numbers wrong with both models: size 8 was heard as 10 or lost, and 5500 as 11,500 | ⚠️ partial | **Not usable for voice.** The test and the number check keep it on text. |
| Brahui | ❌ no supported voice | ❌ not supported by the provider | **Not available.** The dashboard only allows a test with a sentence written by a native speaker. |

**End-to-end check.** A real Urdu/English voice note, *"Mujhe Nike ka size 42 wala shoe chahiye, kya yeh available hai?"*, went through the full app with live Gemini and the inventory database. Only WhatsApp was simulated, because its servers are not reachable from the build environment. The result:

1. The voice note was transcribed correctly (Urdu, mixed with English).
2. The only Nike in size 42 was found.
3. Its three real photos were sent in angle order with the PRODUCT SPOTLIGHT caption.
4. The reply went out as text plus a voice note, after the number check passed.

Sending real voice notes to a phone still needs one manual check on WhatsApp after deployment.

The automatic test checks that the speech is **understandable** and that the numbers are right. It can't judge how natural the accent sounds, so have a native speaker listen to each sample before you switch voice on.

## Costs and limits

- **Free tier:** Gemini speech models allow only a few requests per minute and about **10 voice notes per day** per model. The limit ran out several times during testing. This is enough for testing, not for customers. When the limit is reached the fallback model is tried, and then the reply goes as text.
- Each voice reply that contains a number costs one extra transcription request, for the number check.
- For regular voice replies, enable **billing** on the Gemini API (Google AI Studio → *Billing*). Speech is charged per audio token; check the current price list before enabling.
- Transcribing incoming voice notes uses the normal chat model, which has a much larger free quota.
- Sending voice notes on WhatsApp costs the same as text inside the 24-hour window.

**Alternatives** if Gemini speech is too expensive or a language is missing:

- *Google Cloud Text-to-Speech*: has Urdu, Hindi and English voices, but needs a Google Cloud project with billing.
- *Azure AI Speech*: has Urdu (Pakistan), Pashto and Persian neural voices; paid after a small free tier.
- *ElevenLabs*: paid plans.

Any of these can replace `synthesize()` in `server/src/services/voice.js`. The test and safety rules stay the same.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_TTS_MODEL` | `gemini-3.8-flash-tts` | Speech model, also selectable in the dashboard |
| `GEMINI_TTS_FALLBACK_MODEL` | `gemini-3.8-flash-lite-tts` | Tried when the first model fails or is rate-limited. Set it empty to disable. |
| `GEMINI_STT_MODEL` | *(chat model)* | Model that transcribes voice notes |

The voice-note encoder (libopus compiled to WebAssembly, from the `opusscript` package) runs inside the server, so no extra service or ffmpeg is needed. Its status is shown on the Voice agent page.
