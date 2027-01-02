# Customer shop app

A mobile-first shop at `https://<your-app>/shop`, linked to the same inventory the AI agent sells from. On a phone it can be added to the home screen.

- **Stock:** pairs that are published, for retail, in stock and have at least one photo. A change in the dashboard shows within about two minutes. A sold pair disappears.
- **Orders:** the app writes a WhatsApp message with the product ID, size, price and delivery details. The customer sends it and the AI agent runs the normal order workflow. The app itself saves no orders and no customer data on the server.
- **Terms:** the delivery charge, the price per wholesale pair, the smallest and largest lot, the token amounts and the lot description come from the dashboard settings. The WhatsApp number is *public_whatsapp_number*, or the connected number that got the newest customer message.
- **Wholesale** has no Cash on Delivery: token, selection, video, approval, bilty, remaining payment.

## Changing the shop (dashboard → Online shop)

The same login as the rest of the dashboard. A team member needs the permission *Online shop* (plus *Inventory* and *Pricing* for the products).

- **Home page:** the hero (photo or video, heading, text, two buttons) and the sections below it. The built-in sections can be moved, renamed or hidden. New sections: *Shoes* (hand-picked pairs, or by brand, size, price), *Banner* (photo or video with a button) and *Text*. *Preview* shows the change on this device only; *Save* shows it to customers within about two minutes.
- **Products:** add a pair with photos, price and size on one screen, edit pairs, and see why a pair is not in the shop.
- **Video:** a hero video plays without sound in a loop, at most 30 seconds. A banner video has sound and a play button. Every play uses the Cloudinary bandwidth.
- **Videos & channel:** the videos customers swipe through in the shop, the link of the WhatsApp channel, and the phones that may send videos.
- A section without a pair in stock is not shown. Replaced photos and videos stay in Cloudinary (folder `shop`).

- **3D shoe:** without a photo or video of your own, the hero is a 3D shoe in front of the glowing logo (`shoe.js`, plain WebGL 2, no library; about 115 kB with the mesh and pictures).
  - It turns by itself, one turn in 15 seconds. Dragging sideways turns it all the way round, dragging up or down tilts it within limits. It keeps its momentum and starts turning by itself again after 2.5 seconds. Arrow keys work too.
  - Moving the phone turns it a little. An iPhone asks for permission, only after a tap on *Move your phone to explore*. Touch works without it.
  - It only draws while it can be seen, uses fewer pixels on slower phones, and frees its memory 30 seconds after the customer leaves the home page. With "reduce motion" on it stands still until it is dragged. Phones without WebGL 2 see the photo `img/hero.webp`.
  - The mesh is traced from that one photo, a side view (`tools/hero-shoe/build.py`). The outline, seams, eyelets and colours follow the photo. The width, the other side, the top and the sole cannot be seen in it, so they follow normal shoe proportions. For an exact copy of a real pair, use a scan (GLB file) or photos from all sides.
  - The logo is `img/logo-3d.webp`, made from the official round logo without changing its shape (`tools/hero-shoe/logo.py`).
  - `/shop/?soft3d` also draws on computers without a graphics chip, for tests.
- **Opening screen:** the logo appears with a short sound for about 2 seconds while the shoes load, once per visit (`boot.js`). Phone browsers block sound until the first tap, so on a first visit it may be silent; a tap on the opening screen plays it. Customers can switch the sound off on the Help page. The sound is `sound/open.mp3`: replace the file to change it, with the main hit at 0.5 seconds.
- **Sizes:** a size saved as "UK 7.5" is shown and ordered as UK. A plain number is a EUR size.

## Videos and the WhatsApp channel

The shop has a *Videos* page (`#/videos`, one video: `#/videos/12`): one video per screen, swipe up for the next, with the pair, a share button and a WhatsApp button. The tab appears when there is at least one video; *Help* then moves to the top bar. Videos start without sound until the customer taps *Sound*.

WhatsApp has no official way to read the posts of a channel, and the public web page of a channel shows no posts. Tools that log in to WhatsApp Web by QR code can get the number banned, so they are not used. A channel video comes into the shop in one of these ways:

1. **Forward it** from a phone listed under *Videos & channel* to a connected WhatsApp number. The bot saves it, answers, and does not start a sales chat.
2. **From the phone of the bot's own number** (WhatsApp Business app with coexistence): forward it to one of the listed phones.
3. **Upload it** in the dashboard.

- A product ID in the caption links the video to that pair. Once the pair is sold, the video says so.
- The same file is not added twice. The limit is 100 MB for a WhatsApp video.
- If WhatsApp does not hand a forwarded message to the bot, the bot says so: save the video on the phone first, then send it from the gallery.
- Videos added to a pair in the inventory play in the feed too while the pair is in stock.

**Product page:** the photo grows out of the card, the details follow one after the other, photos open full screen with zoom, and the photo flies into the bag (`motion.js`, View Transitions where the browser has them). With "reduce motion" on nothing moves and no video plays by itself.

## The phone app

One link for every phone: `https://<your-app>/app/`.

- **Android:** a signed APK (Android 7 or newer), code in `android/`. It shows the live shop, so new pairs, prices and design changes appear without an app update. WhatsApp and other outside links open in their own app, sharing uses the phone's menu, and without internet it says so and opens the shop by itself once the connection is back.
- **iPhone:** an APK cannot be installed on an iPhone. In Safari, *Share → Add to Home Screen* puts the shop on the home screen, full screen and with its own icon.

- **Only in the Android app:** *Search with a photo* and review photos can use the camera without a permission (the phone's own camera app takes the picture). Customers who switch on *Messages on this phone* (saved pairs page) get at most one message in 20 hours: a saved pair got cheaper, or a new pair fits a saved search. The app asks the shop about twice a day (`POST /api/shop/news`). Nothing is stored about it on the server.

**Building.** Every push that changes `android/` starts `.github/workflows/android.yml`: build, sign, check, use the app on old and new emulators (`android/try_app.py` with the live shop, `android/try_new.py` with the shop of the commit), then put `revive-pk.apk` and `revive-pk.aab` (for the Play Store) on GitHub as a pre-release. Customers get the newest full release, so a pre-release changes nothing for them until it is made the latest release (GitHub → Releases → Edit). Steps for the Play Store: `docs/shop-upgrade/DEPLOYMENT_GUIDE.md`. The newest full release is always at `https://github.com/<owner>/<repo>/releases/latest/download/revive-pk.apk`.

**Signing key.** The repository secret `ANDROID_SIGNING_KEY` holds the password on the first line and the PKCS12 key file as base64 on the second. Without it the app is built and tested but not published. Keep a copy in a safe place: phones accept an update only when it is signed with the same key, and nobody can restore a lost one. `android/signing-cert.sha256` is the public fingerprint; a build with another key is refused.

## Discover, reviews and the club

Everything can be switched off under *Online shop → Features*. What is built and how it was tested: `docs/shop-upgrade/`.

- **Ask for a shoe, photo search, matchmaker, size help, outfits, comparing:** `#/discover`. The photo search runs on the customer's phone (`eye/`), the photo is not sent.
- **Sneaker battle:** five a day from pairs in stock, one vote per phone. Under *Battles* a battle can be hidden and votes removed.
- **Login with WhatsApp:** the customer sends a short text to the shop's number and gets a code in the chat. Then they see their own orders.
- **Reviews:** only for delivered pairs. They wait under *Reviews* until the team has read them.
- **REVIVE Club:** off until the owner sets points, levels and rewards.
- **Numbers:** counted per day, without storing who it was.

## How it is built

| Part | Where |
|---|---|
| App (HTML, CSS, JavaScript, no build step) | `netlify/public/shop/`, served by the CDN |
| Home page | Table `shop_home` (one row; none = the standard page), `server/src/services/shopHome.js`, `/api/shop-admin` |
| Video feed | Tables `shop_videos` and `shop_feed` (channel link, phones), `server/src/services/shopFeed.js`, `netlify/public/shop/feed.js` |
| Read-only catalogue | `GET /api/shop/catalog` (`server/src/services/shop.js`), cached for 60 seconds by the CDN and 30 seconds in memory. After a quiet time the CDN gives the last list at once and makes a new one behind it (`stale-while-revalidate`); the app sees the age in `at` and asks again after 9 seconds. The half-hourly job also refreshes it |

The catalogue answer holds `products`, `terms`, `home`, `feed` (videos, newest first) and `channel`, so a later Android or iPhone app can use the same address and the same dashboard.

Only fields listed in `publicProduct()` and `publicTerms()` are public. Cost prices, wholesale prices per product, stock counts and payment accounts are never sent.

## 360° view of a pair

**Make one.** Dashboard → Inventory → the pair → Photos & videos → 360° view → Make from a video. The dashboard finds one full
turn by itself. Drag the preview to check it, correct Start and End if needed, then press Save 360° view.

**Film it.** The pair stands on a turning plate, whole and in the middle, with a plain background. The phone stays still on a
stand. One full turn of 15 to 20 seconds is enough.

**What happens.**

- The browser reads the video on the device (`web/src/lib/spinVideo.js`) and puts 36 steps of the turn into one picture of
  6 × 6. Only this picture is uploaded, to the `spin` folder on Cloudinary. The video itself is not uploaded.
- `products.spin` (migration 017) holds its address and measures. A new one replaces the old picture; deleting the view or the
  product deletes the picture too.
- In the shop, `spin.js` shows a "360° view" button on that pair and a small mark on its card. The picture loads only after a
  tap. Finger, mouse and arrow keys turn it; moving a finger up or down still scrolls the page.
- Pairs without a 360° view look the same as before.
