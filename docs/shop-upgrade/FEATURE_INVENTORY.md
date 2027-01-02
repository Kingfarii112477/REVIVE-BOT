# Feature inventory

The state before the upgrade, and after it on the working branch. Details and labels: `IMPLEMENTATION_LOG.md`.

| Feature | Before, 2 January 2027 | After |
|---|---|---|
| Home page with hero, sections, editor in the dashboard | Fully functional | Unchanged |
| Product list, search, filter by brand, size, price, men/women, sort | Fully functional | Unchanged |
| Product page with photos, zoom, size, WhatsApp order | Fully functional | Unchanged |
| Product video on the product page | Functional, but no pair has a video yet | Unchanged |
| 360° viewer | Built, not live (the owner declined) | Unchanged |
| Bag, wishlist, order text to WhatsApp | Fully functional; prices and stock were not checked at the moment of ordering | Prices, sizes and stock are checked by the server before WhatsApp opens |
| Video feed with linked pair | Fully functional; no size choice or bag button inside the video | Size, save and bag inside the video |
| Wholesale page | Fully functional | Unchanged |
| AI sales agent in WhatsApp, voice notes, order workflow | Fully functional | Unchanged |
| Dashboard: products, orders, customers, ads, autopilot | Fully functional | Unchanged |
| Shop analytics | Missing | Counted per day, shown in the dashboard |
| Colour, type and multi-size filters, recently viewed, similar pairs | Missing | Done |
| AI stylist in the shop, comparison, matchmaker, photo search | Missing | Done |
| Size assistant, outfit ideas, story mode | Missing (a size chart exists on the server) | Done |
| Battles, reviews, club and points | Missing | Done. The club is off until the owner sets its values |
| Customer login, order tracking in the shop | Missing | Done, with a code in the WhatsApp chat |
| Alerts for new pairs, price changes, sold pairs | Missing | Saved pairs page; messages in the Android app |
| Automation webhooks | Missing | Done, optional |
| Signed APK | Functional (GitHub Actions) | With camera, photos and messages |
| AAB for Google Play | Missing | Signed, built with every APK |
