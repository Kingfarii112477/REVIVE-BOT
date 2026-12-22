import { z } from 'zod';

const optText = (max) => z.string().trim().max(max).nullish().transform((v) => (v === '' ? null : v));
const money = z.coerce.number().min(0).max(10_000_000).nullish();
const textList = (items, max) => z.array(z.string().trim().min(1).max(max)).max(items);

/** Owner-approved AI copy kept with the product. */
export const contentSchema = z.object({
  short_description: optText(600),
  marketing_description: optText(3000),
  retail_copy: optText(3000),
  wholesale_copy: optText(3000),
  audience: textList(10, 120).optional(),
  keywords: textList(30, 60).optional(),
}).strip();

/** Validation shared by the product editor, the CSV import and the AI analyzer save. */
export const productSchema = z.object({
  sku: z.string().trim().regex(/^[A-Za-z0-9_-]{2,40}$/, 'SKU: 2-40 letters, numbers, - or _').transform((s) => s.toUpperCase()).optional(),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(200),
  brand: optText(100),
  model: optText(120),
  category: optText(100),
  shoe_type: optText(100),
  gender: z.enum(['men', 'women', 'unisex', 'kids']).nullish(),
  sizes: textList(40, 20).default([]),
  color: optText(100),
  material: optText(120),
  origin: optText(100),
  condition_grade: z.string().trim().min(1).max(60).default('A-grade'),
  condition_notes: optText(500),
  description: optText(4000),
  price: money,
  wholesale_price: money,
  wholesale_min_qty: z.coerce.number().int().positive().nullish(),
  purchase_price: money,
  quantity: z.coerce.number().int().min(0).max(1_000_000).default(0),
  low_stock_threshold: z.coerce.number().int().min(0).max(1000).default(2),
  is_retail: z.boolean().default(true),
  is_wholesale: z.boolean().default(false),
  active: z.boolean().default(true),
  selling_points: textList(12, 300).default([]),
  tags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(30).default([]),
  content: contentSchema.default({}),
  ai_analysis: z.record(z.string(), z.unknown()).nullish()
    .refine((v) => !v || JSON.stringify(v).length <= 30000, 'AI analysis is too large'),
});

/** Partial schema for edits: defaults must not overwrite stored values. */
export const productPatchSchema = z.object(
  Object.fromEntries(Object.entries(productSchema.shape).map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.removeDefault() : v).optional()])),
);
