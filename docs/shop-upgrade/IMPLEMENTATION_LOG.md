# Implementation log

Checkpoint before the work: git tag `before-shop-upgrade` (commit fe9624e). Labels:

- **VERIFIED**: implemented, covered by automatic tests and used in a real browser or phone emulator.
- **NOT FULLY VERIFIED**: implemented, but one part can only be proved in real use.
- **PARTIAL**, **NOT IMPLEMENTED**, **BLOCKED**: as the words say, with the reason.

## Milestone 1: shopping engine

| Part | State |
|---|---|
| Filters: type, colour, several sizes, brand, price range, men/women, lowered price. Saved in the address, so a link keeps them | VERIFIED |
| Sizes with thirds ("44 2/3") stay one size. Five live pairs are repaired by the migration | VERIFIED |
| Recently viewed, similar pairs, "popular" from real counts (empty until there are enough) | VERIFIED |
| Bag and order are checked on the server before WhatsApp opens: sold, other price, other size | VERIFIED |
| The order page says "Press send in WhatsApp" and "Not confirmed yet" | VERIFIED |
| Earlier price only when the pair really cost more for a week or longer | VERIFIED |
| Counting of views, searches, bag and order clicks, without storing who | VERIFIED |

## Milestone 2: videos and story

| Part | State |
|---|---|
| Size, save and bag inside the video feed. Feeds: all, in stock, for you, by type | VERIFIED |
| Story mode: the photos and real facts of a pair, one after the other | VERIFIED |
| Number of views or likes on videos | NOT IMPLEMENTED on purpose: there are no real public numbers to show |
| Shopping from the 20 videos that are in the feed now | PARTIAL: these videos have no linked pair yet. Link them in *Online shop → Videos & channel* |

## Milestone 3: stylist, comparison, alerts

| Part | State |
|---|---|
| Ask for a shoe in English, Urdu, Roman Urdu. Rules answer first, Gemini only for what they cannot read, with a daily limit | VERIFIED with a stand-in for Gemini; NOT FULLY VERIFIED with live customers |
| An invented price, discount, delivery time or pair never reaches the customer | VERIFIED |
| Comparing pairs, size help (no promise that it fits), outfits (clothes are never offered for sale) | VERIFIED |
| Saved pairs and searches with news about price, sale and new pairs | VERIFIED |
| Messages on the phone (Android app only), at most one in 20 hours | See TEST_REPORT.md |

## Milestone 4: photo search and matchmaker

| Part | State |
|---|---|
| Photo search runs on the customer's phone. The photo is never sent. No invented percentages | VERIFIED |
| Five questions, pairs that fit, with what fits and what does not | VERIFIED |

Limit: it compares shape and colours. It finds the same or a similar looking pair, it does not read the model name.

## Milestone 5: battles and reviews

| Part | State |
|---|---|
| Five battles a day from pairs in stock, one vote per phone, result after voting, yesterday, ranking from ten votes on | VERIFIED |
| Protection: votes from one connection stop counting after a limit. The team can hide a battle and remove votes | VERIFIED |
| Reviews only for a delivered pair, photo with permission, rules to accept, read by the team first, report button | VERIFIED |
| Public discussions about a product | NOT IMPLEMENTED: almost every pair exists once. Questions go to WhatsApp, where they are answered |

## Milestone 6: login and REVIVE Club

| Part | State |
|---|---|
| Login with a code in the official WhatsApp chat, free of charge | VERIFIED with a stand-in for WhatsApp; NOT FULLY VERIFIED on the real number |
| Own orders with their real step and tracking number | VERIFIED |
| Points only for delivered orders, taken back when a pair comes back, end after a time, levels, rewards, invitations | VERIFIED |
| The club for customers | Switched off until the owner sets the values and rewards, because it costs money |

## Milestone 7: dashboard and automation

| Part | State |
|---|---|
| Tabs Numbers, Reviews, Battles, Club, Features | VERIFIED |
| Signed messages to other tools such as n8n (`order.created`, stock, price and more) | VERIFIED with a stand-in; optional, the shop does not need it |
| Paid text messages, e-mail campaigns | NOT IMPLEMENTED: they cost money |

## Milestone 8: app

| Part | State |
|---|---|
| Signed APK and signed AAB with the same key, built and checked on GitHub | See TEST_REPORT.md |
| Photo and camera in the app without asking for permissions | See TEST_REPORT.md |
| Play Store release | BLOCKED: needs the owner's developer account, see DEPLOYMENT_GUIDE.md |

## Database

`db/migrations/019_shop_upgrade.sql` only adds tables, and repairs five torn sizes. Older versions of the site keep working on the same database.
Going back to the earlier version needs no change in the database.

## Kept as it was

WhatsApp agent, order workflow, payments, inventory, prices, ads, autopilot, catalogue for Meta, the 3D hero shoe, every old address of the shop.
