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
- the language **passed the test** below with the speech model currently in use.

Otherwise the customer gets the normal text reply. If generating or sending the voice note fails, the text is sent instead and the failure is logged. Nothing is ever lost.

## Test voice per language

For each language, **Test voice** does the following:

1. speaks a sentence with your saved voice settings,
2. turns it into a real WhatsApp voice note (Ogg/Opus),
3. transcribes it again,
4. compares the result with the original sentence.

You can play the generated audio in the dashboard. A language is used for voice replies only if this test **passes (≥ 80% match)** with the current speech model. Changing the speech model means testing again.

### Provider support: test results (December 2026)

These are real round-trip tests (speech → voice note → transcription) with `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts` and `gemini-3.5-flash-lite`. Google's own language list could not be checked from the build environment, so the app relies on these tests instead of on claims.

| Language | Understanding customer voice notes | Speaking replies | Recommendation |
|---|---|---|---|
| English | ✅ accurate | ✅ clear | Can be enabled after the dashboard test passes |
| Urdu (and Roman Urdu speakers) | ✅ accurate, including Urdu mixed with English | ✅ clear | Can be enabled after the dashboard test passes |
| Persian (Farsi/Dari) | ✅ accurate | ✅ clear | Can be enabled after the dashboard test passes |
| Hindi | ⚠️ the words are right, but they are usually written in Urdu script and labelled Urdu (spoken Hindi and Urdu are very close) | ⚠️ audio is generated, but the test may not reach 80% because of the script | Customers are still answered correctly; voice replies only if the test passes |
| Pashto | ⚠️ partial: some words are missed | ⚠️ audio is generated, but the round trip matched only partly | Not recommended for voice replies yet. Have a native speaker listen. |
| Brahui | ❌ not supported by the provider | ❌ no supported voice | Not available. The dashboard only allows a test with a sentence written by a native speaker. |

The automatic test checks that the speech is **understandable**. It cannot judge how natural the accent sounds, so have a native speaker listen to each sample before you switch voice on.

## Costs and limits

- **Free tier:** Gemini speech models allow only a few requests per minute and about **10 voice notes per day** per model. This is enough for testing, not for customers. When the limit is reached the fallback model is tried, and then the reply goes as text.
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
