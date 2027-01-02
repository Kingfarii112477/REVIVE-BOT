# Test report (2 January 2027)

## Automatic tests

The real server against a real Postgres database. Only Meta, Gemini and Cloudinary are replaced by small stand-ins on the same computer.

| Copy | Result |
|---|---|
| Working branch | 531 of 531 pass |
| Copy for the live site (the same without the 360° viewer) | 522 of 522 pass |

### The 14 critical workflows

| # | Workflow | Automatic test | Used in a browser |
|---|---|---|---|
| 1 | Browse products | `shop.test.js`, `shop-app.test.js` | yes |
| 2 | Filter products | `shop-brain.test.js` "colour, type, several sizes, offers, price range" | yes |
| 3 | View details | `shop.test.js` | yes |
| 4 | Select a size | `shop-brain.test.js` "sizes with thirds" | yes |
| 5 | Wishlist | `shop-brain.test.js` "news about what a customer saved" | yes |
| 6 | Add to bag | `shop-upgrade.test.js` "the bag is checked before WhatsApp opens" | yes |
| 7 | Change the quantity | the same, "the same pair twice counts together" | yes |
| 8 | Submit an order | the same, "it reserves nothing and makes no order"; the order itself: `orderflow.test.js` | yes, up to the WhatsApp text |
| 9 | WhatsApp order | `shop-app.test.js` "the order message has the product ID, size and price the AI agent needs" | the text was read; the sending was not done on a real phone |
| 10 | AI search | `shop-smart.test.js` "AI stylist" | yes, with a stand-in for Gemini |
| 11 | From a video to the product | `shop.test.js` "videos of pairs in stock are in the feed by themselves" | yes |
| 12 | Admin rights | `shop-upgrade.test.js`, `shop-club.test.js`, `team.test.js` | yes |
| 13 | Send a review | `shop-club.test.js` "reviews" | yes: photo, permission, approval, shown in the shop |
| 14 | Work out rewards | `shop-club.test.js` "points" | yes: reward taken, code marked as used, points changed |

## In the browser

Phone size (Pixel 7), a small phone (320 px) with "reduce motion" on, and a computer screen. The content security policy of the live site was on.
No page errors. Without internet every new page says so and offers *Try again*.

Found and repaired while testing:

- Points of old orders came back after deleting the account and joining again.
- "44 2/3" was torn into two sizes.
- On a small phone the chat button covered *Show pairs*, and lowered prices broke into two lines.
- In the dashboard a figure could stay on the old number when it changed while it was still counting.
- Browser parts of Android from before 2022 could not load the shop's data.
- Reviews had no rules to accept, which Google Play asks for.

## The Android app

The phone tests of this version are still running on GitHub (workflow "Android app").

## Not tested, because it needs the real thing

- Login code and order from a real customer phone on the live number.
- AI answers of the stylist with live customers and the shared free Gemini quota.
- The Play Store itself.
- iPhone: only the browser version, and only in a simulated size.
