# REVIVE PK · WhatsApp AI Sales Agent

> **Give Quality a Second Life! ♻️**

A production-ready WhatsApp sales employee for REVIVE PK, a seller of premium imported pre-loved A-grade footwear and fashion across Pakistan.
Customers chat on WhatsApp in English, Urdu or Roman Urdu. The AI agent:

- finds real shoes from your inventory and sends real photos,
- collects order details and creates the order only after the customer confirms,
- captures wholesale leads,
- hands the chat to your team whenever a human is needed.

You manage everything from a mobile-friendly admin dashboard.

Everything uses **official APIs** (Meta WhatsApp Cloud API, Google Gemini) and **free tiers** (Supabase Postgres, Render, Cloudinary).
There is no WhatsApp Web scraping or QR-code automation.

---

## What it does

| Area | Features |
|---|---|
| **WhatsApp** | Webhook with challenge verification and `X-Hub-Signature-256` signature checks. Covers text, photos, interactive buttons, locations and voice notes. Marks messages read. Tracks sent/delivered/read/failed. De-duplicates Meta's retries. |
| **AI agent** | Gemini function calling with 10 tools: product search, product details, sending photos, CRM updates, order draft, confirm, cancel, order status, wholesale lead and human handover. Bursts of messages get one combined reply. The AI can see photos customers send. |
| **Guardrails** | Prices, sizes and stock come only from the database. Orders are validated (size, stock, price set, quantity) in a transaction. Stock is deducted only on confirmation. The AI can never mark a payment as paid: the database enforces that an admin verified it. Dispatch requires prior confirmation. |
| **Sales flow** | Instant welcome. Retail/wholesale identification. Discovery. Real photo cards (name, ID, size, price, availability). Order summary with ✅ Confirm / ✏️ Change buttons. Confirmation, including bank details for bank transfers. |
| **Wholesale** | Detects bulk buyers, captures shop name, city, quantity and categories, tags the customer and alerts the team. Never invents wholesale discounts. |
| **Human takeover** | Triggered by keywords, the AI (complaints, refunds/exchanges, payment screenshots, missing info, wholesale negotiation) or an admin. Pauses the AI, notifies the admin (dashboard and optional WhatsApp alert) and keeps history. "Resume AI" hands the chat back. If Gemini is down, chats hand over instead of going silent. |
| **Automation** | Abandoned-inquiry follow-ups. Order status updates (processing/dispatched/delivered/cancelled, with courier and tracking). STOP/START opt-out. The 24-hour window is respected: free-form text inside it, approved templates outside it. |
| **Dashboard** | Overview KPIs, live chat inbox with reply/takeover, AI conversations with summaries, handover queue, orders, wholesale leads, product inventory with Cloudinary uploads, customer CRM, sales analytics, and AI, automation and WhatsApp settings including a connection test, template list and error log. |
| **Inventory** | Retail, Wholesale or Both per product, with separate retail and wholesale prices and filtered views. Bulk CSV import with templates, column mapping, preview, duplicate/invalid-row detection, inline fixes, batched import with progress and an error report. CSV export, bulk edit and confirmed bulk delete. |
| **AI studio** | AI image analyzer: Gemini reads 1-6 photos and drafts the title, description, selling points, retail/wholesale copy, tags and keywords, with confidence levels and warnings. Nothing is saved without the owner. Marketing agent: Facebook, Instagram and WhatsApp posts, ads, engagement posts and video scripts in English, Urdu or Roman Urdu, written only from in-stock products, with price and stock checks. |
| **Media** | Several photos per product with a main photo. Videos upload directly from the browser to Cloudinary, and WhatsApp gets an MP4 copy. Media library. The WhatsApp AI sends real photos and videos of matching pairs and suggests alternatives when nothing matches. |
| **Security** | Secrets live only on the server. Signed webhooks. bcrypt passwords and httpOnly JWT session cookies. CSRF header check. Rate limits on login, API and webhook. Helmet with CSP. Zod validation everywhere. Row Level Security on every table, so Supabase's public `anon` key can't read data. Errors are logged to the database. |

## Architecture

```
WhatsApp customer ──► Meta Cloud API ──► POST /webhook/whatsapp (signature verified, 200 ack, de-duplicated)
                                             │
                                             ▼
                               inbound processor (per-chat queue + debounce)
                      opt-out · confirm-button · human mode · handover keywords · welcome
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

1. **[WhatsApp Cloud API setup](docs/WHATSAPP_SETUP.md)**: Meta app, permanent token, webhook, phone number, templates.
2. **[Deployment](docs/DEPLOYMENT.md)**: Supabase, Gemini key, Cloudinary, Render (free) and the cron keep-alive.
3. **[Testing](docs/TESTING.md)**: the automated test suite and a manual end-to-end checklist.
4. **[Inventory, AI & marketing](docs/INVENTORY_AI.md)**: CSV columns, the photo analyzer, the marketing agent and product videos.

## Environment variables

All are documented in [`.env.example`](.env.example). Required to boot: `DATABASE_URL` and `JWT_SECRET`. In production, a missing `META_APP_SECRET` or `WHATSAPP_VERIFY_TOKEN` is logged as a warning and the webhook stays closed until they are set.
Each integration reports its status on **Dashboard → WhatsApp API**. When something is missing, nothing pretends to work:

- Without WhatsApp credentials, outgoing messages are stored as *failed* with the reason.
- Without a Gemini key, chats are handed to a human instead of getting an answer.
- Without Cloudinary, photo uploads ask you to paste an image URL instead.

## How the AI stays honest

- The system prompt has hard rules: never invent products, sizes, prices, discounts or delivery dates, and never claim a payment was received.
- Product facts reach the model only through tool results read from the database. Photo captions are generated from the database, not by the model.
- `create_order_draft` rejects unknown SKUs, wrong sizes, insufficient stock and items without a price. The model gets the error back and must tell the customer.
- Order summaries and confirmations are deterministic templates sent by the server, so totals can't be "hallucinated".
- Database constraints back this up: `payment_status = 'paid'` requires `paid_verified_by` (an admin), and `dispatched`/`delivered` require `confirmed_at`.

## Scaling notes

- Product search uses trigram GIN indexes and supports thousands of SKUs, with dashboard pagination.
- Messages are indexed per conversation. The AI sees the last `AI_HISTORY_LIMIT` messages plus a stored summary.
- The per-conversation reply queue is in memory, which is right for one instance (the free tier). To run several instances, put a shared queue such as Postgres advisory locks or Redis in front of `scheduleAgent`.
