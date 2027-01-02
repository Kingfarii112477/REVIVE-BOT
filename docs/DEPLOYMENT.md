# Deployment (zero-cost stack)

| Piece | Free service | Notes |
|---|---|---|
| Database | **Supabase** (Postgres free tier) | 500 MB is plenty for tens of thousands of messages. Free projects pause after about 1 week without activity. The cron ping below prevents that. |
| App (API + dashboard) | **Render** free web service | 750 hours/month covers one always-on service. It sleeps after 15 minutes idle; the cron ping keeps it awake. |
| AI | **Google Gemini API** | The free tier has rate limits; see <https://ai.google.dev/gemini-api/docs/rate-limits>. Paid usage is cheap per chat. |
| Images | **Cloudinary** free plan | Product photos, served over HTTPS for WhatsApp. |
| Scheduler | **cron-job.org** (free) | Calls `/api/cron/run` every 10 minutes for follow-ups and keep-alive. |

## 1. Supabase database

1. Create a project at <https://supabase.com>. Pick the region closest to Pakistan (e.g. Mumbai / `ap-south-1`) and keep the database password.
2. **Project Settings → Database → Connection string → URI**, and choose **Session pooler**.
   It is IPv4-compatible, which Render needs.
   ```
   postgresql://postgres.<ref>:<PASSWORD>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres
   ```
   Put this in `DATABASE_URL`. SSL is turned on automatically for Supabase hosts.
3. You don't need to run any SQL by hand. The server applies `db/migrations/*.sql` on every start, tracked in `schema_migrations`.
   You can also paste `db/migrations/001_init.sql` into the Supabase SQL editor.
4. Row Level Security is enabled on every table with no public policies, so the `anon` key in your Supabase project can't read customer data.
   Never put `SUPABASE_SERVICE_ROLE_KEY` in frontend code (this project doesn't).

## 2. Gemini API key

<https://aistudio.google.com/app/apikey> → **Create API key** → `GEMINI_API_KEY`.
The default model is `gemini-3.5-flash-lite`. Any Gemini model with function calling works; change it with `GEMINI_MODEL` or in *Dashboard → AI configuration*.
The free plan has a daily limit per model. When it is full, waiting chats go to *Human takeover*; twice an hour the app tries again and the AI answers everyone the team has not answered yet. `GEMINI_PAID_API_KEY` (optional, a key of another project with billing) answers during that time instead; it is not used while the free limit lasts.

## 3. Cloudinary

Sign up at <https://cloudinary.com>. On the dashboard, copy **Cloud name**, **API key** and **API secret** into the three `CLOUDINARY_*` variables.

## 4. Deploy to Render

1. Push this repository to GitHub.
2. In Render, choose **New → Blueprint** and select the repo. It reads `render.yaml`.
   Or choose **New → Web Service** with these settings:
   - Build command: `npm ci && npm run build`
   - Start command: `npm start`
   - Health check path: `/api/health`
3. Fill in the variables marked *sync: false*:
   - `APP_BASE_URL`: your Render URL, e.g. `https://revive-pk-agent.onrender.com`
   - `DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` (10+ characters)
   - `GEMINI_API_KEY`
   - the WhatsApp and Cloudinary keys
   - the payment account: `PAYMENT_ACCOUNT_TITLE`, `PAYMENT_ACCOUNT_NUMBER` (and, if different from the defaults, `PAYMENT_METHOD_NAME`, `PAYMENT_BANK_NAME`, `ADVANCE_DELIVERY_CHARGE`)

   `JWT_SECRET`, `CRON_SECRET` and `WHATSAPP_VERIFY_TOKEN` are generated for you.
4. Deploy. Open the URL and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
   The admin account is created on first boot. Changing `ADMIN_PASSWORD` later does **not** change an existing account's password.
5. Configure the Meta webhook ([WHATSAPP_SETUP.md](WHATSAPP_SETUP.md)).

## Deploy to Netlify (no card needed on the Free plan)

The repo includes `netlify.toml`. The bot runs as **functions**, which use credits only while they work:

| Part | What it does | Time limit |
|---|---|---|
| `web/dist` (CDN) | The dashboard. Static, needs no function. | – |
| `whatsapp.mjs` | Webhook. Stores receipts, hands customer messages to the worker. | 60 s |
| `api.mjs` | The dashboard's API, `/privacy`, `/data-deletion`. | 60 s |
| `worker.mjs` | Background: AI answers, campaigns, the scheduled jobs, the backup. | 15 min |
| `cron.mjs`, `backup.mjs` | Start the worker every 30 minutes / once a day. | 30 s |

1. Create the project at https://app.netlify.com/start, choose GitHub, and pick this repository **and this branch**. The build settings are read from `netlify.toml`.
2. Before the first deploy, add the environment variables: `DATABASE_URL`, `JWT_SECRET`, `CRON_SECRET`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `NODE_ENV=production`, `APP_BASE_URL=https://<project>.netlify.app`, the `CLOUDINARY_*`, WhatsApp/Meta and `PAYMENT_*` values. Values are fixed at deploy time, so **redeploy after changing them**. A production build stops by itself (`netlify/check-settings.mjs`) when one that the bot cannot do without is missing or was copied as `****`; the deploy log names it.
3. Point the Meta webhook at `https://<project>.netlify.app/webhook/whatsapp`.

Good to know:
- **Database connections:** many copies of a function can run at once. With a Supabase *Session pooler* address the app switches to the *Transaction pooler* (port 6543) by itself; `DATABASE_URL` can stay as it is.
- **Answers:** copies take turns through the table `agent_queue`, so a chat never gets two answers at once. A message whose answer was cut off is answered by the next scheduled run (within 2 hours).
- **Uploads:** one request holds about 4.5 MB. The dashboard shrinks photos and sends them in parts. Videos go straight to Cloudinary.
- **Credits** ([rates](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/how-credits-work/)): 10 per hour of running time, 15 per production deploy. Preview deploys are free, so test there and deploy once.

### Moving to another Netlify account

Both installations use the same database, so nothing has to be copied, but only one may do the follow-ups:

1. Copy every environment variable. `JWT_SECRET` must be **exactly the same**: the saved WhatsApp accounts and the backups are locked with it. Change `APP_BASE_URL` (and `PUBLIC_URL`, if set) to the new address.
2. Add `ENABLE_SCHEDULER=false` in the new project, deploy, and sign in to the dashboard. Chats, products and orders must be there.
3. Change the callback URL in Meta to the new address (same verify token). Send a test message and wait for the answer.
4. Stop the old project (*Project configuration → General → Danger zone*). Then remove `ENABLE_SCHEDULER` in the new one and redeploy.

If something is wrong in step 3, put the old callback URL back: the old installation works with this database as before.

## 5. Cron keep-alive and follow-ups (Render and other hosts)

At <https://cron-job.org>, create a job:

- URL: `https://YOUR-APP/api/cron/run`
- Method: **POST**
- Header: `x-cron-secret: <your CRON_SECRET>`
- Schedule: every 10 minutes

This keeps Render awake so webhooks are answered fast. It also runs abandoned-inquiry follow-ups and keeps the Supabase project active.
The app also runs the same job on an internal timer while it's awake.

## Alternative hosts

The `Dockerfile` builds a single small image (API + dashboard). Any container host works, e.g. Koyeb free instance, Fly.io or Railway:

```bash
docker build -t revive-pk-agent .
docker run -p 3000:3000 --env-file .env revive-pk-agent
```

## Production checklist

- [ ] `NODE_ENV=production`. Required for secure cookies. Without `META_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN` the app still starts, logs a warning, and rejects all webhook traffic.
- [ ] `APP_BASE_URL` is the public HTTPS URL.
- [ ] Permanent System User token, not the 24-hour test token.
- [ ] Webhook verified and subscribed to `messages`.
- [ ] Payment account set (`PAYMENT_*` variables or *Payments & orders* in the dashboard) and checked in the live preview.
- [ ] *Dispatch WhatsApp number* set if your dispatch team should get order slips.
- [ ] Team members created with only the permissions they need (*Team & permissions*).
- [ ] Voice replies: listen to the Urdu and English samples in *Voice agent*. For many customers a day, enable Gemini billing.
- [ ] Products have accurate sizes, stock and prices, plus at least one photo each.
- [ ] Templates approved and set in *Automation* if you want follow-ups and status updates outside 24h.
- [ ] cron-job.org job created.
- [ ] Sent yourself a test order end to end, including the PKR 520 advance and its verification (see [TESTING.md](TESTING.md)).

## Backups

Supabase free projects have no automatic backups, so the app makes its own:

- **Automatic (Netlify):** `netlify/functions/backup.mjs` starts the backup daily at 21:17 UTC. An encrypted copy of the database is stored in Netlify Blobs; the last 14 days are kept. They belong to the Netlify project: download one before you delete a project. *WhatsApp accounts → Backup* shows the last one. List and fetch them with
  `npx netlify blobs:list backups` and `npx netlify blobs:get backups 2026-12-22.rvbk -O 2026-12-22.rvbk`.
- **By hand:** *WhatsApp accounts → Backup → Download now* (owner only). Do this once a month and keep the file somewhere else.

The file holds everything except photos and videos (they stay in Cloudinary) and the error log. It is encrypted with a key made from `JWT_SECRET`. **Without that value nobody can open it**, so keep a copy of `JWT_SECRET` in a password manager.

Restore into a new, empty database. The script refuses to touch a database that already has customers, orders or products:

```bash
export DATABASE_URL=...  JWT_SECRET=...   # the new database, and the JWT_SECRET of the old installation
npm run migrate
npm run restore -w server -- /path/to/2026-12-22.rvbk
```

Then set `DATABASE_URL` in Netlify to the new database and redeploy. The test `upgrade.test.js` runs exactly this and compares every table.

On other hosts, call `POST /api/cron/backup` with the `x-cron-secret` header once a day and store the answer.
