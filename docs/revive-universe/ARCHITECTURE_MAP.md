# Architecture map

`../shop-upgrade/ARCHITECTURE_MAP.md` shows the whole picture. It stays true. This file says where REVIVE UNIVERSE plugs in.

| Layer | Technology | Kept because |
|---|---|---|
| Shop | plain JavaScript modules, no build step, strict content security policy | fast on cheap phones, nothing to maintain |
| Dashboard | React 19, Vite | in daily use |
| Server | Node, Express 5, zod | 244 addresses, 58 services |
| Data | Supabase Postgres, numbered SQL files | 78 tables in use |
| Hosting | Netlify Functions and CDN | in daily use |
| AI | Gemini, free tier, shared with the WhatsApp agent | no extra cost |
| App | Java WebView shell, opens the live shop | new features appear without an app update |

## Dependency map
```
netlify/public/shop ─► /api/shop/*        ─► server/src/services/shop*.js ─► products, shop_* tables
web (dashboard)     ─► /api/shop-manage/* ─► the same services, with login and permission "shop"
android             ─► the live shop, ReviveApp bridge (only on the shop's own address)
WhatsApp            ─► webhook ─► processor ─► AI agent ─► orders, customers
cron                ─► worker ─► shopJobs.js ─► points, photo numbers, messages to other tools
```

## Rules for every new part
1. A new page of the shop is a file in `pages/`, loaded when it is opened. The first page must not get heavier.
2. What a customer can know about themselves without the server stays on their phone.
3. Everything a phone sends is checked again on the server. Prices, stock, points and owners are never taken from the phone.
4. Every new part has a switch in the existing settings (`shop_features`). Switched off means: the address answers 404 and the button is gone.
5. No new package, unless `IMPLEMENTATION_LOG.md` explains why.
