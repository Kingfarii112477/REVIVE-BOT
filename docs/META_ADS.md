# Meta ads command center

A part of the existing dashboard (`/ads`). It uses the same login, database, orders, purchase prices and WhatsApp
accounts. It **only reads** from Meta: there is no code that pauses, starts or changes an ad or a budget.

## Connect an ad account

1. Meta Business Settings → Accounts → Ad accounts: the ad account must be owned by, or shared with, the business of your system user.
2. Users → System users → choose the user → Assign assets → Ad accounts → switch on "View performance".
3. "Generate token" → choose the app → tick only `ads_read` (add `business_management` to also see business names).
4. Dashboard → Meta ads → Meta accounts → **+ Connect** → paste the token. Only the owner can do this.

The token is encrypted with a key made from `JWT_SECRET`, like the other Meta tokens (so do not change that variable), and is never sent back to the browser.

"Continue with Facebook" appears when `META_APP_ID`, `META_APP_SECRET` and `PUBLIC_URL` are set. Allow
`<PUBLIC_URL>/api/ads/callback` under Facebook Login → Valid OAuth Redirect URIs.

Optional variable: `META_ADS_API_VERSION` (default `v27.0`).

## Where each number comes from

| Number | Source |
| --- | --- |
| Spend, impressions, reach, clicks, chats started | Meta Marketing API, per ad and day, in the time zone of the ad account |
| Wrote to us, qualified leads, orders, revenue | This app: the ad id Meta sends with the first WhatsApp message (`referral.source_id`) |
| Gross profit | Delivered revenue − purchase price saved with each order item |
| Net profit after ads | Gross profit − ad spend |
| True net profit | The above − expenses entered under Budget & expenses |
| ROAS | Delivered revenue from ads ÷ ad spend |

- Revenue counts on the day of **delivery**. Delivery charges and wholesale payments are shown apart, never inside revenue.
- An order belongs to the last ad tapped within 30 days (change it in Ads settings, or switch to the first ad in the filter bar).
- **ORGANIC**: a new customer without an ad. **UNATTRIBUTED**: came from an ad that is in no connected account.
  **UNKNOWN**: was a customer before ads were recorded.
- What is not known is shown as "Unknown", not as 0. Orders cannot be linked to ads for days before this module was switched on.
- A currency without an exchange rate is left out of the totals, with a note, and everything calculated from spend is "Unknown" until the rate is set.
- An ad's WhatsApp number is shown only with proof: Meta's own field, a `wa.me` link, real chats, or a number set by your team.

## Charts

Own SVG, no chart library (`web/src/components/ads/charts.jsx`). Parts of a whole are 3D pies and donuts; days, comparisons and
values below zero are 3D columns and bars, because a pie cannot show them. The tilt of a 3D pie makes front slices look bigger,
so the exact value and share are always written beside it. Animations are off when the device asks for reduced motion.

## AI marketing director

Fixed rules find what stands out; Gemini only words it. Every number the AI writes is checked against the data, and a sentence
with an unknown number is removed. Customer names, phone numbers and messages are never sent. When Gemini is unavailable the
numbers and the fixed advice are still saved. Automatic reports (daily, Monday, 1st of the month) can be switched off in Ads settings.

## Limits

- The numbers are as fresh as the last sync (default every 60 minutes; "Refresh" does it now). Meta can still correct the last days, so they are fetched again.
- Reach cannot be added up over accounts, so it is shown for one account at a time.
- Alerts and budgets only inform; they never stop an ad.

## Tests

`server/test/ads.test.js` covers connecting, syncing, attribution, profit, budgets, permissions, the AI guard and exports.
