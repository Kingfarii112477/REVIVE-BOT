# Five WhatsApp accounts, one business

One AI agent, one configuration, one catalogue and one stock serve up to five WhatsApp numbers. Customers, chats and orders belong to the number they came from.

| Shared by all numbers | Separate for each number |
|---|---|
| AI personality, instructions, business information, policies | Customers and their details |
| Products, photos, prices, stock | Conversations, notes, assignments |
| Automation, follow-ups, voice, payment settings | Orders and payments (they carry the number) |
| Campaigns and team | Access token, health status, templates at Meta |

## Audit: what was there before

| Area | Before | Now |
|---|---|---|
| WhatsApp client | One global client with one token from Netlify | One client per account; there is no global one left, so code cannot send without naming an account |
| Webhook | Accepted only one Phone Number ID | Routes by Phone Number ID to an account; unknown numbers are ignored and logged |
| Customers | One record per phone number | One record per phone number **and account** |
| Stock | Reserved atomically on confirmation | Same rule, plus a history of every change with order, account and person |
| Settings | Last save wins | Versions with compare and restore; two people editing the same field get a warning |
| Team | Agent / manager | Six roles, permissions, and access per account |
| Kept unchanged | | Order workflow, PKR 520 advance and its verification, exchange policy, voice, bundles, CSV and social import, themes |

Migration `008_multi_whatsapp.sql` only adds tables and columns. All existing customers, chats and orders become account 1. Nothing is deleted.

## How a message travels

1. Meta sends every message of every number to the same address, `/webhook/whatsapp`.
2. The signature is checked. A payload is accepted for an account only when it is signed by the Meta app that account uses.
3. The Phone Number ID in the message selects the account. The customer and chat are found or created **inside that account**.
4. The AI gets the shared instructions and products, and the history of this chat only.
5. The reply uses the token and Phone Number ID stored for the chat's account. The database refuses a chat or an order whose customer belongs to another account.

Accounts are processed side by side, so a slow or blocked number does not delay the others. Meta's repeated deliveries are recognised by message ID.

When a number fails (expired token, block, limit), its status changes, the team is told at most once a day, and its messages are stored as *failed*, never as sent. Status is checked every 30 minutes and on *Check*.

## Connecting a number

You need, per number: a phone number that can receive an SMS or call, the **Phone Number ID**, the **WhatsApp Business Account ID** and an **access token**. Never send a token to anyone in a chat; paste it only into the dashboard.

1. **Add the number.** Open [WhatsApp Manager](https://business.facebook.com/wa/manage/phone-numbers/) → *Phone numbers* → *Add phone number*. Give the display name and verify by SMS or call. New business portfolios may start with **two numbers**; Meta raises the limit (up to 20), usually after business verification.
2. **Decide on the app.** Easiest: use the same Meta app for all numbers. Then the webhook is already done.
3. **Create the token.** [Business settings](https://business.facebook.com/settings/system-users) → *System users* → your system user → *Assign assets*: give it the app and the WhatsApp account of the new number (full control). Then *Generate token*, choose the app, expiry **Never**, and tick `whatsapp_business_messaging` and `whatsapp_business_management`.
   A number in the same business can use the same system user; a number in another business needs a token from there.
4. **Copy the two IDs** from WhatsApp Manager → the number (Phone Number ID) and *Account settings* (WhatsApp Business Account ID).
5. **Connect.** *Dashboard → WhatsApp accounts → Connect a number*. Enter the IDs and the token. The app asks Meta whether the token works, whether the number belongs to that business account and whether the permissions are there, and subscribes the app to its messages. Only then is it saved, encrypted.
6. **Other Meta app only:** also enter that app's secret in the form. In that app set the webhook to the same address and verify token, and subscribe to `messages`.
7. **Test.** Send "Salam" from another phone. The chat must appear under this account and get an answer.
8. **Name it** (pencil icon), e.g. "Lahore". The name appears next to every chat and order.
9. **Payment method.** Add one in WhatsApp Manager for each WhatsApp Business Account.

Account 1 keeps using the Netlify variables until you enter a new token for it in the dashboard; from then on the dashboard value is used.

*Switched off:* incoming messages are stored and marked, nothing is answered. *Disconnect:* deletes the token; customers, chats and orders stay. If you put a different number into an account that already has customers, the app asks first, because their chats would continue from a number they do not know.

## Campaigns

*Dashboard → WhatsApp campaigns*

- Only templates **approved by Meta** in every chosen account. Meta approves per business account; *WhatsApp accounts → Templates → Copy to other accounts* submits a template there.
- By default only customers who agreed to offers: they wrote START, or a team member recorded how they agreed (*Customers CRM*). For *All contacts* you must write how they agreed; it is kept in the activity log.
- STOP on any number counts for all numbers.
- A person who wrote to several numbers gets the message once, from the number used last.
- The same template reaches a person at most once in 7 days, also from another campaign. Pressing *Send* twice starts it once.
- If a number fails in the middle, its recipients wait and are tried again; the others continue. A message whose result is unknown is not sent again.

This sends WhatsApp templates. It does not create or manage Facebook or Instagram ads.

## Costs and limits

Checked by web search on 22 December 2026. Meta's own pages could not be opened from the development environment, so **confirm prices in WhatsApp Manager**.

| What | Limit or cost |
|---|---|
| Replies inside 24 hours | Since 1 October 2026 Meta charges them after **1,000 free per number and month** ([SendPulse](https://sendpulse.com/blog/whatsapp-service-message-pricing), [respond.io](https://respond.io/blog/whatsapp-pricing-change-2026)). [ProPakistani](https://propakistani.pk/2026/09/15/meta-charges-pakistan-11x-more-than-india-for-whatsapp-business-messages/) reports about USD 0.015 each for Pakistan. **Every photo is one message.** The account card shows this month's count. |
| Marketing templates | Charged per delivered message, at a higher rate than replies |
| Numbers | 2 per new business portfolio, up to 20 after Meta raises it ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/whatsapp-business-accounts)) |
| New people you may write to first | Starts at 250 per day, shared by **all** numbers of a business portfolio ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits)) |
| Gemini | One key and one quota for all five numbers. When it is used up, chats go to your team |
| Netlify Free | 300 credits a month; one production deploy uses 15. When used up, the site stops until next month ([Netlify](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/credit-based-pricing-plans/)) |
| Supabase Free | 500 MB database, no backups of its own, paused after a week without activity ([Supabase](https://supabase.com/pricing)). The 30-minute job keeps it active |

Five busy numbers will probably outgrow the free tiers. Watch the reply count, Netlify credits and the Gemini quota in the first weeks.

## Security

- Tokens and app secrets are encrypted (AES-256-GCM) with a key made from `JWT_SECRET` and never sent to the browser. If `JWT_SECRET` changes, the numbers must be connected again.
- Only the owner connects, switches or disconnects numbers. These actions, team changes, campaigns, restores and backups are in the activity log.
- For a member limited to some accounts, the server answers "not found" for any chat, customer, order or lead of the others.
- Backups: see [DEPLOYMENT.md](DEPLOYMENT.md#backups).

## What the tests prove, and what they do not

`multi-accounts.test.js` and `upgrade.test.js` cover the whole list of the specification with the real application, a real PostgreSQL and a stand-in for Meta in which every number accepts only its own token. **Real delivery through numbers 2 to 5 can only be tested after they are connected** (step 7 above, for each number).

## Roadmap

| Phase | State |
|---|---|
| Audit, architecture, database, WhatsApp routing, shared AI, stock, CRM, orders, campaigns, automation, dashboard, permissions, tests | Done |
| Connecting numbers 2 to 5 | Owner: Meta IDs and tokens |
| Lifting "API access blocked" on account 1 (since 22 December 2026 Meta also refuses the status check, so replies are probably affected) | Owner: alerts of the Meta app, account status, business verification, payment method |
| Meta ads | Not built; needs an authorised Marketing API connection |
