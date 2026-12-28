/**
 * Bundle offer: pairs bought together in one order get the discount the owner set for 2 pairs or for 3+ pairs,
 * but never so much that the order's profit margin falls under the owner's minimum.
 *   margin = (price paid − purchase cost) ÷ price paid
 * Every pair needs a purchase (cost) price; without one the margin can't be checked, so no discount is given.
 * The discount is rounded down to whole PKR 10.
 */
export function bundleOffer(items, settings) {
  const pairs = items.reduce((s, i) => s + (Number(i.quantity) || 0), 0);
  const none = (reason) => ({ pairs, discount: 0, percent: 0, reason });
  if (!settings.bundle_enabled) return none('off');
  if (pairs < 2) return none('one_pair');
  const tier = Number(pairs >= 3 ? settings.bundle_three_pairs_percent : settings.bundle_two_pairs_percent) || 0;
  if (tier <= 0) return none('no_offer');
  if (items.some((i) => i.purchase_price === null || i.purchase_price === undefined || i.purchase_price === '')) {
    return none('missing_purchase_price');
  }
  const price = items.reduce((s, i) => s + Number(i.unit_price) * Number(i.quantity), 0);
  const cost = items.reduce((s, i) => s + Number(i.purchase_price) * Number(i.quantity), 0);
  const minMargin = Number(settings.min_profit_margin_percent) / 100;
  if (!(price > 0) || !(minMargin < 1)) return none('margin');
  const wanted = Math.floor((price * tier) / 100 / 10) * 10;
  const allowed = Math.floor((price - cost / (1 - minMargin)) / 10) * 10;
  const discount = Math.max(0, Math.min(wanted, allowed));
  if (discount <= 0) return none('margin');
  return { pairs, discount, percent: Math.round((discount / price) * 1000) / 10, reason: discount < wanted ? 'capped_by_margin' : 'ok' };
}

/** Profit margin (0–1) of what the customer pays, or null without purchase prices. */
export function orderMargin(items, discount = 0) {
  if (items.some((i) => i.purchase_price === null || i.purchase_price === undefined)) return null;
  const price = items.reduce((s, i) => s + Number(i.unit_price) * Number(i.quantity), 0) - discount;
  const cost = items.reduce((s, i) => s + Number(i.purchase_price) * Number(i.quantity), 0);
  return price > 0 ? (price - cost) / price : null;
}
