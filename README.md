# REVIVE PK · WhatsApp AI Sales Agent

> **Give Quality a Second Life! ♻️**

A production-ready WhatsApp sales employee for REVIVE PK, a seller of premium imported pre-loved A-grade footwear and fashion across Pakistan.
Customers chat on WhatsApp in English, Urdu or Roman Urdu. The AI agent:

- finds real shoes from your inventory and sends all their real photos,
- collects and validates delivery details,
- runs the advance-payment workflow: PKR 520 delivery charge per pair via Easypaisa, verified by your team, then a summary the customer must approve,
- understands voice notes and can answer with voice notes,
- captures wholesale leads,
- hands the chat to your team whenever a human is needed.

Up to **five WhatsApp numbers** share this one agent, catalogue and stock. Each number keeps its own customers, chats and orders.

You manage everything from a mobile-friendly admin dashboard.

Everything uses **official APIs** (Meta WhatsApp Cloud API, Google Gemini) and **free tiers** (Supabase Postgres, Netlify or Render, Cloudinary).
There is no WhatsApp Web scraping or QR-code automation.

---

## What it does

| Area | Features |
|---|---|
| **Five accounts** | Connect up to five numbers (also from different business accounts or Meta apps), each with its own encrypted token and health status. Replies always leave from the number the customer wrote to. A problem on one number does not stop the others. All/one account filter on every sales page, account comparison, team access per account. See [Five WhatsApp accounts](docs/MULTI_WHATSAPP.md). |
| **Campaigns** | Approved templates to customers who agreed, from the number each of them knows, with a preview, per-account delivery log, pause/stop, STOP on all numbers and protection against sending twice. |
| **WhatsApp** | Webhook with challenge verification and `X-Hub-Signature-256` signature checks. Covers text, photos, interactive buttons, locations and voice notes. Marks messages read. Tracks sent/delivered/read/failed. De-duplicates Meta's retries. |
| **AI agent** | Gemini function calling with 15 tools: product search and details, photos and videos, photo matching, customer details, order items, payment terms, payment reference, order summary, confirm, cancel, order status, wholesale lead and human handover. Bursts of messages get one combined reply. The AI can see photos customers send. |
| **Guardrails** | Prices, sizes and stock come only from the database. Each workflow step is checked by the server and backed by database constraints. Payment details, summaries and confirmations are fixed server texts. Only a team member can verify a payment, and never from a screenshot alone. Stock is reserved only when the customer approves, so it is never oversold. |
| **Sales flow** | Instant welcome with options 1-3 (texts set in Automation). Retail/wholesale identification. Discovery. Product spotlight cards with all real photos, ordered by angle. Details → advance terms → Easypaisa details → screenshot and TID → team verification → summary with ✅ CONFIRM ORDER / ✏️ CHANGE DETAILS → dispatch slip. See [Orders & payments](docs/ORDERS_PAYMENTS.md). |
| **Payments** | Admin-controlled payment account with password-confirmed changes and history. One new order needs one fresh payment: transaction IDs and screenshots can't be reused. Payment queue, AI receipt hints, verify/reject/refund, full audit trail. |
| **Voice** | Voice notes are transcribed (English, Urdu including Urdu-English mix, Hindi, Persian; Pashto partly) and answered like text. Optional voice-note replies only in languages that passed a real test (English, Urdu and Hindi passed), and only when every price and size in the generated voice note checks out. See [Voice agent](docs/VOICE.md). |
| **Team** | Owner plus team members with permissions (inventory, pricing, chats, orders, verify payments, dispatch, settings, analytics). |
| **Wholesale** | Detects bulk buyers, captures shop name, city, quantity and categories, tags the customer and alerts the team. Quotes your price per pair, explains the process and sends the refundable token details. Your team then sends the video of the pairs selected for that buyer. After the team books the stock with TCS, the tracking ID goes out with the demand for the remaining payment. Never invents rates. |
| **Human takeover** | Triggered by keywords, the AI (complaints, refunds/exchanges, payment screenshots, missing info, wholesale negotiation) or an admin. Pauses the AI, notifies the admin (dashboard and optional WhatsApp alert) and keeps history. "Resume AI" hands the chat back. If Gemini is down, chats hand over instead of going silent. |
| **Automation** | Abandoned-inquiry follow-ups. Order status updates (processing/dispatched/delivered/cancelled, with courier and tracking). STOP/START opt-out. The 24-hour window is respected: free-form text inside it, approved templates outside it. |
| **Shop app** | Mobile-first shop at `/shop`, linked to the same live inventory. Orders open in WhatsApp with the product ID, and the AI agent takes over. Its hero photo or video, sections and products are edited in the dashboard. See [Customer shop app](docs/SHOP_APP.md). |
| **Dashboard** | Overview KPIs, live chat inbox with reply/takeover and voice notes, AI conversations with summaries, handover queue, orders and payment verification, wholesale leads, product inventory with Cloudinary uploads, customer CRM, sales analytics (funnel, payments, languages, voice, errors), team, and payment, voice, AI, automation and WhatsApp settings including a connection test, template list and error log. Works on Android phones and desktops. |
| **Inventory** | Retail, Wholesale or Both per product, with separate retail and wholesale prices and filtered views. Bulk CSV import with templates, column mapping, preview, duplicate/invalid-row detection, inline fixes, batched import with progress and an error report. CSV export, bulk edit and confirmed bulk delete. |
| **AI studio** | AI image analyzer: Gemini reads 1-6 photos and drafts the title, description, selling points, retail/wholesale copy, tags and keywords, with confidence levels and warnings. Nothing is saved without the owner. Marketing agent: Facebook, Instagram and WhatsApp posts, ads, engagement posts and video scripts in English, Urdu or Roman Urdu, written only from in-stock products, with price and stock checks. |
| **Social import** | Connect a Facebook Page and its Instagram account (official Graph API, Facebook Login). Photos and videos of new posts, and of the last 30 days, are saved to the media library. The AI turns each shoe post into a **draft** product; price and size come only from the caption, never from photos. The same post on both networks becomes one draft. Drafts stay hidden until the owner adds what's missing and publishes. See [Social media import](docs/SOCIAL_IMPORT.md). |
| **Social autopilot** | Plans, writes and publishes posts for the Facebook Page and Instagram, answers simple comments from the inventory and reports every evening. The AI writes only the opening lines; price, size and stock come from the database. Off until the owner switches it on. See [Social autopilot](docs/SOCIAL_AUTOPILOT.md). |
| **Media** | Several photos per product with a main photo. Videos upload directly from the browser to Cloudinary, and WhatsApp gets an MP4 copy. Media library. The WhatsApp AI sends real photos and videos of matching pairs and suggests alternatives when nothing matches. |
| **Security** | Secrets live only on the server. Signed webhooks. bcrypt passwords and httpOnly JWT session cookies. CSRF header check. Rate limits on login, API and webhook. Helmet with CSP. Zod validation everywhere. Row Level Security on every table, so Supabase's public `anon` key can't read data. Errors are logged to the database. |

## Architecture

```
WhatsApp customer ──► Meta Cloud API ──► POST /webhook/whatsapp (signature verified, 200 ack, de-duplicated)
                                             │
                                             ▼
                               inbound processor (per-chat queue + debounce)
                      opt-out · confirm-button · human mode · handover keywords · welcome and its options 1-3
                                             │
                                             ▼
                        Gemini agent ⇄ tools ⇄ PostgreSQL (Supabase)
                                             │
                                             ▼
                          Graph API: text / photos / buttons / templates

Admin (browser) ──► React dashboard ──► /api/* (JWT cookie) ──► same services
cron-job.org ──► POST /api/cron/run ──► follow-ups (also runs on an internal timer)
```

```
.
├── server/                 Node.js 22 + Express API, webhook, AI agent, jobs
│   ├── src/agent/          system prompt, tool declarations + executors, agent loop
│   ├── src/webhook/        signature check, router, inbound processor
│   ├── src/services/       whatsapp, gemini, cloudinary, products, orders, customers, …
│   ├── src/routes/         auth + admin REST API
│   ├── src/jobs/           follow-ups + scheduler
│   ├── scripts/            CSV product import
│   └── test/               integration tests (real Postgres, mocked Meta/Gemini HTTP)
├── web/                    React (Vite) admin dashboard, built into web/dist and served by the server
├── db/migrations/          SQL schema (tables, indexes, constraints, RLS)
├── docs/                   WhatsApp setup, deployment, testing guides
├── .env.example            every environment variable, documented
├── render.yaml             one-click Render blueprint (free plan)
└── Dockerfile              for Koyeb / Fly / any container host
```

## Quick start (local)

Requirements: Node.js 20+ and a PostgreSQL database (a free Supabase project, or local Postgres).

```bash
npm install
cp .env.example .env          # fill in DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD at minimum
npm run build                 # builds the dashboard
npm start                     # runs migrations, seeds the admin user, starts on http://localhost:3000
```

For development with hot reload, run `npm run dev:server` and `npm run dev:web` (http://localhost:5173, proxied to the API).

To bulk-import inventory from a spreadsheet, export it as CSV in the format of `db/products.example.csv`:

```bash
DATABASE_URL=... npm run import:products -w server -- ../path/to/products.csv
```

To receive real WhatsApp messages on your laptop you need a public HTTPS URL, e.g. `cloudflared tunnel --url http://localhost:3000`.

## Guides

0. **[Guide in Roman Urdu](docs/GUIDE_ROMAN_URDU.md)**: for the owner: daily work, changing the code, deploying from the `live` branch.
1. **[WhatsApp Cloud API setup](docs/WHATSAPP_SETUP.md)**: Meta app, permanent token, webhook, phone number, templates.
2. **[Deployment](docs/DEPLOYMENT.md)**: Supabase, Gemini key, Cloudinary, Render (free) and the cron keep-alive.
3. **[Testing](docs/TESTING.md)**: the automated test suite and a manual end-to-end checklist.
4. **[Inventory, AI & marketing](docs/INVENTORY_AI.md)**: CSV columns, the photo analyzer, the marketing agent and product videos.
5. **[Orders, payments & team](docs/ORDERS_PAYMENTS.md)**: the order workflow, verifying payments, payment settings and permissions.
6. **[Voice agent](docs/VOICE.md)**: voice notes, voice replies, language test results, costs and alternatives.
7. **[Five WhatsApp accounts](docs/MULTI_WHATSAPP.md)**: how it works, connecting a number step by step, campaigns, costs and limits.
8. **[Social media import](docs/SOCIAL_IMPORT.md)**: connecting Facebook and Instagram, how posts become draft products, and publishing them.
9. **[Meta ads command center](docs/META_ADS.md)**: connecting an ad account (read only), where each number comes from, profit, budgets and the AI marketing director.
10. **[Social autopilot](docs/SOCIAL_AUTOPILOT.md)**: automatic posts, comment answers and the daily report, and how to connect them.

## Environment variables

All are documented in [`.env.example`](.env.example). Required to boot: `DATABASE_URL` and `JWT_SECRET`. In production, a missing `META_APP_SECRET` or `WHATSAPP_VERIFY_TOKEN` is logged as a warning and the webhook stays closed until they are set.
Each integration reports its status on **Dashboard → WhatsApp accounts**. When something is missing, nothing pretends to work:

- Without WhatsApp credentials, outgoing messages are stored as *failed* with the reason.
- Without a Gemini key, chats are handed to a human instead of getting an answer.
- Without Cloudinary, photo uploads ask you to paste an image URL instead.
- Without a payment account (`PAYMENT_ACCOUNT_TITLE`/`PAYMENT_ACCOUNT_NUMBER` or the dashboard), payment questions go to your team.
- A customer's voice note is answered with a voice note (Urdu and English); other languages must pass their voice test first.

## How the AI stays honest

- The system prompt has hard rules: never invent products, sizes, prices, discounts, urgency, delivery times or dates, never claim a payment was received, and never ask for PINs or OTPs. Anything the inventory and the business texts don't say (the box, accessories, warranty, opening the parcel before paying) is left for the team to confirm.
- The only discount the AI may offer is the owner's bundle offer, and the server calculates it. It never takes an order under the minimum profit margin, and pairs without a purchase price get none. See [Orders & payments](docs/ORDERS_PAYMENTS.md#bundle-offer).
- Sizes: customers may name EUR, UK, US or centimetres (Japan). The system, not the AI, converts them with the owner's size chart (`server/src/lib/sizes.js`) and finds the pair however it is listed; orders are saved with the listed size. When no pair has the size, half a size next to it is offered as such, and anything else is never presented as fitting.
- Product facts reach the model only through tool results read from the database. Photo captions (the *PRODUCT SPOTLIGHT* card) are generated from the database, not by the model.
- `update_order` rejects unknown product IDs, wrong sizes, insufficient stock and items without a price. The model gets the error back and must tell the customer.
- Payment details, order summaries and confirmations are deterministic templates sent by the server, so amounts and account numbers can't be "hallucinated".
- Database constraints back this up. For example, a payment can't be *verified* without a team member and a transaction ID. A summary needs a verified payment. A confirmation needs the customer's approval and reserved stock (and only the latest summary's buttons work). Dispatch needs a confirmation. A transaction ID can belong to one order only.

## Scaling notes

- Product search uses trigram GIN indexes and supports thousands of SKUs, with dashboard pagination.
- Messages are indexed per conversation. The AI sees the last `AI_HISTORY_LIMIT` messages plus a stored summary.
- The per-conversation reply queue is in memory, which is right for one instance (the free tier). To run several instances, put a shared queue such as Postgres advisory locks or Redis in front of `scheduleAgent`.
