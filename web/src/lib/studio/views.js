/** The seven views of a pair, in the order of the shop, and the wording for making one of them in Google Flow. */

export const VIEWS = [
  { key: 'sole', name: 'Outsole', take: 'Both soles turned to the camera, from heel to toe' },
  { key: 'front', name: 'Low front', take: 'Camera as low as the toes, both toes towards it' },
  { key: 'back', name: 'Heel', take: 'Both heels straight towards the camera' },
  { key: 'left', name: 'Left side', take: 'Straight from the side, toes to the left' },
  { key: 'right', name: 'Right side', take: 'Turn the shoes round: straight from the side, toes to the right' },
  { key: 'top', name: 'From above', take: 'Camera straight above both shoes' },
  { key: 'detail', name: 'Close-up', take: 'Near: the logo, the material or a worn place' },
];

/** With the toes to the left of the picture, the left side of the shoes is seen. 'sides': left and right shoe were joined, each with its own side. */
export const viewOf = ({ angle, toes }) => (!['side', 'pair'].includes(angle) ? angle : ['left', 'right'].includes(toes) ? toes : toes === 'both' ? 'sides' : angle);
export const setView = (photo, view) => ({ ...photo, ...(view === 'sides' ? { angle: 'side', toes: 'both' } : ['left', 'right'].includes(view) ? { angle: 'side', toes: view } : { angle: view, toes: 'unknown' }) });

/** Which of the seven a pair has ({ photo: its number }), and which still have to be taken. The first photo of a view counts. */
export function sevenViews(photos) {
  const all = VIEWS.map((v) => ({ ...v, photo: photos.find((p) => viewOf(p) === v.key || (viewOf(p) === 'sides' && ['left', 'right'].includes(v.key)))?.index }));
  return { have: all.filter((v) => v.photo !== undefined), missing: all.filter((v) => v.photo === undefined) };
}

const SCENE = {
  sole: 'both complete outsoles facing the camera, heel to toe, left and right in their natural places. Every groove, worn part, crack and mark of the rubber stays as it is',
  front: 'both shoes from a low camera at the height of the toes, toe boxes towards the camera, both shoes complete',
  back: 'both shoes side by side straight from behind, heels, rear stitching and rear soles complete',
  side: 'both shoes straight from the side as in my photo, complete from toe to heel',
  sides: 'both shoes straight from the side, one behind the other, pointing the way they do in my photo, both complete from toe to heel. Do not mirror',
  left: 'both shoes straight from the side with the toes pointing to the left of the picture, complete from toe to heel. Do not mirror',
  right: 'both shoes straight from the side with the toes pointing to the right of the picture, complete from toe to heel. Do not mirror',
  top: 'both shoes straight from above, with openings, tongues, laces and insoles as far as my photo shows them',
  detail: 'the same close-up as in my photo, sharp enough to see the material, stitching and wear',
  pair: 'both shoes standing together, seen from the front side at an angle as in my photo, both complete',
};
const REPAIRS = {
  laces: 'Tie the laces of any shoe whose laces are loose into one small neat bow.',
  tongue: 'Pull the tongue up into its normal place.',
  tag: 'Remove the price tag or sticker hanging on the shoe.',
  paper: 'Remove the paper or plastic sticking out of the shoe.',
  hand: 'Remove the hand and fingers.',
};

/** What to paste into Google Flow for one photo; null for views that cannot be staged (a box, a label). what: small things to put right. */
export function flowPrompt(view, what) {
  if (!SCENE[view]) return null;
  const repairs = what.map((w) => REPAIRS[w]).filter(Boolean);
  return `Turn my photo of a real second-hand pair of shoes into a professional studio product photograph. My photo is the only truth about the shoes.

View: ${SCENE[view]}. Keep the camera angle of my photo.

The shoes stay exactly the same physical pair: same model, shape, proportions, colours, materials, logos and lettering, stitching, pattern, sole and laces, and the same differences between the left and the right shoe.
They are used, and the customer must see that: keep every crease, scratches, stains, dirt, worn soles, fading, loose threads, glue marks and damage. Repair, clean or smooth nothing, and add no damage. Never copy or mirror one shoe to make the other. What my photo does not show clearly stays as unclear as it is.
${repairs.length ? `\nThe only changes to the shoes: ${repairs.join(' ')}\n` : ''}
Studio: matte black wall with a soft charcoal gradient, clean dark floor, large softboxes, soft rim light, natural contact shadow. Bright enough to see all wear, also on dark shoes. True colours.
Camera: full-frame, 85 mm product lens, everything sharp, natural texture, no HDR, no 3D-render look.
Picture: one single photograph, portrait 4:5, shoes centred with free space around them, the top right corner empty. No text, no logo or watermark added, no border, no other objects.`;
}

/** Names for the download: by pair, then in the order of the seven views; other views after them. Map: photo number → name. */
export function fileNames(products) {
  const out = new Map();
  products.forEach((product, i) => {
    const used = {};
    for (const photo of product.photos) {
      const view = viewOf(photo);
      const n = VIEWS.findIndex((v) => v.key === (view === 'sides' ? 'left' : view));
      const name = `pair-${String(i + 1).padStart(2, '0')}-${n < 0 ? 8 : n + 1}-${(view === 'sides' ? 'both sides' : VIEWS[n]?.name || view).toLowerCase().replaceAll(' ', '-')}`;
      used[name] = (used[name] || 0) + 1;
      out.set(photo.index, `${name}${used[name] > 1 ? `-${used[name]}` : ''}.jpg`);
    }
  });
  return out;
}

/** Which part of a picture made in Flow fills our photo; null when its shape is so different that the shoes would be cut. */
export function fromFlow(width, height, { width: pw, height: ph }) {
  const ratio = pw / ph;
  if (width / height < ratio * 0.9 || width / height > ratio * 1.1) return null;
  const w = Math.min(width, Math.round(height * ratio));
  const h = Math.min(height, Math.round(width / ratio));
  return { x: Math.floor((width - w) / 2), y: Math.floor((height - h) / 2), w, h };
}
