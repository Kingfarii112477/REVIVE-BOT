# WhatsApp Cloud API setup (official Meta API)

This connects your REVIVE PK WhatsApp number to the agent. It takes about 30–60 minutes the first time.
Meta renames menu items from time to time. If a label below differs, look for the closest match.

## What you need

- A Facebook account and a **Meta Business portfolio** (business.facebook.com).
- A phone number for the business that is **not** currently registered on the WhatsApp or WhatsApp Business *app*.
  To move an existing number, first delete its WhatsApp account in the app (Settings → Account → Delete account).
  Chat history on the phone is not transferred.
- The app deployed at a public HTTPS URL (see [DEPLOYMENT.md](DEPLOYMENT.md)). For local testing, use a tunnel such as `cloudflared`.

## 1. Create the Meta app

1. Go to <https://developers.facebook.com/apps> → **Create app**.
2. Choose the use case **"Connect with customers through WhatsApp"** (or type **Business** → then add the **WhatsApp** product).
3. Link it to your Business portfolio.
4. Open **WhatsApp → API Setup**. Meta gives you a free **test number**. Note these values:
   - **Phone number ID** → `WHATSAPP_PHONE_NUMBER_ID`
   - **WhatsApp Business Account ID** → `WHATSAPP_BUSINESS_ACCOUNT_ID`
5. **App settings → Basic → App secret → Show** → `META_APP_SECRET`.

> The temporary access token on the API Setup page expires after about 24 hours. Use it only for a first test, then create a permanent one (step 2).

## 2. Create a permanent access token

1. Go to <https://business.facebook.com/settings> → **Users → System users** → **Add**. Give it a name like `revive-bot` and the role **Admin**.
2. **Assign assets**:
   - **Apps** → your app → *Full control*.
   - **WhatsApp accounts** → your WABA → *Full control*.
3. **Generate new token** → select your app → expiration **Never** → permissions:
   - `whatsapp_business_messaging`
   - `whatsapp_business_management`
4. Copy the token into `WHATSAPP_ACCESS_TOKEN`. It is shown only once.

## 3. Configure the webhook

1. Choose any long random string as `WHATSAPP_VERIFY_TOKEN`. If you deploy with `render.yaml`, Render generates one; copy it from the Render dashboard.
2. Deploy, or restart the app with all the variables above.
3. In the Meta app: **WhatsApp → Configuration → Webhook → Edit**
   - **Callback URL:** `https://YOUR-APP-URL/webhook/whatsapp` (copy it from *Dashboard → WhatsApp API*)
   - **Verify token:** the same `WHATSAPP_VERIFY_TOKEN`
   - Click **Verify and save**. Meta calls your server and expects the challenge back.
4. Under **Webhook fields**, **Subscribe** to `messages`.
   This one field delivers both incoming messages and sent/delivered/read status updates.

Every webhook POST is verified with `META_APP_SECRET`. Requests with a bad signature get `401` and are ignored.

## 4. Test with the test number

1. On **API Setup**, add your personal phone under **To** as a test recipient and confirm the code.
2. In the dashboard: **WhatsApp API → Test WhatsApp connection**. It should show the number and quality rating.
3. From your phone, send "Salam" to the test number. You should get the REVIVE PK welcome message instantly.
4. Add a product with a photo in **Product inventory**, then ask: "42 size sneakers chahiye".

## 5. Go live with your real number

1. **WhatsApp → API Setup → Add phone number**. Enter the display name (`REVIVE PK`), category and number, then verify by SMS or voice.
   The display name is reviewed by Meta, usually within a day or two.
2. Update `WHATSAPP_PHONE_NUMBER_ID` to the new number's ID and restart.
3. **Add a payment method** in WhatsApp Manager (*Settings → Payment methods*). It is required for template messages.
4. Switch the app to **Live** mode (top of the app dashboard). Meta asks for a privacy-policy URL: use `https://<your-app>/privacy`. For **User data deletion**, choose "Data deletion instructions URL" and use `https://<your-app>/data-deletion`. Set `PRIVACY_CONTACT_EMAIL` to show a contact email on the page.
5. Optional but recommended: complete **Business verification** in the Business portfolio. It raises your messaging limits.

## 6. Message templates (for messages outside the 24-hour window)

WhatsApp only allows free-form messages within **24 hours** of the customer's last message. After that you must use a template
approved by Meta. The agent enforces this:

- Free-form replies are used inside the window.
- Configured templates are used outside it.
- If no template is configured, nothing is sent.

Create templates in **WhatsApp Manager → Message templates** and set their names in **Dashboard → Automation**:

| Purpose | Category | Example body | Setting |
|---|---|---|---|
| Follow-up | Marketing | `Assalam-o-Alaikum {{1}}! New A-grade pairs just arrived at REVIVE PK ♻️. Reply to see them.` | `followup_template_name` |
| Order updates | Utility | `Hi {{1}}, your REVIVE PK order {{2}} is now {{3}}.` | `order_update_template_name` |

Variables are filled in this order: customer name, order number, status label.
The dashboard can also send any approved template manually from a chat (**Send template**).

## Pricing note

Replies to customers inside the 24-hour customer-service window are free on the Cloud API. Template messages, such as marketing or
utility messages outside the window, are charged per Meta's current rate card for Pakistan. Check the latest pricing at
<https://developers.facebook.com/docs/whatsapp/pricing>.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Verify and save" fails | The app must be reachable over HTTPS. `WHATSAPP_VERIFY_TOKEN` must match exactly. On Render free, open the URL once to wake it before verifying. |
| Messages arrive, no reply | Check *Dashboard → WhatsApp API → Recent errors*. Usually the token has expired, the phone number ID is wrong, or the Gemini key is missing. |
| `131047 Re-engagement message` | Outside the 24h window: configure an approved template. |
| `131030 Recipient not in allowed list` | With the test number, add the recipient on API Setup. |
| Webhook returns 401 | `META_APP_SECRET` is wrong, or belongs to a different app. |
| Photos don't arrive | Product image URLs must be public `https://` URLs. Cloudinary uploads are. |
