# Project audit (2 January 2027)

State before the upgrade: git tag `before-shop-upgrade` (commit fe9624e).

## What exists
| Part | Technology | Where |
|---|---|---|
| Customer shop | Plain JavaScript modules, no build step | `netlify/public/shop` |
| Android app | Java WebView shell around the live shop | `android` |
| Dashboard | React 19, Vite | `web` |
| Server | Node, Express 5, zod | `server` |
| Database | Supabase Postgres, migrations in `db/migrations` | |
| Hosting | Netlify Functions (API, webhook, background worker, cron) | `netlify` |
| AI | Gemini, free tier, shared with the WhatsApp agent | `server/src/services/gemini.js` |
| Photos | Cloudinary and Google Photos links | |
| Orders | WhatsApp chat. The AI agent takes the details, the team verifies the advance | `server/src/webhook`, `server/src/services/orders.js` |

## The live catalogue (read from the public shop)
- 221 pairs in stock. Almost all are running, training and lifestyle sneakers. 5 golf, 2 cricket, 1 weightlifting pair, **no formal shoes**.
- 210 pairs have exactly one size. Each pre-loved pair exists once, so "best sellers" per product does not exist here.
- Brand names are written in different ways (`adidas`/`Adidas`, `PUMA`/`Puma`).
- No pair has an old price, so there is **no genuine discount to show**.
- No pair has its own video. 20 videos are in the video feed.

## Strong sides, kept as they are
- Orders go to WhatsApp with the product ID, and the AI agent finds the exact pair.
- The catalogue never shows cost prices, wholesale prices, stock numbers or payment accounts.
- Strict content security policy. No inline code. Fast: the CDN answers almost every visitor.
- 430+ automatic tests.

## Weak sides found
1. Filters know brand, size, price and men/women only. No colour, no shoe type, one size at a time.
2. The order text is made on the phone. A pair that sold a minute ago, or an old price, still goes into the message.
3. Nothing is measured. The owner cannot see what customers look at.
4. No recently viewed pairs, no similar pairs, no help with the size, no AI help in the shop.
5. A customer cannot see the state of an order without asking in the chat.
6. The app exists as APK only. Google Play needs an AAB.
