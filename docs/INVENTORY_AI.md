# Inventory, AI photo analysis, marketing agent and videos

Everything here is in the dashboard menu under **Inventory** and **AI studio**.

## Retail, wholesale or both

Every product is **Retail**, **Wholesale** or **Both**:

| Setting | Who the WhatsApp AI offers it to | Price shown |
|---|---|---|
| Retail | Everyone | Retail price |
| Wholesale | Wholesale buyers only | Wholesale price per pair and minimum quantity |
| Both | Everyone | Retail price to customers, wholesale price to wholesale buyers |

The cost (purchase) price is private. It is never sent to the AI, customers or marketing posts.

## Bulk CSV import

**Inventory → Bulk CSV import**

1. Download a template (Retail, Wholesale or Both), or export your current inventory to edit it.
2. Choose **Import products as** (used when a row has no `sales_category`).
3. Choose what happens to SKUs that already exist:
   - **Skip** never touches them.
   - **Update** changes only the cells you filled in.
4. Pick the file. Check the column mapping, then **Check rows**.
5. Review the preview: new, update, skipped, errors and warnings. Fix rows in place or remove them.
6. **Import**. Rows are saved in batches of 100 with a progress bar. At the end, download the error report for any rows that failed.

Limits:
- Up to 20,000 rows per file. Rows are checked in chunks of 500.
- Each row is its own savepoint, so one bad row never blocks the others.

Columns:
- Only `product_name` is required. Without a `sku`, an ID like `RV-1001` is created.
- `product_id` / `sku`, `product_name`, `brand`, `model`, `category`, `shoe_type`.
- `size`: separate with `|` or give a range like `40-44`. Plain numbers from 34 are EUR; write `UK 7.5`, `US 9` or `26 cm` for the others.
- `color`, `material`, `gender`, `condition`, `grade`, `origin`.
- Prices: `purchase_price`, `selling_price`, `wholesale_price`, `wholesale_min_qty`. They accept `Rs 6,500`.
- Stock: `available_quantity`, `low_stock_threshold`.
- Text: `product_description`, `selling_points` (separate with `|`), `tags`.
- Media: `product_images` (https links, separated with `|`), `video_url`.
- `sales_category` (Retail, Wholesale or Both) and `active`.

Common header names (`Product Name`, `Price`, `Qty`, `Images` …) are recognised automatically.

## AI image analyzer

**AI studio → AI image analyzer**, or **Analyse photos with AI** in a product.

- Gemini looks at 1-6 photos and drafts:
  - title, description, short WhatsApp text and marketing text;
  - selling points and retail/wholesale copy;
  - tags and SEO keywords.
- It reports brand and model with a confidence level and the evidence, plus colours, a guess at the material, style, condition and visible defects.
- Rules it follows:
  - It never claims authenticity or origin.
  - It never reads size, price or stock from photos.
  - Brand/model are only pre-filled when the AI is fairly sure, and material only when it is very sure.
  - Uncertain points are listed for you to check.
- Nothing is saved until you press **Save**. From the analyzer, new products are saved **hidden** unless you switch on "Publish now".

## Studio photos

Dashboard → **Studio photos** (`web/src/pages/Studio.jsx`): up to 100 phone photos become 1536 × 1920 (4:5) pictures in a dark studio: one spotlight on the shoes, which stand on a floor and throw a shadow made from their own outline.

- **The shoe is the photo.** A cut-out model finds the shoe; its pixels are only moved, turned and resized on a drawn background with a shadow. A picture-making AI is used only when the owner asks for it on a photo (below).
- **Put right without AI pictures** (`lib/studio/arrange.js`): sideways and upside-down photos are turned, a crooked shoe is made level (side, front and back views, up to 9°), two shoes far apart come closer, and all photos of a pair show the shoes about equally large. **Turn** and **As I took it** in the comparison change that by hand.
- **Close look.** `POST /api/ai/studio/check` (8 photos at a time, three Gemini requests) reports loose laces, a folded tongue, loose dirt, a tag, paper, a hand or a fallen shoe, and which way up the photo is. Two models are asked that, and a photo is only turned when both agree; otherwise the owner is asked to look. When the daily limit is used up the photos go on unchecked and the page says so.
- **Fix with AI** (`services/studioFix.js`, `lib/studio/edit.js`): Google's Nano Banana 2.1 through the shop's Cloudinary account ties laces, pulls up the tongue, or removes a tag, paper or a hand. Only the places that changed are taken from its picture; when more than 15% changed the picture is refused. The owner compares both and says yes. Dirt, stains and wear are never sent to be removed. About 5 Cloudinary image credits per photo; the free plan showed 50 credits per period. When they are used up nothing is charged and the page says so.
- **In the browser.** The model (`netlify/public/cutout/`, 47 MB, IS-Net, Apache 2.0) is loaded once and kept in the browser. The photos are not uploaded for this step, and it costs nothing. The page must stay open.
- **Dark photos are looked at twice**, as they are and brightened, because black soles disappear on a black cloth. Where the two looks differ the photo is marked *Check*, as it is when the shoe touches the edge or is very small.
- **Left and right in one photo** (`lib/studio/pair.js`, a switch on the page, on by default): when a pair has exactly two photos of the same view with one shoe each, they become one picture. Soles and views from above are turned upright (the broad end is the front) and stand side by side with the arches in the middle; side views stand one behind the other. Equally large, never mirrored, no pixel of the shoes changed. The same shoe twice is refused (soles, tops, fronts, backs: compared with the mirror picture; sides: the toes must point different ways). One shoe photographed from its outer and its inner side cannot be told from a pair: the owner looks. In the photo: swap, turn over, take apart, or join two photos by hand.
- **Taking the photos in** (`lib/studio/take.js`): every chosen photo is copied at once, before any work on it. Android lets a page read a chosen file only for a while, so with many photos the later ones were lost before their turn. A photo the phone does not give is asked for three times, then can be chosen again.
- **HEIC** (`lib/studio/heic.js`): photos the browser cannot open itself are read on the phone with libheif (npm `libheif-js`, LGPL-3.0, 0.5 MB, loaded only when needed), upright and in their real colours, including Display P3. About a second more per photo on a computer.
- **Logo** (`lib/studio/logo.js`): the shop's own artwork (`assets/studio-logo.webp`) is laid on when a photo leaves the page (download, draft), 11% of the width, same place on all. AI pictures are made and compared without it.
- **Seven views** (`lib/studio/views.js`): outsole, low front, heel, left side, right side, from above, close-up. Left and right come from the way the toes point. A view without a real photo is named, never made. Files in the download are numbered in this order.
- **Google Flow** (`lib/studio/flow.js`): Flow has no API, so the owner carries the photo and the prepared wording there and brings the picture back. `POST /api/ai/studio/compare` (one Gemini request) names what changed on the shoes; the owner decides. A photo already in a draft is exchanged there too.
- **Speed:** all processor cores are used when the browser allows it (`Cross-Origin-Embedder-Policy` on `/studio` and `/assets`). Safari uses one core and is slower.

Then, when the switch is on:

1. `POST /api/ai/studio/groups` sends small copies of all photos to Gemini in one request; it sorts them into pairs, names the angle and reports a hand, a single shoe or a blurry photo.
2. For each pair the AI is sure about, `POST /api/ai/studio/draft` writes the listing (one request per pair) and the photos are saved with their angle, the best one first. Unsure pairs, and pairs with something to put right, wait for **Make draft**.
3. The result is a **draft**: not live, no price, no size. The owner fills them in and publishes. The same photos never make a second draft.

## Marketing agent

**AI studio → Marketing agent**

- **Options:**
  - Platforms: Facebook, Instagram, WhatsApp.
  - Content: posts, launches, retail and wholesale ads, engagement posts, campaigns, video scripts, descriptions and engagement questions.
  - Languages: English, Urdu, Roman Urdu.
  - Styles: Professional, Premium, Catchy, Emotional, Sales focused, Interactive, Wholesale focused, Retail focused.
- **Only real stock:**
  - Only published, in-stock products can be picked. Wholesale ads only list wholesale stock.
  - Prices and quantities come from the database.
  - If a draft mentions a price or "only N left" that does not match the inventory, it is flagged.
- **Actions:** edit, copy, download (.txt), save, regenerate.
- **Saved content** warns you when a product in a saved post has since sold out or been archived.
- Posts include a `wa.me` order link. It uses the business number from WhatsApp, or the **public_whatsapp_number** you save on the page.
- The agent writes content only. Posting to Facebook or Instagram is done by you.

## Product videos

In a product, open **Photos & videos → Upload video** (MP4, MOV, WebM, 3GP, M4V, AVI or MKV, up to 1 GB).

- The video goes straight from your phone to Cloudinary using a short-lived signature, so the Cloudinary secret never reaches the browser.
- Cloudinary's free plan refuses files over 100 MB. A bigger video is made smaller in the browser first (`web/src/lib/shrinkVideo.js`): cut to the first 90 seconds and, when still too big, scaled to 720p. Keep the page open meanwhile. AVI files over 100 MB cannot be converted.
- WhatsApp customers get an MP4 copy (H.264/AAC, up to 90 seconds, 720p). When a customer asks for a video, the AI sends it with the `send_product_video` tool.
- You can also paste an https MP4 link.

**Media library** shows every photo and video, with previews, delete and a shortcut to products without photos.

## Needs

| Feature | Needs |
|---|---|
| AI analyzer, marketing agent, WhatsApp AI | `GEMINI_API_KEY` (and `GEMINI_MODEL`) |
| Photo and video uploads, WhatsApp-ready media | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` |
| Everything else (CSV, bulk actions, filters) | Only the database |

## Sorting and sharing

- **Sort** (Inventory page): last changed, newest or oldest, size, price, name or brand. It covers the whole stock and works together with the filters and the export. Pairs in EUR, UK and US sizes are put in one order with the size chart; pairs without the value come last. The Wholesale tab sorts by wholesale price.
- **Share** (button on every product): text with name, size, retail price, condition, description and shop link, plus up to 10 photos. On a phone it opens the phone's own share menu (WhatsApp, Instagram, Facebook, …) and also copies the text, because some apps take only the photos. Browsers that cannot share files offer copying the text, downloading the photos and a text-only WhatsApp link. Wholesale and purchase prices are never included.
