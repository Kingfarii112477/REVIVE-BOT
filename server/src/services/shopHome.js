/**
 * Home page of the shop app: the hero and an ordered list of sections, edited in the dashboard.
 * The shop app (and any later mobile app) reads it from GET /api/shop/catalog and draws the sections it knows.
 */
import { z } from 'zod';
import { config } from '../config.js';
import { one } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';

export const MAX_SECTIONS = 26;
export const MAX_PICKED = 24;

const text = (max) => z.string().trim().max(max).default('');
// A page of the shop, the WhatsApp chat, or a website. Nothing else, so a link can never run code.
const link = z.string().trim().max(500)
  .refine((v) => v === '' || v === 'whatsapp' || /^#\/[^\s"'<>]*$/.test(v) || /^https:\/\/[^\s"'<>]+$/.test(v), 'Choose a page of the shop or a link that starts with https://')
  .default('');
const side = z.coerce.number().int().min(1).max(20000).nullish().transform((v) => v ?? null);
// Photos and videos come from this app's own uploads only.
const ownFile = z.string().max(600).refine((u) => u.startsWith(`https://res.cloudinary.com/${config.cloudinary.cloudName}/`) && !/[\s"'<>]/.test(u), 'Upload the photo or video here first');
const media = z.object({ type: z.enum(['image', 'video']), url: ownFile, poster: ownFile.nullish().transform((v) => v ?? null), width: side, height: side }).nullish().transform((v) => v ?? null);

const base = { id: z.string().regex(/^[a-z0-9-]{1,40}$/), hidden: z.boolean().default(false) };
/** Sections that fill themselves from real stock, real numbers or what this customer did. They have only a title. */
const SMART = ['discover', 'kinds', 'popular', 'foryou', 'recent', 'reviews'];
const section = z.discriminatedUnion('type', [
  ...SMART.map((type) => z.object({ ...base, type: z.literal(type), title: text(60) })),
  z.object({ ...base, type: z.literal('trust') }),
  z.object({ ...base, type: z.literal('sizes'), title: text(60) }),
  z.object({ ...base, type: z.literal('brands'), title: text(60) }),
  z.object({ ...base, type: z.literal('arrivals'), title: text(60), limit: z.coerce.number().int().min(2).max(24).default(8) }),
  z.object({ ...base, type: z.literal('videos'), title: text(60) }),
  z.object({ ...base, type: z.literal('wholesale') }),
  z.object({
    ...base,
    type: z.literal('products'),
    title: z.string().trim().min(1, 'Write a title for the shoes section').max(60),
    source: z.enum(['pick', 'filter']),
    skus: z.array(z.string().trim().min(1).max(40)).max(MAX_PICKED, `Pick at most ${MAX_PICKED} pairs`).default([]),
    gender: z.enum(['', 'men', 'women', 'new']).default(''),
    brand: text(100),
    size: text(20),
    max: z.coerce.number().int().min(0).max(10_000_000).nullish().transform((v) => v || null),
    limit: z.coerce.number().int().min(2).max(24).default(8),
  }),
  z.object({ ...base, type: z.literal('banner'), media, title: text(80), text: text(400), button: text(24), link }),
  z.object({ ...base, type: z.literal('text'), title: text(80), text: z.string().trim().min(1, 'Write the text of the text section').max(2000) }),
]);

export const homeSchema = z.object({
  hero: z.object({
    eyebrow: text(40),
    title: z.string().trim().min(1, 'Write the main heading').max(80),
    text: text(200),
    media,
    button: text(24),
    link,
    button2: text(24),
    link2: link,
  }),
  sections: z.array(section).max(MAX_SECTIONS, `At most ${MAX_SECTIONS} sections`)
    .refine((l) => new Set(l.map((s) => s.id)).size === l.length, 'Two sections have the same id'),
});

/** What the shop shows until the owner changes something. */
export const DEFAULT_HOME = {
  hero: {
    eyebrow: 'Premium imported',
    title: 'A-Grade\nPre-Loved Footwear',
    text: 'Imported brands, checked quality, affordable prices',
    media: null, // null = the photo that ships with the shop
    button: 'Shop now',
    link: '#/shop',
    button2: 'Wholesale',
    link2: '#/wholesale',
  },
  sections: [
    { id: 'trust', type: 'trust', hidden: false },
    { id: 'discover', type: 'discover', hidden: false, title: 'Find your pair' },
    { id: 'sizes', type: 'sizes', hidden: false, title: 'Shop by size' },
    { id: 'brands', type: 'brands', hidden: false, title: 'Shop by brand' },
    { id: 'kinds', type: 'kinds', hidden: false, title: 'Shop by type' },
    { id: 'videos', type: 'videos', hidden: false, title: 'Watch our shoes' },
    { id: 'arrivals', type: 'arrivals', hidden: false, title: 'New arrivals', limit: 8 },
    { id: 'popular', type: 'popular', hidden: false, title: 'Popular now' },
    { id: 'foryou', type: 'foryou', hidden: false, title: 'For you' },
    { id: 'recent', type: 'recent', hidden: false, title: 'Seen last' },
    { id: 'reviews', type: 'reviews', hidden: false, title: 'Customer reviews' },
    { id: 'wholesale', type: 'wholesale', hidden: false },
  ],
};
/** Built-in sections can be hidden and moved, but not lost. */
const BUILT_IN = DEFAULT_HOME.sections.map((s) => s.id);
/** A page that was saved before a built-in section existed gets it behind the one it normally follows, so what the owner put first stays first. */
export function withBuiltIns(home) {
  const sections = [...home.sections];
  DEFAULT_HOME.sections.forEach((s, i) => {
    if (sections.some((x) => x.id === s.id)) return;
    const before = i ? sections.findIndex((x) => x.id === DEFAULT_HOME.sections[i - 1].id) : -1; // the earlier ones are in by now
    sections.splice(before + 1, 0, s);
  });
  return { ...home, sections };
}

export async function getShopHome() {
  const row = await one('select content, version, updated_by, updated_at from shop_home where id = 1');
  return row ? { home: withBuiltIns(row.content), version: row.version, updated_by: row.updated_by, updated_at: row.updated_at }
    : { home: DEFAULT_HOME, version: 0, updated_by: null, updated_at: null };
}

/** `version` is the one that was on screen: two people editing at once cannot overwrite each other unseen. */
export async function saveShopHome(input, version, by) {
  const home = homeSchema.parse(input);
  for (const s of DEFAULT_HOME.sections) {
    const kept = home.sections.find((x) => x.id === s.id);
    if (kept?.type !== s.type) throw new HttpError(400, `The section "${s.id}" belongs to the shop. Hide it instead of deleting it.`);
  }
  const clash = home.sections.find((s) => !BUILT_IN.includes(s.id) && BUILT_IN.includes(s.type));
  if (clash) throw new HttpError(400, `There is already a section of the type "${clash.type}"`);
  const row = version === 0
    ? await one('insert into shop_home (content, updated_by) values ($1, $2) on conflict (id) do nothing returning version', [JSON.stringify(home), by])
    : await one('update shop_home set content = $1, updated_by = $2, version = version + 1, updated_at = now() where id = 1 and version = $3 returning version', [JSON.stringify(home), by, version]);
  if (!row) throw new HttpError(409, 'Someone else changed the shop home page in the meantime. Reload this page and make your change again.');
  return getShopHome();
}

/** The part visitors get: hidden sections stay in the dashboard. */
export const publicHome = (home) => ({ hero: home.hero, sections: home.sections.filter((s) => !s.hidden).map(({ hidden, ...s }) => s) });
