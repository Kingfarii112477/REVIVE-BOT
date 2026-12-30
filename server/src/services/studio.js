/** Studio photos: sort a pile of photos into pairs, and turn each pair into a draft for the owner to price. */
import { config } from '../config.js';
import { one } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import { generateJson, isGeminiConfigured } from './gemini.js';
import { analyzeFootwearImages } from './imageAnalysis.js';
import { createProduct, getProduct } from './products.js';
import { getSettings } from './settings.js';
import { ANGLE_ORDER } from './spotlight.js';

export const MAX_STUDIO_PHOTOS = 100;
const TURN = { A: 0, B: 90, C: 180, D: 270 }; // clockwise; the same order as in the four-way sheet of the browser
const FLAT = ['sole', 'inside', 'detail', 'label', 'box']; // these views have no right way up
const STANDING = ['pair', 'side', 'front', 'back'];
const FIXES = ['tongue', 'dirt', 'tag', 'paper', 'hand', 'position'];
const TOES = ['left', 'right', 'unknown'];
const PROBLEMS = ['none', 'hand', 'one_shoe', 'cut_off', 'blurry', 'not_a_shoe'];

export const MAX_CHECK_PHOTOS = 8; // with more at once the AI overlooks small things

const CHECK_SCHEMA = {
  type: 'OBJECT',
  properties: {
    photos: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          index: { type: 'INTEGER' },
          angle: { type: 'STRING', enum: ANGLE_ORDER },
          lace_ends: { type: 'STRING', description: 'Follow the laces up from the toe to their two ends: where are the ends, and is there a bow or knot?' },
          laces: { type: 'STRING', enum: ['tied', 'tucked_in', 'loose', 'not_visible'] },
          fix: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: { what: { type: 'STRING', enum: FIXES }, where: { type: 'STRING', enum: ['left', 'right', 'both'], description: 'The shoe on the left or right side of the picture' } },
              required: ['what', 'where'],
            },
          },
        },
        required: ['index', 'angle', 'lace_ends', 'laces', 'fix'],
      },
    },
  },
  required: ['photos'],
};

const ANGLES = `sole = the underside of at least one shoe is turned to the camera, even when the other shoe stands normally beside it; pair = the main view of both shoes together, standing, showing their side at an angle; front = toes towards the camera; back = heels towards the camera; top = from above;
  side = straight from the side; inside = lining or insole; detail = close-up; label = size label; box = shoe box`;

const CHECK_SYSTEM = `You prepare photos for a second-hand shoe shop. Look at every photo by itself and closely, and say what a person could put right in a minute before taking it again. The shoes are used: that is never a reason to report anything.

- angle: ${ANGLES}.
- laces: tied = a bow or knot holds them. tucked_in = the ends are inside the shoe or behind the tongue. loose = no bow, and any part of a lace runs free beyond the lacing: it hangs down, lies over the side, the ankle opening or the heel, or makes a wide open loop in the air. Also loose when that is so on only one shoe.
- fix: an empty list is the usual answer. Report only what you clearly see:
  tongue = the tongue is folded into the shoe or pushed far to one side.
  dirt = loose mud, dust, hair or grass that wipes off. Worn soles, creases, stains, yellowing and fading are not dirt.
  tag = a price tag, sticker or label hangs on the shoe. The brand's own labels and pull loops are not tags.
  paper = paper or plastic sticks out of the shoe. The size label sewn or printed inside the shoe is not paper, and a shoe tree is fine.
  hand = fingers or a hand are visible.
  position = a shoe has fallen over. One shoe standing beside the other that shows its sole is a normal view.`;

const UPRIGHT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    photos: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          index: { type: 'INTEGER' },
          view: { type: 'STRING', description: 'From where the shoes are seen, then what is at the bottom of the picture in A, in B, in C and in D' },
          standing: { type: 'STRING', enum: [...Object.keys(TURN), 'none'] },
        },
        required: ['index', 'view', 'standing'],
      },
    },
  },
  required: ['photos'],
};

const UPRIGHT_SYSTEM = `Each photo shows the same shoes four times, A, B, C and D, each turned a quarter further. Exactly one of the four is the right way up: as you see shoes that stand on the floor in front of you.
How to tell:
- Seen from the side or at an angle: the outsole is at the bottom, the opening for the foot at the top.
- Seen from the front, also when the camera looks down on them: the toes are at the bottom of the picture, laces and opening above them.
- Seen from behind, also when the camera looks down on them: the heel sole is at the bottom, the opening and the pull tab above it. Letters on the heel can be read.
- One shoe stands and the other shows its sole: go by the shoe that stands.
First say for each of A, B, C and D what is at the bottom of the picture, then give the letter that is the right way up. Judge every photo by itself; the right one can be any letter. Answer none only when just soles or just the inside is seen.`;

/** Advice about both shoes counts once. */
function normalizeFix(raw) {
  const out = [];
  for (const f of Array.isArray(raw) ? raw : []) {
    if (f?.what !== 'laces' && !FIXES.includes(f?.what)) continue;
    const where = ['left', 'right'].includes(f.where) ? f.where : 'both';
    const known = out.find((x) => x.what === f.what);
    if (!known) out.push({ what: f.what, where });
    else if (known.where !== where) known.where = 'both';
  }
  return out;
}

/** The answers of the model by photo number; the first one counts, invented numbers do not. */
function byIndex(raw, count) {
  const out = new Map();
  for (const p of Array.isArray(raw?.photos) ? raw.photos : []) {
    if (Number.isInteger(p?.index) && p.index >= 0 && p.index < count && !out.has(p.index)) out.set(p.index, p);
  }
  return out;
}

/** One answer per photo, in order; a photo the model left out gets no advice. upright: an opinion on the sheets and one on the same sheets with the half-turned photo first; only when they agree a photo is turned. */
export function normalizeChecks(raw, upright, count) {
  const checks = byIndex(raw, count);
  const opinions = upright.map((u) => byIndex(u, count));
  /** { turn } when both agree, { ask: true } when only one of them saw it lying wrong. */
  const wayOf = (i) => {
    const [a, b] = opinions.map((o, n) => { const t = TURN[o.get(i)?.standing]; return t === undefined ? t : (t + n * 180) % 360; });
    return a === b ? { turn: a ?? 0 } : { turn: 0, ask: Boolean(a || b) };
  };
  return Array.from({ length: count }, (_, i) => {
    const p = checks.get(i);
    if (!p) return { angle: 'other', turn: 0, fix: [] };
    const { turn, ask } = FLAT.includes(p.angle) ? { turn: 0 } : wayOf(i);
    return {
      angle: ANGLE_ORDER.includes(p.angle) ? p.angle : 'other',
      turn,
      fix: [...(ask ? [{ what: 'turn', where: 'both' }] : []), ...normalizeFix([...(p.laces === 'loose' ? [{ what: 'laces' }] : []), ...(Array.isArray(p.fix) ? p.fix : [])])],
    };
  });
}

const numbered = (images) => images.flatMap((img, i) => [{ text: `Photo ${i}:` }, { inlineData: { mimeType: img.mimeType, data: img.buffer.toString('base64') } }]);

/**
 * images: one per photo; sheets: the same photos, each shown four times and turned a quarter further;
 * again: the same sheets, but beginning with the photo half turned, so that a guess is not taken for an answer.
 */
export async function checkPhotos(images, sheets, again) {
  if (!isGeminiConfigured()) throw new HttpError(400, 'Checking photos needs GEMINI_API_KEY. Add it in Netlify → Environment variables.');
  const settings = await getSettings();
  const ask = (systemInstruction, pictures, schema, model = settings.ai_model || undefined) => generateJson({
    model,
    systemInstruction,
    parts: [...numbered(pictures), { text: `Answer for each of these ${pictures.length} photos (numbers 0 to ${pictures.length - 1}).` }],
    schema,
    temperature: 0,
    maxOutputTokens: 4096,
    timeoutMs: 40000,
  });
  const maybe = (answer) => answer.catch(() => null); // without a second opinion photos stay as they were taken
  const [checks, ...upright] = await Promise.all([
    ask(CHECK_SYSTEM, images, CHECK_SCHEMA),
    maybe(ask(UPRIGHT_SYSTEM, sheets, UPRIGHT_SCHEMA)),
    maybe(ask(UPRIGHT_SYSTEM, again, UPRIGHT_SCHEMA, config.gemini.fallbackModel || undefined)),
  ]);
  return normalizeChecks(checks, upright, images.length);
}

const GROUP_SCHEMA = {
  type: 'OBJECT',
  properties: {
    products: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          looks: { type: 'STRING', description: 'What tells this pair from the others: brand, colours, sole, wear' },
          photos: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                index: { type: 'INTEGER' },
                angle: { type: 'STRING', enum: ANGLE_ORDER },
                toes: { type: 'STRING', enum: TOES, description: 'Only for side and pair: the edge of the picture the toes point to when the shoes are seen straight from the side' },
                shoes: { type: 'STRING', enum: ['one', 'two'], description: 'How many shoes are in the picture; a second one that only shows a little behind the first also counts' },
                problem: { type: 'STRING', enum: PROBLEMS },
              },
              required: ['index', 'angle', 'toes', 'shoes', 'problem'],
            },
          },
          cover: { type: 'INTEGER', description: 'Number of the photo of this pair that would sell it best' },
          sure: { type: 'BOOLEAN', description: 'false when any photo might belong to another pair' },
        },
        required: ['looks', 'photos', 'cover', 'sure'],
      },
    },
  },
  required: ['products'],
};

const GROUP_SYSTEM = `You sort the photos of a second-hand shoe shop. Every pair is one product and was photographed from several sides.
Put all photos of the same pair together, using only what you can see: brand, model, colours of upper, laces, lining and sole, and wear.

Rules:
- Every photo belongs to exactly one product. Use each photo number once.
- The photos are numbered in the order they were taken, so photos of one pair are normally next to each other.
- The same model in another colour is another product. Two pairs of the same model and colour are different products when marks or wear differ.
- A sole or back photo belongs to the pair whose sole, heel and colours fit it.
- Set sure to false when you had to guess for any photo of the product.
- angle: ${ANGLES}.
- toes: for side and pair, when the camera looks straight at the side of the shoes, so that you see one full side from toe to heel (the second shoe may show behind it): the edge of the picture both toes point to, left or right. unknown when the toes point towards the camera, when the shoes point different ways, and for every other angle.
- shoes: count them. one = a single shoe, however large; two = both, also when the second is partly hidden.
- problem: hand = a hand or fingers are visible; one_shoe = only one shoe instead of both; cut_off = part of the shoe is outside the picture; blurry; not_a_shoe; otherwise none.
- cover: both shoes whole and sharp, seen from the front side at an angle.`;

/** Clean the model's answer: each photo once, in the order customers see them; whatever is missing goes to `left`. */
export function normalizeGroups(raw, count) {
  const owner = new Map();
  const products = [];
  for (const g of Array.isArray(raw?.products) ? raw.products : []) {
    const product = { looks: String(g?.looks || '').slice(0, 200), sure: g?.sure === true, photos: [] };
    for (const p of Array.isArray(g?.photos) ? g.photos : []) {
      if (!Number.isInteger(p?.index) || p.index < 0 || p.index >= count) continue;
      if (owner.has(p.index)) {
        if (owner.get(p.index) !== product) { product.sure = false; owner.get(p.index).sure = false; }
        continue;
      }
      owner.set(p.index, product);
      product.photos.push({
        index: p.index,
        angle: ANGLE_ORDER.includes(p.angle) ? p.angle : 'other',
        toes: ['side', 'pair'].includes(p.angle) && TOES.includes(p.toes) ? p.toes : 'unknown',
        shoes: p.shoes === 'one' ? 'one' : 'two',
        problem: PROBLEMS.includes(p.problem) ? p.problem : 'none',
      });
    }
    product.photos.sort((a, b) => ANGLE_ORDER.indexOf(a.angle) - ANGLE_ORDER.indexOf(b.angle) || a.index - b.index);
    const best = product.photos.findIndex((p) => p.index === g.cover && STANDING.includes(p.angle) && p.angle !== 'back' && p.problem === 'none');
    if (best > 0) product.photos.unshift(...product.photos.splice(best, 1));
    if (product.photos.length) products.push(product);
  }
  return { products, left: Array.from({ length: count }, (_, i) => i).filter((i) => !owner.has(i)) };
}

export async function groupPhotos(images) {
  if (!isGeminiConfigured()) throw new HttpError(400, 'Sorting photos needs GEMINI_API_KEY. Add it in Netlify → Environment variables.');
  const settings = await getSettings();
  const raw = await generateJson({
    model: settings.ai_model || undefined,
    systemInstruction: GROUP_SYSTEM,
    parts: [
      ...numbered(images),
      { text: `Sort these ${images.length} photos (numbers 0 to ${images.length - 1}) into pairs.` },
    ],
    schema: GROUP_SCHEMA,
    temperature: 0,
    maxOutputTokens: 16384, // 100 photos make a long list
    timeoutMs: 50000,
  });
  return normalizeGroups(raw, images.length);
}

const COMPARE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    shoes: { type: 'STRING', description: 'Go through both pictures part by part: toe, upper, logos, laces, tongue, heel, midsole, outsole, wear and marks' },
    differences: { type: 'ARRAY', items: { type: 'STRING' }, description: 'One short sentence each: what the new picture shows differently and where on the shoe. Call the pictures "your photo" and "the new picture", never by number. Empty when the shoes are the same' },
    same_pair: { type: 'BOOLEAN' },
  },
  required: ['shoes', 'differences', 'same_pair'],
};

const COMPARE_SYSTEM = `You protect the customers of a second-hand shoe shop. Photo 0 shows a real pair. Photo 1 was made from it by a picture AI, which sometimes changes the shoes without being asked. Find every difference on the shoes themselves that would mislead a customer:
- another colour, shape, model, logo, lettering, pattern, stitching, sole or number of shoes
- wear that is gone: stains, scratches, creases, worn or cracked soles, fading, dirt, damage
- damage or details that are not in photo 0
Another background, light, shadow, brightness, sharpness, size or place in the picture is wanted: never name it. Name only what you clearly see in both pictures, and say where on the shoe it is.
same_pair is true only when a customer who buys from photo 1 gets exactly those shoes.`;

/** Does a picture made elsewhere still show the real pair? images: [the real photo, the made one]; allowed: small repairs that were asked for. */
export async function comparePhotos(images, allowed = []) {
  if (!isGeminiConfigured()) throw new HttpError(400, 'Comparing photos needs GEMINI_API_KEY. Add it in Netlify → Environment variables.');
  const settings = await getSettings();
  const raw = await generateJson({
    model: settings.ai_model || undefined,
    systemInstruction: COMPARE_SYSTEM,
    parts: [...numbered(images), { text: `Compare the shoes.${allowed.length ? ` These changes were asked for and are fine: ${allowed.join(', ')}.` : ''}` }],
    schema: COMPARE_SCHEMA,
    temperature: 0,
    maxOutputTokens: 4096,
    timeoutMs: 40000,
  });
  const differences = (Array.isArray(raw?.differences) ? raw.differences : []).filter((d) => typeof d === 'string' && d.trim()).slice(0, 8).map((d) => d.trim().slice(0, 200));
  return { same_pair: raw?.same_pair === true, differences };
}

/**
 * The AI writes the listing from the photos; price and size stay empty because photos cannot show them.
 * `check` lists photos the owner should look at again. `key` names this set of photos, so a repeated request finds its draft instead of making another.
 */
export async function draftFromPhotos(images, { key, check = [], actor }) {
  const known = await one(`select id from products where source->>'platform' = 'studio' and source->>'key' = $1`, [key]);
  if (known) return { product: await getProduct(known.id), existing: true };
  const { analysis: a, suggested: s, warnings } = await analyzeFootwearImages(images);
  if (!a.is_footwear) throw new HttpError(422, 'The AI does not see a shoe in these photos');
  const product = await createProduct({
    name: (s.name || [s.color, s.shoe_type].filter(Boolean).join(' ') || 'New pair').slice(0, 200),
    brand: s.brand, model: s.model, category: s.category, shoe_type: s.shoe_type, gender: s.gender, color: s.color, material: s.material,
    condition_grade: a.condition.suggested_grade, condition_notes: s.condition_notes, description: s.description,
    selling_points: s.selling_points, tags: s.tags, content: s.content, ai_analysis: a,
    price: null, sizes: [], quantity: 1, is_retail: true, is_wholesale: false, active: false, is_draft: true,
    source: { platform: 'studio', key, check },
  }, { reason: 'created', actor });
  return { product, existing: false, warnings };
}
