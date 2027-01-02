# Architecture map

```
Customer phone                         Netlify                                   Supabase Postgres
--------------                         -------                                   -----------------
Shop (web or Android app)
  GET /api/shop/catalog  ───────────►  CDN (60 s) ► api function ► shop.js  ───► products, settings, feed
  POST /api/shop/events  ───────────►  api function ► shopEvents.js         ───► shop_daily (counts only)
  POST /api/shop/order-check ───────►  api function ► shopOrder.js          ───► products
  POST /api/shop/stylist ───────────►  api function ► shopStylist.js ► Gemini (daily limit)
  /api/shop/battle, /reviews ───────►  api function                         ───► shop_votes, shop_reviews
  /api/shop/club/* (login code) ────►  api function ► shopClub.js           ───► shop_members, shop_points, orders
  Photo search: stays on the phone. Only the list of numbers of OUR photos is downloaded (/api/shop/looks)
  Order button ► wa.me ► WhatsApp ──►  webhook function ► processor ► AI agent ─► orders

Dashboard /shop-admin/*  ───────────►  shopAdmin.js, shopManage.js (login + "shop" permission)
Cron every 30 min  ─────────────────►  worker ► shopJobs.js (photo numbers, points, automation messages)
```

## Rules that hold everywhere
- The shop never confirms an order. It sends a request. Only the team confirms.
- Points and levels are worked out on the server from orders with the status `delivered`.
- The shop works without the new parts: every new request has a time limit and a fallback.
- Every new part has a switch in the dashboard (Online shop, Features).
