# Deployment guide

## Shop and dashboard

The general steps are in `docs/DEPLOYMENT.md`. For this upgrade:

1. Deploy the code. At the first start the server applies `019_shop_upgrade.sql` by itself.
2. The half-hourly job makes the index for the photo search, about 60 photos in each run. Until it is done, photo search finds fewer pairs.
3. Open *Online shop → Features*. Everything free is on, the club is off.
4. Look at the shop on a phone: bag, order, login, one vote.

No new setting or key is needed. To go back, publish the earlier deploy in Netlify. The database can stay as it is.

**The club.** Set points, levels and rewards before switching it on. A reward is a code. The customer sends it with an order, the team looks it up
under *Club → Codes*, gives the discount and presses *Used*.

## The Android app

A push that changes `android/` builds both files and puts them on GitHub as a **pre-release**:

- `revive-pk.apk` to install directly,
- `revive-pk.aab` for the Play Store only. It cannot be opened on a phone.

Customers get the newest **full** release from the install page. To make a pre-release a full one: GitHub → Releases → the version → Edit →
"Set as the latest release". Do it after the shop it was made for is live.

## Google Play

What only the owner can do: a Google Play developer account (Google takes a one-time registration fee and checks the identity).

1. **Account.** Google Play Console → register → pay → verify identity. A *personal* account opened after 13 November 2023 must run a closed
   test with at least 12 testers for 14 days in a row before the app can go public. An *organisation* account does not.
2. **Create the app.** Name "REVIVE PK", language, app (not game), free.
3. **Signing key, before the first release.** *Play app signing* → use your own key → upload the key of this app. Only with the same key can people who
   installed the APK get updates from the Play Store. If Google makes a new key instead, they must remove the app and install it again.
   The key is the file the owner saved when the app was first made (also in the GitHub secret, which nobody can read back).
4. **Upload** `revive-pk.aab` under *Test and release*. Every new upload needs a higher version number; the build counts up by itself.
5. **App content.**
   - Privacy policy: `https://revive-botpk.netlify.app/privacy`
   - Account deletion: `https://revive-botpk.netlify.app/privacy#data-deletion` (in the app: My orders and Club → Delete my shop account)
   - Login needed for review: no. The shop works without one.
   - Ads: no.
   - Content rating: shopping app; customers can write reviews, which are read before they are shown and can be reported.
   - Target group: 18 and over.
6. **Data safety.** Collected: name, phone number, address (when ordering in WhatsApp), order history, reviews and photos the customer sends. Purpose: orders,
   account, customer service. Sent encrypted. Can be deleted on request. Photos for the photo search stay on the phone and are not collected.
   What people look at is counted without a person. Check the form once more against the privacy page before sending it.
7. **Store page.** Icon 512 × 512 (`netlify/public/shop/img/icon-512.png`), a picture of 1024 × 500, at least two phone screenshots, short and long text.

**Risk.** Google can refuse apps that only show a website. This app adds a photo search with the camera, background messages about saved pairs, the phone's
share menu and an offline page, but the decision is Google's.
