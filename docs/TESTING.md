# Testing

## Automated test suite

The tests run the **real application** (Express, webhook processor, AI agent loop, SQL) against a **real PostgreSQL database**.
Only the two external HTTP APIs are replaced by small local mock servers (see `server/test/helpers.js`):

- the Meta Graph API, which records every message the app sends, and
- Gemini, which replays scripted model turns such as `functionCall` → tool result → text.

```bash
# needs a disposable Postgres database (it is wiped on every run!)
createdb revive_test
TEST_DATABASE_URL=postgres://postgres@localhost:5432/revive_test npm test
```

| File | Covers |
|---|---|
| `webhook.test.js` | Challenge verification, signature rejection, welcome message, a new customer's first question answered after the welcome, duplicate delivery, status updates (never downgraded), foreign phone IDs ignored, STOP/START, Gemini outage → human handover |
| `agent.test.js` | Real inventory search, PRODUCT SPOTLIGHT cards with all photos ordered by angle, language-matched replies, no-match honesty, unpriced items, details collection and validation, wholesale lead capture, message-burst debounce |
| `orderflow.test.js` | The full advance workflow through real webhooks: terms → I AGREE → Easypaisa details → screenshot + TID → team verification → summary → CONFIRM → dispatch slip. Also: no summary before verification, no confirmation without a summary (DB constraints), CHANGE DETAILS with summary versions, approval never from a voice note, no overselling of the last pair, summaries outside 24h, repeat customers (old screenshots and TIDs refused), verification rules, password-protected and audited payment settings, the payment message preview, housekeeping |
| `voice.test.js` | Voice-note transcription and language detection, Roman Urdu, unclear speech, a new customer's first voice note, download failures, the off switch, Text + Voice / Voice only replies as Ogg/Opus, fallbacks to text, untested languages skipped, the Test voice API, settings validation |
| `team.test.js` | Permissions for every protected action, a cashier who can only verify payments, pricing kept separate from inventory, disabling members, owner protection, bcrypt hashes |
| `units.test.js` | Language detection, speech text and similarity, Pakistani phone/city/province/postal validation, transaction ID normalisation, the Ogg/Opus encoder, the spotlight caption, photo ordering |
| `handover.test.js` | Keyword handover, AI silence while paused, admin reply, resume, admin messages visible to the AI, dashboard takeover |
| `admin.test.js` | Auth, CSRF header, httpOnly cookie, cron secret, product CRUD/search/images, order status transitions and notifications, stock restore on cancel, paid orders need a refund note, 24h window, overview/analytics, settings validation, templates, token masking |
| `inventory.test.js`, `ai-media.test.js` | CSV import/export, bulk edits, retail/wholesale filters, AI photo analysis, marketing agent, videos |
| `multi-accounts.test.js` | The test list of the five-account version: five numbers with five tokens (a wrong token or number is refused like at Meta), simultaneous messages, one shared AI and catalogue, the last pair approved on two numbers at once, separate customers and chats, expired tokens, a slow number, repeated webhooks, access rights, campaigns, configuration versions, stock history, VIP |
| `upgrade.test.js` | Migration of an existing database without losing a record; backup and restore, table by table |
| `shop.test.js`, `shop-app.test.js` | The public catalogue, what it never shows, the home page editor, the video feed, filters, the order text |
| `shop-brain.test.js` | Sizes with thirds, filters, understanding a wish in three languages, matchmaker, similar pairs, size help, outfits, news about saved pairs |
| `shop-upgrade.test.js` | Feature switches, counting, the bag check, true earlier prices, the dashboard's numbers, news for the app |
| `shop-club.test.js` | Battles, login with WhatsApp, own orders, points and rewards, reviews |
| `shop-smart.test.js` | The AI stylist's limits, the photo index, signed messages to other tools |
| `followups.test.js`, `coexistence.test.js` | Follow-ups (24h window, limits, opt-out, templates) and replies from the WhatsApp Business app on the same number |

The audio tests use real audio: the server's own Opus encoder turns a generated tone into a real WhatsApp-style Ogg/Opus voice note, which is then decoded and checked.

## Manual end-to-end checklist (with your real WhatsApp)

Do this once after deploying, from a personal phone. With the Meta test number, the phone must first be added as a recipient.
Before you start, set the payment account in *Payments & orders* and check the preview.

1. **Welcome.** Send `Assalam o Alaikum` → you get the REVIVE PK welcome message.
2. **Discovery (Roman Urdu).** Send `mujhe 42 size ke sneakers chahiye 8000 tak` → the AI replies in Roman Urdu and sends PRODUCT SPOTLIGHT cards. Each card's ID, size, price and quality match the dashboard.
3. **Product ID.** Send a product ID from an ad, e.g. `RV-1023` → you get all real photos of that pair only, front/side/back/sole in order.
4. **Honesty.** Ask for a size you don't stock → it says so and offers real alternatives. Ask the price of an item without a price → "team will confirm".
5. **Details.** Say you want to order it. Give your name, numbers, address and city → the AI asks only for what is missing. You then get the **advance terms** (PKR 520 now, product price on delivery) with an **I AGREE** button.
6. **Payment.** Tap **I AGREE** → you get the Easypaisa details. Send PKR 520, then send the screenshot and the TID → the order appears under *Orders & payments → Payments* with a red badge. You get no summary yet.
7. **Verify.** In the dashboard, open the order, check your Easypaisa app, and click **Verify payment…** → you receive the **order summary** with CONFIRM ORDER / CHANGE DETAILS.
8. **Change.** Tap **CHANGE DETAILS** and give a new address → you get summary v2. Tapping CONFIRM on the old summary only tells you to use the latest one.
9. **Confirm.** Tap **CONFIRM ORDER** on v2 → the order is *Confirmed*, stock goes down by one, and the dispatch number gets a slip.
10. **Repeat order.** Order another pair and send the **same** screenshot or TID → you are told it was already used for the earlier order, and that every new order needs a new PKR 520 payment.
11. **Dispatch.** Mark the order *Dispatched* with a courier and tracking number → you receive the dispatch message.
12. **Voice note.** Send a voice note in Urdu, e.g. "mujhe 42 number ke joggers chahiye" → the reply answers what you said. The chat in the dashboard shows the transcript and a Play button. If voice replies are on and Urdu passed its test, you also get a voice note.
13. **Human.** Send `mujhe kisi insaan se baat karni hai` → you get the handover message, and the AI stays silent. Reply from the dashboard, then click **Resume AI**.
14. **Wholesale.** Send `shop ke liye 50 pairs joggers chahiye, Faisalabad` → the AI collects details, and a lead appears in *Wholesale leads* with a notification.
15. **Opt-out.** Send `STOP` → you're unsubscribed from follow-ups. `START` subscribes you again.
16. **Team.** Sign in as a *Sales Agent* team member → there is no Verify button, and the settings pages are hidden.

If any step fails, check *Dashboard → WhatsApp accounts → Recent errors* and the host's logs.
