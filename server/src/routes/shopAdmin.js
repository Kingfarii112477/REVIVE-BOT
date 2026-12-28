import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../config.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { SHOP_VIDEO } from '../lib/media.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { isActive, listAccounts } from '../services/accounts.js';
import { audit } from '../services/audit.js';
import { isCloudinaryConfigured, shopFolder, signVideoUpload, uploadImage } from '../services/cloudinary.js';
import { clearShopCache, getShopCatalog } from '../services/shop.js';
import {
  addUploadedVideo, deleteFeedVideo, getFeedSettings, listFeedVideos, saveFeedSettings, updateFeedVideo,
} from '../services/shopFeed.js';
import { getShopHome, saveShopHome } from '../services/shopHome.js';

/** Dashboard side of the customer shop (Online shop page): its home page and the photos and videos on it. */
export const shopAdminRouter = express.Router();
shopAdminRouter.use(requireAuth, requirePermission('shop'));

shopAdminRouter.get('/home', asyncHandler(async (_req, res) => {
  const [home, { products, terms }] = await Promise.all([getShopHome(), getShopCatalog()]);
  // What the shop shows right now, for picking pairs and for the preview counts.
  res.json({ ...home, products, whatsapp: terms.whatsapp });
}));
shopAdminRouter.put('/home', asyncHandler(async (req, res) => {
  const version = z.number().int().min(0).parse(req.body?.version);
  const saved = await saveShopHome(req.body?.home, version, req.admin.email);
  clearShopCache();
  await audit(req.admin, 'shop_home_changed', { detail: { version: saved.version, sections: saved.home.sections.length } });
  res.json(saved);
}));

const needCloudinary = () => {
  if (!isCloudinaryConfigured()) throw new HttpError(400, 'Photo and video upload needs Cloudinary. Add the CLOUDINARY_ settings first.');
};
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, /^image\/(jpeg|png|webp|heic|heif)$/.test(file.mimetype)),
});
shopAdminRouter.post('/images', upload.single('file'), asyncHandler(async (req, res) => {
  needCloudinary();
  if (!req.file) throw new HttpError(400, 'Choose a JPEG, PNG, WebP or HEIC photo');
  const up = await uploadImage(req.file.buffer, req.file.mimetype, req.file.originalname, shopFolder());
  res.status(201).json({ type: 'image', url: up.url, poster: null, width: up.width, height: up.height });
}));

// Videos go straight from the browser to Cloudinary. "hero" plays silently in a loop, "section" has sound and a play button.
const use = z.enum(['hero', 'section']);
shopAdminRouter.post('/videos/:use/sign', asyncHandler(async (req, res) => {
  needCloudinary();
  res.json(signVideoUpload({ eager: `${SHOP_VIDEO[use.parse(req.params.use)]}/mp4`, folder: shopFolder() }));
}));
shopAdminRouter.post('/videos/:use', asyncHandler(async (req, res) => {
  const kind = SHOP_VIDEO[use.parse(req.params.use)];
  const size = z.coerce.number().int().min(1).max(20000).nullish();
  const v = z.object({ public_id: z.string().max(300).regex(/^[A-Za-z0-9_\-/.]+$/), width: size, height: size }).parse(req.body);
  if (!v.public_id.startsWith(`${shopFolder()}/`) || v.public_id.includes('..')) throw new HttpError(400, 'This video was not uploaded through REVIVE PK');
  const base = `https://res.cloudinary.com/${config.cloudinary.cloudName}/video/upload`;
  res.status(201).json({
    type: 'video', url: `${base}/${kind}/${v.public_id}.mp4`, poster: `${base}/so_0,c_limit,w_1000,q_auto,f_jpg/${v.public_id}.jpg`,
    width: v.width ?? null, height: v.height ?? null,
  });
}));

// ---------------------------------------------------------------- video feed and WhatsApp channel
const videoId = (v) => z.coerce.number().int().positive().parse(v);
shopAdminRouter.get('/feed', asyncHandler(async (_req, res) => {
  const [settings, videos, { products }, all] = await Promise.all([getFeedSettings(), listFeedVideos(), getShopCatalog(), listAccounts()]);
  // Numbers the team can forward a video to: only those that receive messages now.
  const accounts = all.filter((a) => isActive(a) && !['token_expired', 'blocked'].includes(a.status)).map(({ name, display_phone }) => ({ name, display_phone }));
  res.json({ settings, videos, products, accounts });
}));
shopAdminRouter.put('/feed/settings', asyncHandler(async (req, res) => {
  const settings = await saveFeedSettings(req.body, req.admin.email);
  await audit(req.admin, 'shop_feed_settings_changed', { detail: settings });
  res.json(settings);
}));
shopAdminRouter.post('/feed/videos/sign', asyncHandler(async (_req, res) => {
  needCloudinary();
  res.json(signVideoUpload({ eager: `${SHOP_VIDEO.section}/mp4`, folder: shopFolder() }));
}));
shopAdminRouter.post('/feed/videos', asyncHandler(async (req, res) => {
  res.status(201).json(await addUploadedVideo(req.body, req.admin.email));
}));
shopAdminRouter.patch('/feed/videos/:id', asyncHandler(async (req, res) => {
  res.json(await updateFeedVideo(videoId(req.params.id), req.body));
}));
shopAdminRouter.delete('/feed/videos/:id', asyncHandler(async (req, res) => {
  const id = videoId(req.params.id);
  await deleteFeedVideo(id);
  await audit(req.admin, 'shop_video_deleted', { target: String(id) });
  res.json({ ok: true });
}));
