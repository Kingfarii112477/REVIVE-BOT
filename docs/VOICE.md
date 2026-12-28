# Voice agent

The AI understands customer **voice notes** and answers them with **voice notes in the same WhatsApp chat**. Typed messages are answered with text. WhatsApp never plays a voice note by itself: the customer taps ▶. Everything uses the official APIs:

- **Gemini** writes down the speech (speech-to-text) and generates the voice (text-to-speech).
- **Uplift AI** (optional) speaks the Urdu voice notes with a Pakistani voice. See [Uplift AI](#uplift-ai-urdu-voice).
- **WhatsApp Cloud API** downloads incoming voice notes and sends voice notes (Ogg/Opus, uploaded as media).

Settings are in *Dashboard → Configuration → Voice agent*. You need the *Voice settings* permission.

## Incoming voice notes

1. The voice note is downloaded from WhatsApp (16 MB maximum) and transcribed. The language is detected, including Urdu mixed with English.
2. The transcript is stored as the message text. The AI answers it like a typed message, in the customer's language. Spoken Urdu is answered in spoken Urdu. The AI uses only Urdu, Roman Urdu and English: Pashto, Hindi and Persian are understood as well as possible and answered in Urdu.
3. If the speech is unclear, the AI politely asks the customer to type or send it again. It never guesses.
4. The dashboard chat shows a voice note card with ▶ Play, the transcript, the language and the duration. Audio plays from WhatsApp's media storage through the server; it is not copied into the database.

**Safety rules:**

- A voice note can never confirm an order or verify a payment. Customers must tap the button or type the confirmation, and payments are always verified by the team.
- Payment details, order summaries and confirmations are always sent as **text**.
- Notes for the AI (language, confidence) are kept apart from the customer's words, and every reply is cleaned of such labels before it is sent or spoken.

## Voice replies

| Setting | Options |
|---|---|
| Voice notes on/off, transcription on/off | Two switches |
| Reply as | Text only · Voice only · Text + Voice |
| Send voice | When the customer sends voice · Always |
| Reply length | Short (≈20 s) · Medium (≈40 s). Longer answers, such as lists or prices of many shoes, stay text. |
| Urdu voice (Uplift AI) | 6 female and 6 male voices, or off. Shown when the key is set. |
| Voice gender and voice | Female or male Gemini voices. They are synthetic voices and do not imitate real people. |
| Language | The customer's language (auto), or always one language, plus a fallback language |
| Accent style | Pakistani · Neutral |
| Speaking style | Natural · Clear · Expressive |
| Speed and pitch | Slow/Normal/Fast · Low/Medium/High |

*Accent*, *style*, *speed* and *pitch* are instructions to the Gemini voice, not separate voices. They do not change the Uplift voice. Listen to the test to judge them.

**Default:** a voice note gets one voice note, without a text copy. *Text + Voice* sends both.

**The customer gets text instead only when:**

- voice is off, or the answer is longer than about 1,000 characters,
- the language is not Urdu or English and has not passed the test below,
- no speech model could speak (all quotas used up),
- **a number was wrong:** every voice note with a price, size or product ID is transcribed once more before it is sent, and every number must come back exactly. If not, a second voice model tries once. A voice note that says 5900 instead of 5500 is never sent.

The reason is logged. Nobody is left without an answer.

## Test voice per language

For each language, **Test voice** does the following:

1. speaks a sentence with a size and a price, using your saved voice settings,
2. turns it into a real WhatsApp voice note (Ogg/Opus),
3. transcribes it again,
4. compares the result with the original sentence.

You can play the generated audio in the dashboard. Urdu and English are always in use. Any other language is used for voice replies only if this test **passes**:

- at least 80% of the words must match,
- **all numbers must be exactly the same**.

If Gemini's quota is used up or Gemini can't be reached, the test says so and the language keeps its earlier result. It is not marked as failed.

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

## Uplift AI (Urdu voice)

Set `UPLIFT_API_KEY` in the server's environment and deploy. From then on:

- **Urdu** replies are spoken by Uplift AI. The default voices are *Helpdesk Agent* (female) and *Broadband Support* (male).
- **English**, and text in Roman letters, stays with Gemini: Uplift's voices speak Urdu and need Urdu letters.
- **If Uplift cannot speak** (credit used up, wrong key, outage, silent audio), Gemini speaks the same voice note. A wrong key, used-up credit or refused request is written to the dashboard's error log as `voice.uplift`.
- **The number check stays.** A wrong price or size is never sent; Gemini gets one try, then the customer gets the text.
- **Test voice** shows which voice spoke (`uplift-orator`) and, if Uplift failed, why.

Uplift's documented limits: 2,500 characters and 100 requests a minute. Speech uses the credit of your Uplift account; see your account for the price.

## Costs and limits

- **Free tier:** the native-audio (Live API) models speak first. Google does not publish their exact free limit. The text-to-speech models are the backup and allow about **10 voice notes a day** each. A model that reports a full quota rests for a while and the next one is used.
- The chat models allow about 15 requests a minute each on the free tier. One voice note needs 3 to 5 requests (listen, answer, check the numbers), so expect a few customers at the same time, not dozens.
- For more customers, enable **billing** on the Gemini API (Google AI Studio → *Billing*). Check the current price list before enabling.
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
| `GEMINI_LIVE_MODELS` | four native-audio models | Speak the voice notes, in this order, before the two above |
| `UPLIFT_API_KEY` | empty | Turns on the Uplift AI voice for Urdu |
| `GEMINI_STT_MODEL` | `gemini-3.1-flash-lite` | Writes down speech |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.1-flash-lite` | Answers when the chat model is rate-limited or overloaded |

The voice-note encoder (libopus compiled to WebAssembly, from the `opusscript` package) runs inside the server, so no extra service or ffmpeg is needed. Its status is shown on the Voice agent page.
