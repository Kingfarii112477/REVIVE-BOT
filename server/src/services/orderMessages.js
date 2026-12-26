/**
 * Fixed customer messages for the order workflow (English, Roman Urdu, Urdu).
 * Payment details, summaries and confirmations are always built here from database values,
 * never written by the AI, so amounts and account details cannot be invented or altered.
 */
import { formatPKRCode as pkr } from '../lib/format.js';
import { normalizeLanguage } from '../lib/language.js';
import { formatPhone } from '../lib/phone.js';

/** Template language for a customer: en, ur or roman_urdu. */
export function messageLanguage(customer) {
  const l = normalizeLanguage(customer?.language);
  if (l === 'ur' || l === 'ps' || l === 'fa' || l === 'brh') return 'ur';
  if (l === 'roman_urdu') return 'roman_urdu';
  return 'en';
}

const T = {
  en: {
    size: 'Size', qty: 'Quantity',
    termsTitle: (n) => `🧾 *Order ${n} – payment terms*`,
    termsAdvance: (a, m) => `🚚 Delivery charge: *${pkr(a)}* – paid *in advance* via ${m}`,
    termsCod: (c) => `💵 Product price: *${pkr(c)}* – paid in *cash on delivery (COD)* to the rider`,
    bundle: (d, n) => `🎁 Bundle offer (${n} pairs together): −${pkr(d)}`,
    termsTotal: (t, a, c) => `Total: ${pkr(t)} (${pkr(a)} now + ${pkr(c)} on delivery)`,
    termsAsk: (m) => `Do you agree? Tap *✅ I AGREE* to get the ${m} payment details.`,
    detailsTitle: (m, n) => `💳 *${m} payment details* – Order ${n}`,
    detailsSend: (a) => `Please send *${pkr(a)}* (advance delivery charge) to:`,
    bank: 'Bank', title: 'Account title', number: 'Account number',
    detailsAfter: 'After paying, send here:\n1️⃣ the payment screenshot\n2️⃣ the transaction ID (TID)',
    noPin: '⚠️ REVIVE PK will never ask for your PIN, OTP or password. Do not share them with anyone.',
    detailsCod: (c) => `The product price ${pkr(c)} is paid in cash when the parcel arrives.`,
    detailsAgain: (n) => `The payment details for order ${n} are in the message above. After paying, please send the screenshot and the transaction ID (TID) here.`,
    proofReceived: (n) => `✅ Thank you! The payment screenshot for order ${n} is received. Our team will check the payment in the account and then send your order summary.`,
    needRef: 'Please also type the transaction ID (TID) from the receipt.',
    refReceived: (r, n) => `✅ Transaction ID ${r} is noted for order ${n}. Our team will check the payment and then send your order summary.`,
    needProof: 'Please also send the payment screenshot.',
    duplicate: (o, a, n) => `⚠️ This payment was already used for order ${o}. Every new order needs a new ${pkr(a)} payment. Please pay for order ${n} and send the new screenshot and transaction ID.`,
    rejected: (n, r) => `❌ We could not verify the payment for order ${n}: ${r}\nPlease check and send a new screenshot and transaction ID. If you need help, reply here.`,
    summaryTitle: (n) => `🧾 *ORDER SUMMARY*\n🆔 Order ID: *${n}*`,
    productPrice: 'Product price', sku: 'SKU',
    shippingPaid: (a) => `🚚 Shipping (paid in advance): ${pkr(a)} ✅`,
    codPayable: (c) => `💵 Payable on delivery (COD): *${pkr(c)}*`,
    name: 'Name', phone: 'Phone', address: 'Address',
    verified: '✅ Payment verification: *VERIFIED* by REVIVE PK',
    summaryAsk: 'Please check everything. Tap *✅ CONFIRM ORDER* to place the order, or *✏️ CHANGE DETAILS* to edit.',
    confirmed: (n, a, c) => `🎉 *Order ${n} confirmed!* JazakAllah for shopping with REVIVE PK ♻️\n\n🚚 Delivery charge ${pkr(a)}: paid ✅\n💵 Please keep *${pkr(c)}* in cash for the rider.\n\nWe will message you when your parcel is dispatched. 📦`,
    change: (n) => `Sure ✏️ What would you like to change in order ${n}? (name, phone, address, city, size or product)`,
    stale: (n) => `This order summary is out of date. Please use the latest summary for order ${n}.`,
    already: (n) => `✅ Order ${n} is already confirmed.`,
    soldOut: (s, a) => `Sorry 🙏 ${s} was sold out just before your confirmation. Our team will contact you right away about your ${pkr(a)} payment or another pair.`,
    notReady: (n) => `Order ${n} is not ready for confirmation yet. Our team will send the order summary after the payment is verified.`,
    status: {
      preparing_dispatch: (o) => `📦 Your REVIVE PK order ${o.order_number} is being prepared for dispatch.`,
      dispatched: (o) => `🚚 Your REVIVE PK order ${o.order_number} has been dispatched${o.courier ? ` via ${o.courier}` : ''}.${o.tracking_number ? `\nTracking number: ${o.tracking_number}` : ''}\nPlease keep ${pkr(o.cod_amount)} ready for the rider.`,
      in_transit: (o) => `🚚 Your REVIVE PK order ${o.order_number} is on the way.${o.tracking_number ? ` Tracking number: ${o.tracking_number}` : ''}`,
      delivered: (o) => `🎉 Your REVIVE PK order ${o.order_number} has been delivered. We hope you love it! ♻️`,
      cancelled: (o) => `Your REVIVE PK order ${o.order_number} has been cancelled. Reply here if you have any questions.`,
      returned: (o) => `Your REVIVE PK order ${o.order_number} has been marked as returned. Reply here if you have any questions.`,
      confirmed: (o) => `✅ Your REVIVE PK order ${o.order_number} is confirmed.`,
    },
  },
  roman_urdu: {
    size: 'Size', qty: 'Quantity',
    termsTitle: (n) => `🧾 *Order ${n} – payment ki tafseel*`,
    termsAdvance: (a, m) => `🚚 Delivery charges: *${pkr(a)}* – *advance* mein ${m} se`,
    termsCod: (c) => `💵 Joote ki qeemat: *${pkr(c)}* – parcel milne par rider ko *cash (COD)*`,
    bundle: (d, n) => `🎁 Bundle offer (${n} joote ek saath): −${pkr(d)}`,
    termsTotal: (t, a, c) => `Total: ${pkr(t)} (abhi ${pkr(a)} + delivery par ${pkr(c)})`,
    termsAsk: (m) => `Kya aap mutafiq hain? *✅ I AGREE* dabayein, ${m} ki payment details bhej di jayengi.`,
    detailsTitle: (m, n) => `💳 *${m} payment details* – Order ${n}`,
    detailsSend: (a) => `Meherbani karke *${pkr(a)}* (advance delivery charges) is account mein bhejein:`,
    bank: 'Bank', title: 'Account title', number: 'Account number',
    detailsAfter: 'Payment ke baad yahan bhejein:\n1️⃣ payment ka screenshot\n2️⃣ transaction ID (TID)',
    noPin: '⚠️ REVIVE PK kabhi aap se PIN, OTP ya password nahi maangta. Yeh kisi ko na batayein.',
    detailsCod: (c) => `Joote ki qeemat ${pkr(c)} parcel milne par cash mein ada hogi.`,
    detailsAgain: (n) => `Order ${n} ki payment details upar wale message mein hain. Payment ke baad screenshot aur transaction ID (TID) yahan bhej dein.`,
    proofReceived: (n) => `✅ Shukriya! Order ${n} ka payment screenshot mil gaya hai. Hamari team account mein payment check karegi, phir aap ko order summary bheji jayegi.`,
    needRef: 'Meherbani karke receipt wala transaction ID (TID) bhi likh kar bhej dein.',
    refReceived: (r, n) => `✅ Transaction ID ${r} order ${n} ke liye note kar liya gaya hai. Team payment check kar ke order summary bhejegi.`,
    needProof: 'Meherbani karke payment ka screenshot bhi bhej dein.',
    duplicate: (o, a, n) => `⚠️ Yeh payment pehle hi order ${o} ke liye istemal ho chuki hai. Har naye order ke liye nayi ${pkr(a)} payment zaroori hai. Meherbani karke order ${n} ki payment kar ke naya screenshot aur transaction ID bhejein.`,
    rejected: (n, r) => `❌ Order ${n} ki payment verify nahi ho saki: ${r}\nMeherbani karke check kar ke naya screenshot aur transaction ID bhejein. Madad chahiye to yahan reply karein.`,
    summaryTitle: (n) => `🧾 *ORDER SUMMARY*\n🆔 Order ID: *${n}*`,
    productPrice: 'Qeemat', sku: 'SKU',
    shippingPaid: (a) => `🚚 Delivery charges (advance ada): ${pkr(a)} ✅`,
    codPayable: (c) => `💵 Delivery par cash (COD): *${pkr(c)}*`,
    name: 'Naam', phone: 'Phone', address: 'Address',
    verified: '✅ Payment verification: *VERIFIED* (REVIVE PK team)',
    summaryAsk: 'Meherbani karke sab check kar lein. Order lagane ke liye *✅ CONFIRM ORDER* dabayein, ya tabdeeli ke liye *✏️ CHANGE DETAILS*.',
    confirmed: (n, a, c) => `🎉 *Order ${n} confirm ho gaya!* REVIVE PK se khareedari ka shukriya ♻️\n\n🚚 Delivery charges ${pkr(a)}: ada ho chuke ✅\n💵 Rider ke liye *${pkr(c)}* cash tayyar rakhein.\n\nParcel dispatch hone par aap ko message kar diya jayega. 📦`,
    change: (n) => `Zaroor ✏️ Order ${n} mein kya tabdeel karna hai? (naam, phone, address, city, size ya product)`,
    stale: (n) => `Yeh order summary purani hai. Meherbani karke order ${n} ki nayi summary istemal karein.`,
    already: (n) => `✅ Order ${n} pehle hi confirm ho chuka hai.`,
    soldOut: (s, a) => `Maazrat 🙏 ${s} aap ke confirm karne se pehle hi bik gaya. Hamari team foran aap se ${pkr(a)} payment ya kisi aur pair ke baare mein raabta karegi.`,
    notReady: (n) => `Order ${n} abhi confirm ke liye tayyar nahi. Payment verify hone ke baad team order summary bhejegi.`,
    status: {
      preparing_dispatch: (o) => `📦 Aap ka REVIVE PK order ${o.order_number} dispatch ke liye tayyar ho raha hai.`,
      dispatched: (o) => `🚚 Aap ka REVIVE PK order ${o.order_number} dispatch ho gaya hai${o.courier ? ` (${o.courier})` : ''}.${o.tracking_number ? `\nTracking number: ${o.tracking_number}` : ''}\nRider ke liye ${pkr(o.cod_amount)} tayyar rakhein.`,
      in_transit: (o) => `🚚 Aap ka REVIVE PK order ${o.order_number} raste mein hai.${o.tracking_number ? ` Tracking number: ${o.tracking_number}` : ''}`,
      delivered: (o) => `🎉 Aap ka REVIVE PK order ${o.order_number} deliver ho gaya hai. Umeed hai aap ko pasand aaya! ♻️`,
      cancelled: (o) => `Aap ka REVIVE PK order ${o.order_number} cancel kar diya gaya hai. Koi sawal ho to yahan reply karein.`,
      returned: (o) => `Aap ka REVIVE PK order ${o.order_number} return mark kar diya gaya hai. Koi sawal ho to yahan reply karein.`,
      confirmed: (o) => `✅ Aap ka REVIVE PK order ${o.order_number} confirm ho gaya hai.`,
    },
  },
  ur: {
    size: 'سائز', qty: 'تعداد',
    termsTitle: (n) => `🧾 *آرڈر ${n} – ادائیگی کی تفصیل*`,
    termsAdvance: (a, m) => `🚚 ڈیلیوری چارجز: *${pkr(a)}* – ${m} کے ذریعے *ایڈوانس*`,
    termsCod: (c) => `💵 جوتے کی قیمت: *${pkr(c)}* – پارسل ملنے پر رائیڈر کو *کیش (COD)*`,
    bundle: (d, n) => `🎁 بنڈل آفر (${n} جوڑے ایک ساتھ): −${pkr(d)}`,
    termsTotal: (t, a, c) => `کل رقم: ${pkr(t)} (ابھی ${pkr(a)} + ڈیلیوری پر ${pkr(c)})`,
    termsAsk: (m) => `کیا آپ متفق ہیں؟ *✅ I AGREE* دبائیں، ${m} کی پیمنٹ تفصیلات بھیج دی جائیں گی۔`,
    detailsTitle: (m, n) => `💳 *${m} پیمنٹ کی تفصیلات* – آرڈر ${n}`,
    detailsSend: (a) => `براہِ کرم *${pkr(a)}* (ایڈوانس ڈیلیوری چارجز) اس اکاؤنٹ میں بھیجیں:`,
    bank: 'بینک', title: 'اکاؤنٹ ٹائٹل', number: 'اکاؤنٹ نمبر',
    detailsAfter: 'ادائیگی کے بعد یہاں بھیجیں:\n1️⃣ پیمنٹ کا اسکرین شاٹ\n2️⃣ ٹرانزیکشن آئی ڈی (TID)',
    noPin: '⚠️ REVIVE PK کبھی آپ سے PIN، OTP یا پاس ورڈ نہیں مانگتا۔ یہ کسی کو نہ بتائیں۔',
    detailsCod: (c) => `جوتے کی قیمت ${pkr(c)} پارسل ملنے پر کیش میں ادا ہوگی۔`,
    detailsAgain: (n) => `آرڈر ${n} کی پیمنٹ تفصیلات اوپر والے میسج میں ہیں۔ ادائیگی کے بعد اسکرین شاٹ اور ٹرانزیکشن آئی ڈی (TID) یہاں بھیج دیں۔`,
    proofReceived: (n) => `✅ شکریہ! آرڈر ${n} کا پیمنٹ اسکرین شاٹ موصول ہو گیا ہے۔ ہماری ٹیم اکاؤنٹ میں پیمنٹ چیک کرے گی، پھر آپ کو آرڈر سمری بھیجی جائے گی۔`,
    needRef: 'براہِ کرم رسید والا ٹرانزیکشن آئی ڈی (TID) بھی لکھ کر بھیج دیں۔',
    refReceived: (r, n) => `✅ ٹرانزیکشن آئی ڈی ${r} آرڈر ${n} کے لیے نوٹ کر لی گئی ہے۔ ٹیم پیمنٹ چیک کر کے آرڈر سمری بھیجے گی۔`,
    needProof: 'براہِ کرم پیمنٹ کا اسکرین شاٹ بھی بھیج دیں۔',
    duplicate: (o, a, n) => `⚠️ یہ پیمنٹ پہلے ہی آرڈر ${o} کے لیے استعمال ہو چکی ہے۔ ہر نئے آرڈر کے لیے نئی ${pkr(a)} پیمنٹ ضروری ہے۔ براہِ کرم آرڈر ${n} کی پیمنٹ کر کے نیا اسکرین شاٹ اور ٹرانزیکشن آئی ڈی بھیجیں۔`,
    rejected: (n, r) => `❌ آرڈر ${n} کی پیمنٹ کی تصدیق نہیں ہو سکی: ${r}\nبراہِ کرم چیک کر کے نیا اسکرین شاٹ اور ٹرانزیکشن آئی ڈی بھیجیں۔ مدد چاہیے تو یہاں جواب دیں۔`,
    summaryTitle: (n) => `🧾 *آرڈر سمری*\n🆔 آرڈر نمبر: *${n}*`,
    productPrice: 'قیمت', sku: 'SKU',
    shippingPaid: (a) => `🚚 ڈیلیوری چارجز (ایڈوانس ادا): ${pkr(a)} ✅`,
    codPayable: (c) => `💵 ڈیلیوری پر کیش (COD): *${pkr(c)}*`,
    name: 'نام', phone: 'فون', address: 'پتہ',
    verified: '✅ پیمنٹ کی تصدیق: *VERIFIED* (REVIVE PK ٹیم)',
    summaryAsk: 'براہِ کرم سب کچھ چیک کر لیں۔ آرڈر لگانے کے لیے *✅ CONFIRM ORDER* دبائیں، یا تبدیلی کے لیے *✏️ CHANGE DETAILS*۔',
    confirmed: (n, a, c) => `🎉 *آرڈر ${n} کنفرم ہو گیا!* REVIVE PK سے خریداری کا شکریہ ♻️\n\n🚚 ڈیلیوری چارجز ${pkr(a)}: ادا ہو چکے ✅\n💵 رائیڈر کے لیے *${pkr(c)}* کیش تیار رکھیں۔\n\nپارسل ڈسپیچ ہونے پر آپ کو میسج کر دیا جائے گا۔ 📦`,
    change: (n) => `ضرور ✏️ آرڈر ${n} میں کیا تبدیل کرنا ہے؟ (نام، فون، پتہ، شہر، سائز یا پروڈکٹ)`,
    stale: (n) => `یہ آرڈر سمری پرانی ہے۔ براہِ کرم آرڈر ${n} کی نئی سمری استعمال کریں۔`,
    already: (n) => `✅ آرڈر ${n} پہلے ہی کنفرم ہو چکا ہے۔`,
    soldOut: (s, a) => `معذرت 🙏 ${s} آپ کے کنفرم کرنے سے پہلے ہی فروخت ہو گیا۔ ہماری ٹیم فوراً آپ سے ${pkr(a)} پیمنٹ یا کسی اور جوڑی کے بارے میں رابطہ کرے گی۔`,
    notReady: (n) => `آرڈر ${n} ابھی کنفرمیشن کے لیے تیار نہیں۔ پیمنٹ کی تصدیق کے بعد ٹیم آرڈر سمری بھیجے گی۔`,
    status: {
      preparing_dispatch: (o) => `📦 آپ کا REVIVE PK آرڈر ${o.order_number} ڈسپیچ کے لیے تیار ہو رہا ہے۔`,
      dispatched: (o) => `🚚 آپ کا REVIVE PK آرڈر ${o.order_number} ڈسپیچ ہو گیا ہے${o.courier ? ` (${o.courier})` : ''}۔${o.tracking_number ? `\nٹریکنگ نمبر: ${o.tracking_number}` : ''}\nرائیڈر کے لیے ${pkr(o.cod_amount)} تیار رکھیں۔`,
      in_transit: (o) => `🚚 آپ کا REVIVE PK آرڈر ${o.order_number} راستے میں ہے۔${o.tracking_number ? ` ٹریکنگ نمبر: ${o.tracking_number}` : ''}`,
      delivered: (o) => `🎉 آپ کا REVIVE PK آرڈر ${o.order_number} ڈیلیور ہو گیا ہے۔ امید ہے آپ کو پسند آیا! ♻️`,
      cancelled: (o) => `آپ کا REVIVE PK آرڈر ${o.order_number} منسوخ کر دیا گیا ہے۔ کوئی سوال ہو تو یہاں جواب دیں۔`,
      returned: (o) => `آپ کا REVIVE PK آرڈر ${o.order_number} واپسی (return) کے طور پر درج ہو گیا ہے۔ کوئی سوال ہو تو یہاں جواب دیں۔`,
      confirmed: (o) => `✅ آپ کا REVIVE PK آرڈر ${o.order_number} کنفرم ہو گیا ہے۔`,
    },
  },
};

export function t(lang) {
  return T[lang] || T.en;
}

const pairCount = (order) => order.items.reduce((n, i) => n + Number(i.quantity || 0), 0);
/** The bundle-offer line, or null when the order has no bundle discount. */
function bundleLine(order, L) {
  return Number(order.bundle_discount) > 0 ? L.bundle(order.bundle_discount, pairCount(order)) : null;
}

function itemLine(i, L) {
  return `👟 ${i.product_name} (${i.sku})${i.size ? ` – ${L.size} ${i.size}` : ''} × ${i.quantity}`;
}

export function paymentTermsText(order, account, lang) {
  const L = t(lang);
  return [
    L.termsTitle(order.order_number), '',
    ...order.items.map((i) => itemLine(i, L)),
    bundleLine(order, L), '',
    L.termsAdvance(order.advance_amount, account.method),
    L.termsCod(order.cod_amount), '',
    L.termsTotal(order.total, order.advance_amount, order.cod_amount), '',
    L.termsAsk(account.method),
  ].filter((x) => x !== null).join('\n');
}

export const TERMS_BUTTONS = (order) => [
  { id: `agree_terms:${order.order_number}`, title: '✅ I AGREE' },
  { id: `change_order:${order.order_number}`, title: '✏️ CHANGE ORDER' },
];

export function paymentDetailsText(order, account, lang) {
  const L = t(lang);
  return [
    L.detailsTitle(account.method, order.order_number), '',
    L.detailsSend(order.advance_amount),
    account.bank ? `🏦 ${L.bank}: ${account.bank}` : null,
    `👤 ${L.title}: ${account.title}`,
    `🔢 ${L.number}: ${account.number}`, '',
    L.detailsAfter,
    account.instructions ? `\n${account.instructions}` : null, '',
    L.noPin,
    L.detailsCod(order.cod_amount),
  ].filter((x) => x !== null).join('\n');
}

export function summaryText(order, lang) {
  const L = t(lang);
  const items = order.items.flatMap((i) => [
    `👟 ${i.product_name}`,
    `🔖 ${L.sku}: ${i.sku}`,
    i.size ? `📏 ${L.size}: ${i.size}` : null,
    `🔢 ${L.qty}: ${i.quantity}`,
    `💰 ${L.productPrice}: ${pkr(i.line_total)}`,
    '',
  ]).filter((x) => x !== null);
  const address = [order.address, order.city, order.province, order.postal_code].filter(Boolean).join(', ');
  return [
    L.summaryTitle(order.order_number), '',
    ...items,
    ...(bundleLine(order, L) ? [bundleLine(order, L)] : []),
    L.shippingPaid(order.advance_amount),
    L.codPayable(order.cod_amount), '',
    `👤 ${L.name}: ${order.customer_name}`,
    `📞 ${L.phone}: ${formatPhone(order.phone)}`,
    `📍 ${L.address}: ${address}`, '',
    L.verified,
    L.summaryAsk,
  ].join('\n');
}

export const SUMMARY_BUTTONS = (order, version) => [
  { id: `order_confirm:${order.order_number}:v${version}`, title: '✅ CONFIRM ORDER' },
  { id: `order_change:${order.order_number}:v${version}`, title: '✏️ CHANGE DETAILS' },
];

/** Dispatch slip for the team (English). */
export function dispatchSlipText(order, payment) {
  const address = [order.address, order.city, order.province, order.postal_code].filter(Boolean).join(', ');
  return [
    `📦 *CONFIRMED ORDER ${order.order_number}* – ready for dispatch`,
    ...order.items.map((i) => `• ${i.product_name} (${i.sku})${i.size ? ` size ${i.size}` : ''} × ${i.quantity}`),
    Number(order.bundle_discount) > 0 ? `🎁 Bundle discount: −${pkr(order.bundle_discount)} (already taken off the COD amount)` : null,
    `💵 Collect on delivery (COD): ${pkr(order.cod_amount)}`,
    `🚚 Advance ${pkr(order.advance_amount)}: verified${payment?.transaction_ref_norm ? ` (TID ${payment.transaction_ref_norm})` : ''}`,
    `👤 ${order.customer_name} · 📞 ${formatPhone(order.phone)}${order.whatsapp_number && order.whatsapp_number !== order.phone ? ` · WhatsApp ${formatPhone(order.whatsapp_number)}` : ''}`,
    `📍 ${address}`,
  ].filter((x) => x !== null).join('\n');
}

export function statusUpdateText(order, lang) {
  const fn = t(lang).status[order.status];
  return fn ? fn(order) : null;
}

const choice = (amounts, or) => amounts.map((a) => `*${pkr(a)}*`).join(` ${or} `);

const W = {
  en: {
    lot: '🎥 REVIVE PK wholesale lot',
    title: '📦 *Wholesale order: how it works*',
    steps: (a) => `1️⃣ Send the token money: ${choice(a, 'or')}${a.length > 1 ? ', whichever you prefer' : ''}.\n2️⃣ Once the token is received, we show you the stock.\n3️⃣ If you like it, we book it with TCS (bilty). The remaining payment is due in full as soon as you get the tracking ID.\n↩️ If you do not like it, your token money is refunded in full.`,
    pay: (m) => `💳 *${m} details for the token*`,
    after: 'After paying, please send the screenshot and the transaction ID (TID) here.',
    proof: '✅ Thank you, the payment screenshot is received. Our team will check the account and reply here.',
    reference: (r) => `✅ Transaction ID ${r} is noted for your payment. Our team will check the account and reply here.`,
    received: (a) => `✅ Your ${pkr(a)} token is received. We are now sending you the video of the stock here.\n\nIf you like it, tell us here and we will book it with TCS. The remaining payment is due when you get the tracking ID. If you do not like it, the full token is refunded.`,
    shipped: (n) => `🚚 Your stock is booked with TCS.\nTracking ID: *${n}*`,
    balance: (a) => `Please send the remaining payment of *${pkr(a)}* now to:`,
    paid: (a) => `✅ Your payment of ${pkr(a)} is received. Thank you for your wholesale order.`,
    refunded: (a) => `↩️ Your ${pkr(a)} token has been returned. You are welcome any time.`,
    rejected: 'We could not find your payment in the account. Please check it and send the screenshot and transaction ID (TID) again.',
  },
  roman_urdu: {
    lot: '🎥 REVIVE PK wholesale lot',
    title: '📦 *Wholesale order ka tareeqa*',
    steps: (a) => `1️⃣ Token money bhej dein: ${choice(a, 'ya')}${a.length > 1 ? ', jo aap ki marzi' : ''}.\n2️⃣ Token milte hi stock aap ko dikhaya jayega.\n3️⃣ Pasand aaye to TCS se bilty kara di jayegi. Tracking ID milte hi baqi poori payment karni hogi.\n↩️ Pasand na aaye to token money poori refund kar di jayegi.`,
    pay: (m) => `💳 *Token ke liye ${m} details*`,
    after: 'Payment ke baad screenshot aur transaction ID (TID) yahan bhej dein.',
    proof: '✅ Shukriya, payment ka screenshot mil gaya. Team account check kar ke yahin batayegi.',
    reference: (r) => `✅ Transaction ID ${r} note kar li hai. Team account check kar ke yahin batayegi.`,
    received: (a) => `✅ Aap ka ${pkr(a)} token mil gaya hai. Stock ki video ab yahin bheji ja rahi hai.\n\nPasand aaye to yahin bata dein, hum TCS se bilty kara denge. Baqi payment tracking ID milte hi karni hogi. Pasand na aaye to token poora refund.`,
    shipped: (n) => `🚚 Aap ka maal TCS se book ho gaya hai.\nTracking ID: *${n}*`,
    balance: (a) => `Baraye meherbani baqi *${pkr(a)}* ki poori payment abhi is account mein bhej dein:`,
    paid: (a) => `✅ Aap ki ${pkr(a)} ki payment mil gayi hai. Wholesale order ka shukriya.`,
    refunded: (a) => `↩️ Aap ka ${pkr(a)} token wapas bhej diya gaya hai. Jab chahein dobara rabta karein.`,
    rejected: 'Aap ki payment account mein nahi mili. Baraye meherbani check kar ke screenshot aur transaction ID (TID) dobara bhej dein.',
  },
  ur: {
    lot: '🎥 REVIVE PK ہول سیل لاٹ',
    title: '📦 *ہول سیل آرڈر کا طریقہ*',
    steps: (a) => `1️⃣ ٹوکن منی بھیج دیں: ${choice(a, 'یا')}${a.length > 1 ? '، جو آپ کی مرضی' : ''}۔\n2️⃣ ٹوکن ملتے ہی اسٹاک آپ کو دکھایا جائے گا۔\n3️⃣ پسند آئے تو TCS سے بلٹی کرا دی جائے گی۔ ٹریکنگ آئی ڈی ملتے ہی باقی پوری ادائیگی کرنی ہوگی۔\n↩️ پسند نہ آئے تو ٹوکن منی پوری واپس کر دی جائے گی۔`,
    pay: (m) => `💳 *ٹوکن کے لیے ${m} کی تفصیل*`,
    after: 'ادائیگی کے بعد اسکرین شاٹ اور ٹرانزیکشن آئی ڈی (TID) یہاں بھیج دیں۔',
    proof: '✅ شکریہ، ادائیگی کا اسکرین شاٹ مل گیا۔ ٹیم اکاؤنٹ چیک کر کے یہیں بتائے گی۔',
    reference: (r) => `✅ ٹرانزیکشن آئی ڈی ${r} نوٹ کر لی ہے۔ ٹیم اکاؤنٹ چیک کر کے یہیں بتائے گی۔`,
    received: (a) => `✅ آپ کا ${pkr(a)} ٹوکن مل گیا ہے۔ اسٹاک کی ویڈیو اب یہیں بھیجی جا رہی ہے۔\n\nپسند آئے تو یہیں بتا دیں، ہم TCS سے بلٹی کرا دیں گے۔ باقی ادائیگی ٹریکنگ آئی ڈی ملتے ہی کرنی ہوگی۔ پسند نہ آئے تو ٹوکن پورا واپس۔`,
    shipped: (n) => `🚚 آپ کا مال TCS سے بک ہو گیا ہے۔\nٹریکنگ آئی ڈی: *${n}*`,
    balance: (a) => `براہ کرم باقی *${pkr(a)}* کی پوری ادائیگی ابھی اس اکاؤنٹ میں بھیج دیں:`,
    paid: (a) => `✅ آپ کی ${pkr(a)} کی ادائیگی مل گئی ہے۔ ہول سیل آرڈر کا شکریہ۔`,
    refunded: (a) => `↩️ آپ کا ${pkr(a)} ٹوکن واپس بھیج دیا گیا ہے۔ جب چاہیں دوبارہ رابطہ کریں۔`,
    rejected: 'آپ کی ادائیگی اکاؤنٹ میں نہیں ملی۔ براہ کرم چیک کر کے اسکرین شاٹ اور ٹرانزیکشن آئی ڈی (TID) دوبارہ بھیج دیں۔',
  },
};
export const wholesaleMessages = (lang) => W[lang] || W.en;

const accountLines = (account, L) => [
  account.bank ? `🏦 ${L.bank}: ${account.bank}` : null,
  `👤 ${L.title}: ${account.title}`,
  `🔢 ${L.number}: ${account.number}`,
];
const lines = (list) => list.filter((x) => x !== null).join('\n');

/** How a wholesale order works, with the account for the refundable token (amounts: what the buyer can choose from). */
export function wholesaleTokenText(amounts, account, lang) {
  const w = wholesaleMessages(lang);
  const L = t(lang);
  return lines([w.title, '', w.steps(amounts), '', w.pay(account.method), ...accountLines(account, L), '', w.after, '', L.noPin]);
}

/** The stock is booked with TCS: tracking ID and the remaining payment, due now. */
export function wholesaleBalanceText({ tracking, amount }, account, lang) {
  const w = wholesaleMessages(lang);
  const L = t(lang);
  return lines([w.shipped(tracking), '', w.balance(amount), `💳 ${account.method}`, ...accountLines(account, L), '', w.after, '', L.noPin]);
}
