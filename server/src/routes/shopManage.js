import express from 'express';
import { z } from 'zod';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';
import { effectivePermissions, hasPermission, requireOwner, requirePermission } from '../middleware/permissions.js';
import { audit } from '../services/audit.js';
import { deleteHook, deliver, listHooks, saveHook } from '../services/automation.js';
import { clearShopCache } from '../services/shop.js';
import { changeBattle, listBattles } from '../services/shopBattle.js';
import { changeMember, closeRedemption, clubOverview, saveReward } from '../services/shopClub.js';
import { CLUB_KEYS, getFeatures, saveFeatures } from '../services/shopFeatures.js';
import { shopInsights } from '../services/shopInsights.js';
import { decideReview, listReviews } from '../services/shopReviews.js';

/** Dashboard side of the upgraded shop: switches, numbers, reviews, battles, club, messages to other tools. */
export const shopManageRouter = express.Router();
shopManageRouter.use(requireAuth, requirePermission('shop'));

shopManageRouter.get('/features', asyncHandler(async (_req, res) => res.json(await getFeatures({ fresh: true }))));
shopManageRouter.put('/features', asyncHandler(async (req, res) => {
  const was = await getFeatures({ fresh: true });
  const club = CLUB_KEYS.some((k) => req.body?.[k] !== undefined && JSON.stringify(req.body[k]) !== JSON.stringify(was[k]));
  if (club && !effectivePermissions(req.admin).includes('pricing')) throw new HttpError(403, 'Changing the club needs the permission for prices');
  const saved = await saveFeatures({ ...was, ...req.body }, req.admin.email);
  clearShopCache();
  await audit(req.admin, 'shop_features_changed', { detail: saved });
  res.json(saved);
}));

shopManageRouter.get('/insights', asyncHandler(async (req, res) => {
  const { days } = z.object({ days: z.coerce.number().int().min(7).max(180).default(30) }).parse(req.query);
  res.json(await shopInsights(days, { money: hasPermission(req.admin, 'analytics') }));
}));

const id = (req) => z.coerce.number().int().positive().parse(req.params.id);
/** One audited change: the answer is what was saved. */
const change = (action, work, status = 200) => asyncHandler(async (req, res) => {
  const saved = await work(req);
  await audit(req.admin, action, { target: String(saved.id ?? ''), detail: req.body });
  res.status(status).json(saved);
});

shopManageRouter.get('/battles', asyncHandler(async (_req, res) => res.json({ battles: await listBattles() })));
shopManageRouter.patch('/battles/:id', change('shop_battle_changed', (req) => changeBattle(id(req), req.body)));

shopManageRouter.get('/reviews', asyncHandler(async (_req, res) => res.json({ reviews: await listReviews() })));
shopManageRouter.patch('/reviews/:id', change('shop_review_decided', (req) => decideReview(id(req), req.body, req.admin.email)));

// Points and rewards are worth money.
const money = requirePermission('pricing');
shopManageRouter.get('/club', asyncHandler(async (_req, res) => res.json(await clubOverview())));
shopManageRouter.post('/rewards', money, change('shop_reward_saved', (req) => saveReward(null, req.body), 201));
shopManageRouter.put('/rewards/:id', money, change('shop_reward_saved', (req) => saveReward(id(req), req.body)));
shopManageRouter.post('/redemptions/:id', change('shop_code_closed', (req) => closeRedemption(id(req), req.body, req.admin.email)));
shopManageRouter.patch('/members/:id', money, change('shop_member_changed', (req) => changeMember(id(req), req.body, req.admin.email)));

// Messages to other tools carry customers' numbers out of this system: only the owner.
shopManageRouter.use('/hooks', requireOwner);
shopManageRouter.get('/hooks', asyncHandler(async (_req, res) => res.json({ hooks: await listHooks() })));
const hookChange = (work, status = 200) => asyncHandler(async (req, res) => {
  const saved = await work(req);
  if (!saved) throw new HttpError(404, 'Not found');
  await audit(req.admin, 'automation_hook_changed', { target: String(saved.id), detail: { name: req.body?.name, events: req.body?.events, method: req.method } });
  res.status(status).json(saved);
});
shopManageRouter.post('/hooks', hookChange((req) => saveHook(null, req.body, req.admin.email), 201));
shopManageRouter.put('/hooks/:id', hookChange((req) => saveHook(id(req), req.body, req.admin.email)));
shopManageRouter.delete('/hooks/:id', hookChange((req) => deleteHook(id(req))));
shopManageRouter.post('/hooks/send', asyncHandler(async (_req, res) => res.json(await deliver({ budgetMs: 15_000 }))));
