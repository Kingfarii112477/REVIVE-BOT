# Social autopilot (Facebook Page + Instagram)

Plans, writes and publishes posts, answers simple comments and writes a daily report. Dashboard: **AI studio → Social autopilot**. It is **off** until the owner switches it on. After that, routine posts go out without asking.

Only the official Meta Graph API is used.

## A day (Pakistan time, changeable in Settings)

| Time | What happens |
|---|---|
| 9:00 | The posts of the day are planned: which pairs, and the text. They can be changed or cancelled in the calendar |
| 11:00 | Product post: one pair, up to 5 real photos |
| 17:00 | A or B question: two pairs |
| 20:00 | Reel, when there is a video that was not posted before. Otherwise a collection of up to 4 pairs |
| 22:00 | Report: posts, comments, followers, best post, what works |
| every 30 minutes | Due posts are published, new comments collected and answered |

The job runs every 30 minutes, so a post can go out up to half an hour later than its time. The times are starting points, not proven best times.

## Who writes what

- **The AI writes only the lines above the facts.** It never learns the price, the size or the stock. A text with a number, a price, a discount, "new", "original", delivery, a guarantee, hurry, a link or another brand is refused. After two refused texts, or when the AI does not answer, a fixed sentence is used.
- **Name, size, price, condition and product ID come from the inventory** at the moment the post goes out. A pair that was sold since the morning is replaced by another one.
- **Pictures are the real product photos**, resized by Cloudinary with a strip for price and size. The shoe itself is never changed.
- Which pair is next: pairs that were not shown for 30 days, brands that got more reactions (from 6 measured posts on), then the newest.

## Comments

| Comment | Answer |
|---|---|
| Price, size, availability, condition, order | From the inventory. A sold pair is called sold |
| Delivery, wholesale | Asks to message on WhatsApp. No promise |
| Praise | Thank you |
| Complaint, return, refund, "is it original?", anything unclear | **No automatic answer.** It waits in *Comments* and the owner gets a notification |
| Links, tagged friends | Ignored |

Answers are fixed sentences in Roman Urdu, Urdu or English. The AI only sorts comments that the rules do not understand. One person gets at most 3 automatic answers under a post. Comments from before the switch was turned on are not answered late.

**Private messages (Messenger, Instagram DM) are not included.** Meta requires app review for them.

## When something goes wrong

- A temporary problem (Meta down, a limit): tried again after 30 minutes, 4 times in total.
- Before every further try the platform is asked whether the post is already there, so a lost answer does not become a second post.
- A missing permission or a refused picture: marked as failed at once. The owner gets one notification and can press *Try again*. This is refused when the price changed or the pair was sold.
- After a pause, posts more than 3 hours late are cancelled, not sent all at once.
- The import (*Social media import*) recognises the autopilot's own posts and makes no draft products from them.

## Setting it up

The import and the autopilot use the same Meta app and `META_APP_ID`. See [Social media import](SOCIAL_IMPORT.md#setting-it-up).

1. **Facebook Login → Settings → Valid OAuth Redirect URIs**: `https://<your-site>/api/social/callback`
2. Add these permissions to the app, or Facebook shows "Invalid Scopes": `pages_manage_posts`, `pages_manage_engagement`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_insights` (besides those of the import).
3. Dashboard → **Social autopilot → Settings → Connect Facebook and Instagram**. Allow everything and choose the Page. The Instagram account must be a professional one that belongs to the Page.
4. Make one post in **AI studio** first and look at it on Facebook and Instagram.
5. Switch on **Post automatically**, and **Answer automatically** when wanted.

People with a role on the Meta app can use these permissions for their own Page. For comments of people without such a role, Meta may ask for *Advanced Access* (App Review and business verification). The dashboard shows Meta's own error if it does.

No new environment variables. Database: migration `018_social_autopilot.sql`, applied automatically at the start.

## Known limits

- Facebook gives no reach for a post here, so it is shown as *unknown*. Instagram does.
- One post uses one Gemini request (two if the first text is refused), and unclear comments one per run. The free limit is shared with the WhatsApp agent.
- Instagram takes no links in a caption, so it shows the WhatsApp number instead.
- Tested against a stand-in for Meta (`server/test/autopilot.test.js`), not yet with a real Page. The Facebook video upload in particular should be tried once by hand.
