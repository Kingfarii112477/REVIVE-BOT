# Social media import (Facebook + Instagram)

Connect your Facebook Page and the Instagram account linked to it. The photos and videos of each new post are saved to the product media library, and the AI turns the post into a **draft product**. You check the draft, add what's missing and publish it. Customers and the WhatsApp AI never see drafts.

Only the official Meta Graph API is used. Nothing is scraped and no password is stored.

## What happens to a post

1. **Every 30 minutes** (the cron job), or when you press **Sync now**, new posts are fetched. On the first connection this includes posts from the last 30 days.
2. A few posts are processed in each run, oldest first, so the Gemini free-tier limit is respected. The rest wait for the next run.
3. For each post:
   - **The same post on Facebook and Instagram** (same caption, within 3 hours) becomes **one** draft. The second copy is marked "same as another post".
   - The photos are downloaded at their largest size and sent to the AI photo analyzer, together with the caption. For a reel or video, its cover picture is used.
   - **No shoes found** (shop timings, a cat, a text post): the post is **skipped**. You can press *Try again* on it.
   - **Shoes found:** a draft product is made with the AI's title, brand, model, category, colour, condition notes, description, selling points, tags and marketing copy. Photos are saved with Cloudinary. Videos (up to 3) are saved as product videos, and Cloudinary downloads them itself.
4. **Price and size are never guessed from photos.** They are read only from the caption, when it says something like `Price 6,500`, `Rs 5,500/-`, `قیمت ۶۵۰۰`, `Size 42`, `UK 7, 7.5 & 8`. The draft shows which of the two came from the caption so you can check them. Quantity starts at 1.
5. A post that fails (for example, Meta or Gemini is down) is tried up to 4 times, then marked *failed*.

## Publishing a draft

**Inventory → 📲 Social drafts** lists the drafts. Open one, check it and press **✓ Save & publish**.

A draft is published only when it has a price, at least one size, a quantity above 0 and at least one photo. Otherwise the server answers with what is missing. A draft can't be made live any other way (not by the Published switch, not by bulk edit).

## Setting it up

You need the same Meta app that runs WhatsApp, and admin access to your Facebook Page. Instagram must be a **Business** or **Creator** account that is linked to the Page.

1. **Meta app → Add product → Facebook Login for Business** (or Facebook Login).
2. **Facebook Login → Settings → Valid OAuth Redirect URIs**: add the address shown on the dashboard's *Social media import* page:
   `https://<your-site>/api/social/callback`
3. **App settings → Basic → App ID**: add it in Netlify as `META_APP_ID`, then redeploy. `META_APP_SECRET` is already set for WhatsApp.
4. **App Review → Permissions**: the import asks for `pages_show_list`, `pages_read_engagement`, `pages_read_user_content`, `instagram_basic` and `business_management`. People with a role on the app (you, as its admin) can use them without App Review. That is enough here, because only you connect your own Page.
5. On the dashboard, open **Social media import → Connect Facebook & Instagram**, sign in to Facebook and allow access to your Page and its Instagram account.

If you manage several Pages, all of them are listed but they start **paused**: turn on *Importing* for the Page you want.

## Security

- The Page access token is stored **encrypted** (AES-256-GCM, with a key derived from `JWT_SECRET`). The API never returns it.
- Every Graph API call carries an `appsecret_proof`, so the token is useless without the app secret.
- The connection link is signed and tied to the signed-in team member. It expires after 15 minutes.
- Only team members with the **inventory** permission can connect accounts, sync or publish.
- **Disconnect** deletes the token and the post records. Drafts and saved photos stay.

## Limits

- **TikTok** isn't included. TikTok's official API doesn't let apps download the video file, and it needs a separate developer app review.
- **Instagram Stories** aren't imported. Posts, carousels and reels are.
- **Cost:** each imported shoe post uses one Gemini request. A post with no photos uses none. Cloudinary storage counts against your Cloudinary plan.
- If Meta asks you to log in again, or you change your Facebook password, the token can stop working. The account then shows the error. Press *Connect again*.
