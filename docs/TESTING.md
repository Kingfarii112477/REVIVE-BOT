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
| `webhook.test.js` | challenge verification, signature rejection, welcome message, duplicate delivery, status updates (never downgraded), foreign phone IDs ignored, STOP/START, Gemini outage → human handover |
| `agent.test.js` | real inventory search, photo cards, language-matched replies, no-match honesty, unpriced items, full order flow (draft → buttons → Confirm tap → stock deducted, idempotent), invalid size / missing price rejected, bank-transfer confirmation with bank details, wholesale lead capture, message-burst debounce |
| `handover.test.js` | keyword handover, AI silence while paused, admin reply, resume, admin messages visible to AI, payment-verification handover, dashboard takeover |
| `admin.test.js` | auth, CSRF header, httpOnly cookie, cron secret, product CRUD/search/images, order status transitions and customer notifications, stock restore on cancel, payment "paid" only by admin (DB constraint), 24h window enforcement, overview/analytics, settings validation, template listing, token masking |
| `followups.test.js` | follow-up inside 24h, max count, opt-out respected, template outside 24h (or skip), not too early, not in human mode |

## Manual end-to-end checklist (with your real WhatsApp)

Do this once after deploying, from a personal phone. With the Meta test number, the phone must first be added as a recipient.

1. **Welcome.** Send `Assalam o Alaikum` → you get the REVIVE PK welcome message.
2. **Discovery (Roman Urdu).** Send `mujhe 42 size ke sneakers chahiye 8000 tak` → the AI replies in Roman Urdu and sends photo cards. Each card's ID, size, price and availability match the dashboard.
3. **Honesty.** Ask for a size you don't stock → it says so and offers real alternatives. Ask the price of an item without a price → "team will confirm".
4. **Order.** Give your name, address, city and COD → you receive an **order summary with Confirm / Change buttons**. In *Orders*, the order shows *Pending confirmation* and stock is unchanged.
5. **Confirm.** Tap **✅ Confirm order** → you get a confirmation message. The order is now *Confirmed* and stock went down by one.
6. **Status update.** In *Orders*, mark it *Dispatched* with a courier and tracking number → you receive the dispatch message on WhatsApp.
7. **Payment.** Place a bank-transfer order and send a screenshot saying "payment kar di" → the chat moves to *Human takeover* and the order shows *awaiting verification*. Only you can mark it *paid*.
8. **Human.** Send `mujhe kisi insaan se baat karni hai` → you get the handover message, and the AI stays silent. Reply from the dashboard, then click **Resume AI**.
9. **Wholesale.** Send `shop ke liye 50 pairs joggers chahiye, Faisalabad` → the AI collects details, and a lead appears in *Wholesale leads* with a notification.
10. **Opt-out.** Send `STOP` → you're unsubscribed from follow-ups. `START` subscribes you again.
11. **Urdu script.** Send `کیا آپ کے پاس جوتے ہیں؟` → the reply is in Urdu.
12. **Photo.** Send a picture of a shoe → the AI describes it and searches for similar stock.

If any step fails, check *Dashboard → WhatsApp API → Recent errors* and the host's logs.
