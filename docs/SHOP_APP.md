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
- A section without a pair in stock is not shown. Replaced photos and videos stay in Cloudinary (folder `shop`).

- **Opening screen:** the logo appears with a short sound for about 2 seconds while the shoes load, once per visit (`boot.js`). Phone browsers block sound until the first tap, so on a first visit it may be silent; a tap on the opening screen plays it. Customers can switch the sound off on the Help page. The sound is `sound/open.mp3`: replace the file to change it, with the main hit at 0.5 seconds.
- **Sizes:** a size saved as "UK 7.5" is shown and ordered as UK. A plain number is a EUR size.

## How it is built

| Part | Where |
|---|---|
| App (HTML, CSS, JavaScript, no build step) | `netlify/public/shop/`, served by the CDN |
| Home page | Table `shop_home` (one row; none = the standard page), `server/src/services/shopHome.js`, `/api/shop-admin` |
| Read-only catalogue | `GET /api/shop/catalog` (`server/src/services/shop.js`), cached for 60 seconds by the CDN and 30 seconds in memory |

The catalogue answer holds `products`, `terms` and `home`, so a later Android or iPhone app can use the same address and the same dashboard.

Only fields listed in `publicProduct()` and `publicTerms()` are public. Cost prices, wholesale prices per product, stock counts and payment accounts are never sent.
