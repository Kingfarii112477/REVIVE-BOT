# REVIVE UNIVERSE: master audit

Made on 2 January 2027 on commit `02393cf` (tag `before-revive-universe`). The state before the earlier shop upgrade is described in `../shop-upgrade/PROJECT_AUDIT.md`; this file adds what that upgrade changed and what was found now.

Labels: **VERIFIED** (run or looked at, with evidence in `TEST_REPORT.md`), **PARTIAL**, **UNVERIFIED** (code is there, but it needs something that only exists in real use).

## Two states
| | Live site | Working branch |
|---|---|---|
| Commit | `1113bb3` (branch `live`) | `claude/wonderful-archimedes-ie6pbk` |
| Database | migrations up to 016, and 018 | 017 (360° viewer) and 019 (shop upgrade) are **not** applied to the live database |
| Shop upgrade (login, club, reviews, battles, stylist, photo search) | no | yes |

Nothing of this branch goes live without the owner's yes.

## What works
| Area | State | Evidence |
|---|---|---|
| Automatic tests | VERIFIED, 531 of 531 | run on 2 January 2027 |
| Dashboard build | VERIFIED | `npm run build` |
| Shop: home, list, filters, product, saved pairs, bag, order text | VERIFIED | tests and pictures on phone and desktop |
| WhatsApp webhook: signature, duplicates, retries | VERIFIED with a stand-in for Meta | `webhook`, `multi-account` tests |
| AI agent: no invented prices, sizes or stock | VERIFIED with a stand-in for Gemini, and used live | tests, live chats |
| Admin login, roles, permissions | VERIFIED | `auth`, `permissions` tests |
| Migrations 001 to 019 on an empty database | VERIFIED | every test file starts that way |
| Android: shop opens, back, offline, share, WhatsApp link | VERIFIED on emulators, Android 8, 14 and 16 | GitHub Actions |
| Android: picture from the gallery, camera, messages | UNVERIFIED | see "Faults found" 2 |
| Android on a real phone | UNVERIFIED | only the owner can do this |
| WhatsApp catalogue in the phone app | UNVERIFIED | Meta was still loading it |

## Faults found in this audit
1. **AI stylist, prices in other digits or in words.** "یہ جوتا ۵۰۰۰ کا ہے", "five thousand" and "arrives tomorrow" passed the check of AI answers. Repaired, with tests.
2. **Phone test of pictures.** On a phone that has just started, the shared storage is not there for a moment; the test sent its picture too early. The test waits now. Earlier, the app itself could not read a chosen picture on Android 16 (`content://` was switched off); that was repaired in `3edf62d` and still has to pass.
3. **Login key in the browser's open storage.** See `SECURITY_AUDIT.md`, number 1. Repaired before it ever went live.

## Technical debt
- `netlify/public/shop/app.js` is one file of 66 kB. New pages go into `pages/`, which load when they are opened.
- The oldest Netlify site still runs follow-ups on the same database until the owner closes it.
- Catalogue data: 103 of 221 pairs have no material, 26 no condition notes, none has its own video. Brand names have several spellings.
- The dashboard's largest script holds most pages together (see `PERFORMANCE_REPORT.md`).

## What the specification asks for and the project cannot honestly give
| Wish | Why not | What is done instead |
|---|---|---|
| Live courier position | No courier connection exists | Only the states the team sets, and the tracking number when there is one |
| Messages to customers who have only the website | Web push needs a service that does not exist here | The Android app, and the next visit to the shop |
| Checks on a real phone | No phone is connected to this workspace | Emulators, and a list for the owner |
