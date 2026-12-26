import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';
import { hasPermission, requireOwner, requirePermission } from '../middleware/permissions.js';
import {
  canUseAccount, getAccount, listAccounts, publicAccount, removeCredentials, renameAccount, requestAccounts,
} from '../services/accounts.js';
import { checkAccount, checkAllAccounts, connectAccount, registerNumber } from '../services/accountHealth.js';
import { audit } from '../services/audit.js';
import { many, one } from '../db/pool.js';
import {
  changeCampaign, copyTemplate, deleteCampaign, getCampaign, launchCampaign, listCampaigns, listCampaignTemplates, listRecipients,
  planAudience, runCampaigns, saveCampaign,
} from '../services/campaigns.js';
import { inBackground } from '../lib/runtime.js';
import { logger } from '../lib/logger.js';

const idOf = (v, max = Infinity) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new HttpError(404, 'Not found');
  return n;
};
const digits = (label) => z.string().trim().regex(/^[0-9]{5,30}$/, `${label} contains only digits`);

// ---------------------------------------------------------------- WhatsApp accounts
export const accountsRouter = express.Router();
accountsRouter.use(requireAuth);

/** For the account switcher and badges: every signed-in member, only their accounts, never credentials. */
accountsRouter.get('/', asyncHandler(async (req, res) => {
  const details = hasPermission(req.admin, 'ai_settings');
  const list = (await listAccounts({ fresh: details })).filter((a) => canUseAccount(req.admin, a.id));
  // Meta bills replies inside the 24-hour window after a free monthly number per phone number (since October 2026).
  // Our own count, as an estimate: every photo is a message too; replies typed in the phone app are not API messages.
  const used = details ? Object.fromEntries((await many(
    `select c.account_id as id, count(*)::int as n from messages m join conversations c on c.id = m.conversation_id
      where m.direction = 'outbound' and m.type <> 'template' and m.status in ('sent', 'delivered', 'read')
        and coalesce(m.metadata->>'source', '') <> 'whatsapp_business_app' and m.created_at >= date_trunc('month', now()) group by 1`)).map((r) => [r.id, r.n])) : {};
  res.json({
    accounts: list.map((a) => ({ ...publicAccount(a, { credentials: details }), ...(details ? { replies_this_month: used[a.id] || 0 } : {}) })),
    ...(details ? { webhook: { url: `${config.appBaseUrl}/webhook/whatsapp`, verify_token_set: Boolean(config.whatsapp.verifyToken), app_secret_set: Boolean(config.whatsapp.appSecret) } } : {}),
  });
}));

const ownAccount = asyncHandler(async (req, _res, next) => {
  if (!canUseAccount(req.admin, idOf(req.params.id, 5))) throw new HttpError(404, 'Not found');
  next();
});
const metaLimiter = rateLimit({ windowMs: 60_000, limit: config.metaCheckRateLimit, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many checks, please wait a minute' } });

accountsRouter.post('/check', metaLimiter, requirePermission('ai_settings'), asyncHandler(async (_req, res) => res.json({ results: await checkAllAccounts() })));
accountsRouter.post('/:id/check', metaLimiter, requirePermission('ai_settings'), ownAccount, asyncHandler(async (req, res) => res.json(await checkAccount(idOf(req.params.id, 5)))));
accountsRouter.get('/:id/templates', requirePermission('ai_settings', 'marketing', 'customers'), ownAccount, asyncHandler(async (req, res) => {
  const { templates, problems } = await listCampaignTemplates([idOf(req.params.id, 5)]);
  const id = idOf(req.params.id, 5);
  res.json({ ok: !problems.length, error: problems[0]?.error || null, templates: templates.map(({ accounts, ...t }) => ({ ...t, status: accounts[id] })) });
}));

accountsRouter.patch('/:id', requireOwner, asyncHandler(async (req, res) => {
  const id = idOf(req.params.id, 5);
  const body = z.object({ name: z.string().trim().min(1).max(60).optional(), enabled: z.boolean().optional() }).strict().parse(req.body);
  const a = await renameAccount(id, body);
  await audit(req.admin, body.enabled === undefined ? 'whatsapp_account_renamed' : body.enabled ? 'whatsapp_account_switched_on' : 'whatsapp_account_switched_off', { accountId: id, detail: body });
  res.json(publicAccount(a));
}));

/** Connect a number. The token goes to Meta for checking and into the database encrypted; it never comes back out. */
accountsRouter.post('/:id/connect', metaLimiter, requireOwner, asyncHandler(async (req, res) => {
  const id = idOf(req.params.id, 5);
  const body = z.object({
    access_token: z.string().trim().min(20, 'The access token is too short').max(1000).regex(/^\S+$/, 'The access token must not contain spaces'),
    phone_number_id: digits('Phone Number ID'),
    waba_id: digits('WhatsApp Business Account ID'),
    app_secret: z.string().trim().regex(/^[0-9a-f]{32}$/i, 'The app secret has 32 characters (0-9, a-f)').optional().or(z.literal('')),
    confirm_number_change: z.boolean().default(false),
  }).strict().parse(req.body);
  const current = await getAccount(id);
  if (current.phone_number_id !== body.phone_number_id && !body.confirm_number_change) {
    const used = await one('select count(*)::int as n from customers where account_id = $1', [id]);
    // Old customers of this slot wrote to another number: replies to them would come from a number they do not know.
    if (used.n) throw new HttpError(428, `${current.name} already has ${used.n} customer(s) from another number. If you continue, their chats are answered from the new number. Normally use an empty account for a new number.`);
  }
  const { account, warnings } = await connectAccount(id, {
    token: body.access_token, phoneNumberId: body.phone_number_id, wabaId: body.waba_id, appSecret: body.app_secret || null, adminId: req.admin.id,
  });
  await audit(req.admin, 'whatsapp_account_connected', { accountId: id, detail: { phone: account.display_phone, phone_number_id: account.phone_number_id, waba_id: account.waba_id } });
  res.json({ account: publicAccount(account), warnings });
}));
accountsRouter.post('/:id/register', metaLimiter, requireOwner, asyncHandler(async (req, res) => {
  const id = idOf(req.params.id, 5);
  const { pin } = z.object({ pin: z.string().regex(/^[0-9]{6}$/, 'The PIN has 6 digits') }).parse(req.body);
  const result = await registerNumber(id, pin);
  await audit(req.admin, 'whatsapp_number_registered', { accountId: id });
  res.json(result);
}));
accountsRouter.post('/:id/disconnect', requireOwner, asyncHandler(async (req, res) => {
  const id = idOf(req.params.id, 5);
  const before = await getAccount(id);
  if (before.source === 'environment') throw new HttpError(409, 'This number uses the environment variables in Netlify. Switch it off here, or remove WHATSAPP_ACCESS_TOKEN there.');
  const a = await removeCredentials(id);
  await audit(req.admin, 'whatsapp_account_disconnected', { accountId: id, detail: { phone: before.display_phone } });
  res.json(publicAccount(a));
}));

// ---------------------------------------------------------------- campaigns
export const campaignsRouter = express.Router();
campaignsRouter.use(requireAuth, requirePermission('marketing'));

const campaignBody = z.object({
  name: z.string().trim().min(2).max(120),
  template_name: z.string().trim().regex(/^[a-z0-9_]{1,512}$/, 'Choose a template'),
  template_language: z.string().trim().min(2).max(20),
  template_params: z.array(z.string().trim().min(1, 'Fill in every value').max(500)).max(10).default([]),
  header_image_url: z.string().url().startsWith('https://').max(1000).nullish(),
  account_ids: z.array(z.number().int().min(1).max(5)).min(1, 'Choose at least one WhatsApp account').max(5),
  audience: z.object({
    customer_type: z.enum(['retail', 'wholesale', 'general', 'unknown']).nullish(),
    tags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(10).optional(),
    city: z.string().trim().max(100).nullish(),
    buyers: z.enum(['any', 'bought', 'not_bought']).optional(),
    quiet_days: z.number().int().min(1).max(365).nullish(),
    consent: z.enum(['opted_in', 'all_contacts']).default('opted_in'),
  }).strict(),
}).strict();

const checkAccess = (admin, accountIds) => {
  if (!accountIds.every((a) => canUseAccount(admin, a))) throw new HttpError(403, 'You do not have access to all WhatsApp accounts of this campaign');
};
const load = async (req) => {
  const c = await getCampaign(idOf(req.params.id));
  if (!c.account_ids.every((a) => canUseAccount(req.admin, a))) throw new HttpError(404, 'Campaign not found');
  return c;
};

campaignsRouter.get('/', asyncHandler(async (req, res) => res.json(await listCampaigns({ accounts: req.admin.account_ids }))));
campaignsRouter.get('/templates', asyncHandler(async (req, res) => {
  const all = (await listAccounts()).map((a) => a.id);
  res.json(await listCampaignTemplates(requestAccounts(req) || all));
}));
campaignsRouter.post('/templates/copy', requirePermission('ai_settings'), asyncHandler(async (req, res) => {
  const body = z.object({ from: z.number().int().min(1).max(5), to: z.array(z.number().int().min(1).max(5)).min(1), name: z.string().min(1).max(512), language: z.string().min(2).max(20) }).parse(req.body);
  checkAccess(req.admin, [body.from, ...body.to]);
  const results = await copyTemplate(body.from, body);
  await audit(req.admin, 'template_copied', { accountId: body.from, target: body.name, detail: { to: body.to } });
  res.json({ results });
}));
campaignsRouter.post('/preview', asyncHandler(async (req, res) => {
  const body = campaignBody.partial({ name: true }).parse(req.body);
  checkAccess(req.admin, body.account_ids);
  res.json((await planAudience(body)).summary);
}));
campaignsRouter.post('/', asyncHandler(async (req, res) => {
  const body = campaignBody.parse(req.body);
  checkAccess(req.admin, body.account_ids);
  res.status(201).json(await saveCampaign(body, { adminId: req.admin.id }));
}));
campaignsRouter.get('/:id', asyncHandler(async (req, res) => {
  const c = await load(req);
  res.json({ ...c, recipients: await listRecipients(c.id, { limit: req.query.limit }) });
}));
campaignsRouter.put('/:id', asyncHandler(async (req, res) => {
  await load(req);
  const body = campaignBody.parse(req.body);
  checkAccess(req.admin, body.account_ids);
  res.json(await saveCampaign(body, { id: idOf(req.params.id) }));
}));
campaignsRouter.delete('/:id', asyncHandler(async (req, res) => {
  const c = await load(req);
  await deleteCampaign(c.id);
  res.json({ ok: true });
}));

/** Keep sending after the answer; what does not fit into the time continues with the scheduled runs. */
const sendInBackground = (id) => inBackground('campaign', { id }, () => runCampaigns({ campaignId: id, budgetMs: config.serverless ? 45_000 : 120_000 }).catch((err) => logger.error('campaign.run', err, { campaignId: id })));

campaignsRouter.post('/:id/launch', asyncHandler(async (req, res) => {
  const c = await load(req);
  const { consent_note: consentNote } = z.object({ consent_note: z.string().trim().min(5).max(500).optional() }).parse(req.body || {});
  const started = await launchCampaign(c.id, { adminId: req.admin.id, consentNote });
  await audit(req.admin, 'campaign_started', { target: c.name, detail: { campaign_id: c.id, account_ids: c.account_ids, consent: c.audience?.consent, consent_note: consentNote || null } });
  res.json(started);
  sendInBackground(c.id);
}));
for (const action of ['pause', 'resume', 'cancel']) {
  campaignsRouter.post(`/:id/${action}`, asyncHandler(async (req, res) => {
    const c = await load(req);
    const changed = await changeCampaign(c.id, action);
    await audit(req.admin, `campaign_${action}`, { target: c.name, detail: { campaign_id: c.id } });
    res.json(changed);
    if (action === 'resume') sendInBackground(c.id);
  }));
}
