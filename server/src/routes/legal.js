import express from 'express';
import { config } from '../config.js';

const LAST_UPDATED = '2 January 2027';

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function contactLine() {
  const email = config.privacyContactEmail;
  const wa = 'message us on WhatsApp at the REVIVE PK number you chat with';
  return email
    ? `${wa}, or email <a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>`
    : wa;
}

function privacyPage() {
  const contact = contactLine();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacy Policy · REVIVE PK</title>
<meta name="description" content="How REVIVE PK collects, uses and protects your information on WhatsApp, in our online shop and in our app.">
<link rel="icon" href="/favicon.svg">
<style>
  :root { color-scheme: light dark; --fg: #1d2330; --muted: #5b6475; --bg: #ffffff; --line: #e3e6ec; --accent: #4f8cff; }
  @media (prefers-color-scheme: dark) { :root { --fg: #e8ebf2; --muted: #9aa3b5; --bg: #0b0d12; --line: #232836; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.65 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 760px; margin: 0 auto; padding: 40px 20px 64px; }
  h1 { font-size: 2rem; line-height: 1.2; margin: 0 0 4px; }
  h3 { font-size: 1rem; margin: 20px 0 6px; }
  h2 { font-size: 1.2rem; margin: 32px 0 8px; padding-top: 16px; border-top: 1px solid var(--line); }
  p, li { color: var(--fg); }
  .muted { color: var(--muted); }
  ul { padding-left: 1.2rem; }
  li { margin: 4px 0; }
  a { color: var(--accent); }
  .brand { font-weight: 800; letter-spacing: .04em; margin-bottom: 24px; }
  .brand span { color: var(--accent); }
</style>
</head>
<body>
<main>
  <div class="brand">REVIVE <span>PK</span></div>
  <h1>Privacy Policy</h1>
  <p class="muted">Last updated: ${LAST_UPDATED}</p>

  <p>REVIVE PK sells imported, pre-loved A-grade footwear in Pakistan. This policy explains what information we collect when you contact us on WhatsApp or use our online shop and app, how we use it, who we share it with, and the choices you have.</p>

  <h2>Information we collect</h2>
  <ul>
    <li><strong>WhatsApp details:</strong> your WhatsApp phone number and the profile name you have set.</li>
    <li><strong>Messages:</strong> the messages, photos and other media you send us, and our replies.</li>
    <li><strong>Order details:</strong> your name, phone number, delivery address and city, the items you order and your payment status. Every order needs an advance delivery-charge payment; our team uses the payment screenshot and transaction ID you send to verify it.</li>
    <li><strong>Wholesale enquiries:</strong> business details you share with us, such as your shop name, city and the quantities you are interested in.</li>
    <li><strong>Ad details:</strong> if you message us by tapping one of our ads on Facebook or Instagram, Meta tells us which ad it was. We use this only to see which ads work.</li>
    <li><strong>Preferences:</strong> the language you chat in and whether you have opted out of follow-up messages.</li>
  </ul>
  <h3>In the online shop and the app</h3>
  <ul>
    <li><strong>Without logging in:</strong> your bag, saved pairs, saved searches, size and delivery details stay on your own phone. They reach us only when you send an order on WhatsApp. To check an order before you send it, your phone asks our server about the pairs and sizes in your bag, without your name or address.</li>
    <li><strong>Counts:</strong> we count how often pairs, videos and pages are opened and which words are searched. We store only daily totals, without your name, phone number, location or a device ID.</li>
    <li><strong>Search with a photo:</strong> your photo is compared on your own phone. It is not sent to us or to anyone else.</li>
    <li><strong>“Ask for a shoe”:</strong> most questions are answered by the shop itself. Harder ones are sent, as you wrote them, to Google Gemini. Please do not write personal details there. We do not store the questions.</li>
    <li><strong>Shop account (only if you log in with WhatsApp):</strong> your WhatsApp number, your name, REVIVE Club points, rewards, the customer who invited you, and your login, which ends after 90 days.</li>
    <li><strong>Reviews:</strong> your rating, your words, the name you choose to show and, if you allow it, your photo. After our team has read a review, everyone can see it in the shop.</li>
    <li><strong>Sneaker battle:</strong> your vote with a random number that your phone makes up, so each phone votes once, and a scrambled code of your internet connection that changes every day, so nobody can vote hundreds of times.</li>
    <li><strong>Notifications:</strong> only if you switch them on in the app. Your phone then asks our server about twice a day whether a saved pair got cheaper or a new pair fits a saved search. It sends the saved pairs and searches without your name, number or a device ID, and we do not store them.</li>
  </ul>
  <p>We do not ask for card numbers, passwords or national ID numbers on WhatsApp.</p>

  <h2>How we use it</h2>
  <ul>
    <li>To answer your questions about products, sizes, prices, stock and delivery.</li>
    <li>To take, confirm, deliver and support your orders, and to verify payments.</li>
    <li>To send order updates, and at most one follow-up message within 24 hours of your last message. You can stop follow-ups at any time by sending <strong>STOP</strong>.</li>
    <li>To keep records we need for accounting and to resolve disputes.</li>
  </ul>
  <p>We do not sell your information, and we do not use it for advertising by third parties.</p>

  <h2>Automated replies</h2>
  <p>Our WhatsApp assistant uses artificial intelligence (Google Gemini) to reply to messages. It only quotes prices, sizes and stock from our own product records. A member of our team can read conversations and take over at any time, and you can ask for a person by sending <strong>human</strong>.</p>

  <h2>Who we share it with</h2>
  <p>We share information only with the service providers we need to run our business, and only for the purposes above:</p>
  <ul>
    <li><strong>Meta (WhatsApp Business Platform)</strong>, which delivers messages between you and us.</li>
    <li><strong>Google (Gemini API)</strong>, which processes the text, photos and voice notes you send so the assistant can understand them and reply (voice notes are turned into text).</li>
    <li><strong>Supabase</strong>, which hosts our database.</li>
    <li><strong>Cloudinary</strong>, which stores product photos and videos, and the photos customers add to reviews.</li>
    <li><strong>Netlify</strong>, which hosts our server.</li>
    <li><strong>Courier companies</strong>, which receive your name, phone number and address to deliver your order.</li>
  </ul>
  <p>We may also disclose information if Pakistani law requires it.</p>

  <h2>How long we keep it</h2>
  <p>We keep your chat and customer information while you are an active customer and for as long as we need it to serve you. We keep order records for as long as accounting and legal obligations require. Technical error logs are deleted after 30 days.</p>

  <h2 id="data-deletion">Your choices and deleting your data</h2>
  <ul>
    <li><strong>Stop follow-ups:</strong> send <strong>STOP</strong>. Send <strong>START</strong> to receive them again.</li>
    <li><strong>See or correct your information:</strong> ${contact}.</li>
    <li><strong>Delete your shop account:</strong> open the shop or the app, go to <a href="/shop/#/me">My orders and Club</a>, and choose “Delete my shop account”. Your login, points, rewards and reviews with their photos are deleted at once. You can also ask for it on WhatsApp as described below, without the app.</li>
    <li><strong>Delete your information:</strong> send <strong>DELETE MY DATA</strong> on WhatsApp${config.privacyContactEmail ? ', or email us' : ''}. A member of our team will confirm the request and delete your chat history and customer profile within 30 days. Records of completed orders that we must keep by law are retained, without your chat history, until we are allowed to delete them.</li>
  </ul>

  <h2 id="review-rules">Rules for reviews and photos</h2>
  <p>Only customers who received a pair from us can write a review. By sending one you accept these rules:</p>
  <ul>
    <li>Write about the pair you bought, truthfully and in your own words.</li>
    <li>Not allowed: insults, hate, threats, violence, sexual or illegal content, advertising, links, and private information about you or others.</li>
    <li>Send only photos you took yourself. Everybody who can be recognised in them must agree. No photos of children.</li>
  </ul>
  <p>Our team reads every review before it is shown and refuses what breaks these rules. Good and bad reviews are shown alike. Every shown review has a “Report” button: it hides the review on your phone at once, and our team checks it. Who breaks the rules can lose their shop account.</p>

  <h2>Security</h2>
  <p>Information is sent over encrypted connections. Only authorised REVIVE PK staff can sign in to see customer information, and our database blocks public access.</p>

  <h2>Children</h2>
  <p>Our service is not directed at children under 13, and we do not knowingly collect their information.</p>

  <h2>Changes to this policy</h2>
  <p>If we change this policy, we will update the date at the top of this page.</p>

  <h2>Contact</h2>
  <p>For any privacy question, ${contact}.</p>
</main>
</body>
</html>`;
}

export const legalRouter = express.Router();

legalRouter.get('/privacy', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.type('html').send(privacyPage());
});

// Meta's "User data deletion" field accepts an instructions URL.
legalRouter.get('/data-deletion', (_req, res) => res.redirect(301, '/privacy#data-deletion'));
