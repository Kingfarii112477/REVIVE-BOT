// The shop of this commit for the emulator (http://10.0.2.2:8080/shop/): real files, a few made-up pairs, the real rule for news.
// POST /__lower makes the first pair cheaper, GET /__asked tells what the app sent in the background.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WIDTH } from '../netlify/public/shop/eye/look.js';
import { newsFor } from '../server/src/services/shopNews.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../netlify/public');
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', webp: 'image/webp', png: 'image/png', mp3: 'audio/mpeg', svg: 'image/svg+xml', bin: 'application/octet-stream' };
const section = (id, title) => ({ id, type: id, ...(title ? { title } : {}) });
const products = ['Trial Runner', 'Trial Walker', 'Trial Court'].map((name, i) => ({
  sku: `T-${i + 1}`, name, brand: 'Trial', gender: 'men', type: 'Running Shoes', color: ['Black', 'White', 'Blue'][i], material: null, sizes: ['42'], eur: ['42'], condition: 'A-grade', condition_notes: null,
  description: 'Made up for a test.', price: 9000 + i * 1000, was: null, several: false, images: ['/shop/img/hero.webp', '/shop/img/wholesale.webp'], video: null, spin: null, studio: false, added_at: new Date().toISOString(),
}));
const catalog = () => ({
  home: { hero: { title: 'Trial shop', text: '', buttons: [], media: { type: 'image', url: '/shop/img/hero.webp' } }, sections: [section('discover', 'Find your pair'), section('arrivals', 'New arrivals')] },
  terms: { whatsapp: '923000000000', delivery_charge: 500, payment_method: 'Trial', wholesale: { price: null, min_pairs: 20, max_pairs: 100, tokens: [], lot_info: null } }, channel: null, feed: [], popular: [], products, at: new Date().toISOString(),
  features: { statistics: false, stylist: true, photo_search: true, quiz: true, battle: false, reviews: false, login: false, alerts: true, club: null },
});
const noLooks = () => { const head = Buffer.from(JSON.stringify({ width: WIDTH, skus: [] })); const size = Buffer.alloc(4); size.writeUInt32LE(head.length); return Buffer.concat([Buffer.from('LOOK'), size, head]); };
let asked = null;

http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  const send = (status, type, body) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
  const json = (body) => send(200, 'application/json', JSON.stringify(body));
  if (pathname === '/api/shop/catalog') return json(catalog());
  if (pathname === '/api/shop/looks') return send(200, TYPES.bin, noLooks());
  if (pathname === '/api/shop/news') {
    let body = '';
    for await (const part of req) body += part;
    asked = JSON.parse(body);
    return json(newsFor(asked, products));
  }
  if (pathname === '/__lower') { products[0].price -= 1000; return json(products[0].price); }
  if (pathname === '/__asked') return json(asked);
  const file = path.join(root, path.normalize(pathname.endsWith('/') ? `${pathname}index.html` : pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, 'text/plain', 'not here');
  return send(200, TYPES[path.extname(file).slice(1)] || 'application/octet-stream', fs.readFileSync(file));
}).listen(8080, '0.0.0.0', () => console.log('trial shop on port 8080'));
