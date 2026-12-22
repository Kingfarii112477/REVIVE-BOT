// Test harness: real PostgreSQL + local mock HTTP servers standing in for the
// WhatsApp Graph API and Gemini API. The app under test is the real app.
import http from 'node:http';
import crypto from 'node:crypto';

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

export async function startMocks() {
  const graph = { sent: [], reads: [], failNext: 0, cloudinary: [] };
  let outId = 0;
  let cldId = 0;
  const graphServer = await listen(async (req, res) => {
    const raw = await readBody(req);
    res.setHeader('content-type', 'application/json');
    // Stand-in for the Cloudinary upload/destroy API (CLOUDINARY_API_BASE=<mock>/cld).
    if (req.url.startsWith('/cld/')) {
      graph.cloudinary.push({ method: req.method, url: req.url, raw });
      if (req.url.endsWith('/destroy')) return res.end(JSON.stringify({ result: 'ok' }));
      cldId++;
      return res.end(JSON.stringify({
        secure_url: `https://res.cloudinary.com/testcloud/image/upload/v1/revive-pk/products/img${cldId}.jpg`,
        public_id: `revive-pk/products/img${cldId}`,
      }));
    }
    const body = raw ? JSON.parse(raw) : null;
    if (req.headers.authorization !== 'Bearer test-wa-token') {
      res.statusCode = 401;
      return res.end(JSON.stringify({ error: { message: 'bad token', code: 190 } }));
    }
    if (req.method === 'POST' && req.url.endsWith('/messages')) {
      if (body.status === 'read') {
        graph.reads.push(body.message_id);
        return res.end(JSON.stringify({ success: true }));
      }
      if (graph.failNext > 0) {
        graph.failNext--;
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: { message: 'Re-engagement message', code: 131047 } }));
      }
      outId++;
      graph.sent.push(body);
      return res.end(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: `wamid.OUT${outId}` }] }));
    }
    if (req.method === 'GET' && req.url.endsWith('/media-file')) {
      res.setHeader('content-type', 'image/jpeg');
      return res.end(Buffer.from('fake-jpeg-bytes'));
    }
    if (req.method === 'GET' && /\/media-\w+$/.test(req.url)) {
      return res.end(JSON.stringify({ url: `${graph.base}/media-file`, mime_type: 'image/jpeg', id: 'media-1' }));
    }
    if (req.method === 'GET' && req.url.includes('/message_templates')) {
      return res.end(JSON.stringify({ data: [{ name: 'followup_v1', status: 'APPROVED', language: 'en', category: 'MARKETING' }] }));
    }
    if (req.method === 'GET') {
      return res.end(JSON.stringify({ display_phone_number: '+92 300 0000000', verified_name: 'REVIVE PK', quality_rating: 'GREEN' }));
    }
    res.statusCode = 404;
    res.end('{}');
  });

  const gemini = { requests: [], script: [], failWith: null, beforeRespond: null };
  const geminiServer = await listen(async (req, res) => {
    const body = JSON.parse(await readBody(req));
    gemini.requests.push({ url: req.url, key: req.headers['x-goog-api-key'], body });
    if (gemini.beforeRespond) await gemini.beforeRespond(body);
    res.setHeader('content-type', 'application/json');
    if (gemini.failWith) {
      res.statusCode = gemini.failWith;
      return res.end(JSON.stringify({ error: { message: 'mock failure' } }));
    }
    const step = gemini.script.shift();
    if (!step) {
      res.statusCode = 500;
      return res.end(JSON.stringify({ error: { message: 'mock: no scripted response left' } }));
    }
    const parts = typeof step === 'function' ? step(body) : step;
    res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] }));
  });

  graph.base = `http://127.0.0.1:${graphServer.address().port}`;
  return {
    graph,
    gemini,
    graphUrl: `http://127.0.0.1:${graphServer.address().port}`,
    geminiUrl: `http://127.0.0.1:${geminiServer.address().port}/v1beta`,
    close: () => Promise.all([graphServer.close(), geminiServer.close()]),
  };
}

export const APP_SECRET = 'test-app-secret';
export const PHONE_ID = '111222333';

export async function setupApp({ extraEnv } = {}) {
  const mocks = await startMocks();
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL || 'postgres://postgres@localhost:5433/revive_test',
    JWT_SECRET: 'x'.repeat(48),
    ADMIN_EMAIL: 'owner@test.pk',
    ADMIN_PASSWORD: 'correct-horse-battery',
    META_APP_SECRET: APP_SECRET,
    WHATSAPP_VERIFY_TOKEN: 'verify-me',
    WHATSAPP_ACCESS_TOKEN: 'test-wa-token',
    WHATSAPP_PHONE_NUMBER_ID: PHONE_ID,
    WHATSAPP_BUSINESS_ACCOUNT_ID: '999',
    WHATSAPP_API_BASE: mocks.graphUrl,
    GEMINI_API_KEY: 'test-gemini-key',
    GEMINI_API_BASE: mocks.geminiUrl,
    GEMINI_MODEL: 'gemini-test',
    INBOUND_DEBOUNCE_MS: '0',
    ENABLE_SCHEDULER: 'false',
    CRON_SECRET: 'cron-secret-123',
    LOGIN_RATE_LIMIT: '1000',
    ...(extraEnv ? extraEnv(mocks) : {}),
  });
  const { pool } = await import('../src/db/pool.js');
  await pool.query('drop schema if exists public cascade; create schema public;');
  const { migrate } = await import('../src/db/migrate.js');
  await migrate({ log: () => {} });
  const { seedAdmin } = await import('../src/middleware/auth.js');
  await seedAdmin();
  const { createApp } = await import('../src/app.js');
  const server = await new Promise((resolve) => {
    const s = createApp().listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const processor = await import('../src/webhook/processor.js');
  const settings = await import('../src/services/settings.js');

  async function reset() {
    await pool.query(`truncate products, product_images, customers, conversations, messages, orders, order_items,
      order_status_history, wholesale_leads, human_handover, automation_settings, admin_notifications, error_logs restart identity cascade`);
    await pool.query(`select setval('order_number_seq', 1001, false)`);
    settings.invalidateSettings();
    mocks.graph.sent.length = 0;
    mocks.graph.reads.length = 0;
    mocks.graph.cloudinary.length = 0;
    mocks.graph.failNext = 0;
    mocks.gemini.requests.length = 0;
    mocks.gemini.script.length = 0;
    mocks.gemini.failWith = null;
    mocks.gemini.beforeRespond = null;
  }

  let seq = 0;
  /** POST a signed WhatsApp webhook and wait until processing (incl. AI) finished. */
  async function sendWebhook(payload, { sign = true, wait = true } = {}) {
    const raw = JSON.stringify(payload);
    const headers = { 'content-type': 'application/json' };
    if (sign) headers['x-hub-signature-256'] = `sha256=${crypto.createHmac('sha256', APP_SECRET).update(raw).digest('hex')}`;
    const res = await fetch(`${base}/webhook/whatsapp`, { method: 'POST', headers, body: raw });
    if (wait) {
      await new Promise((r) => setTimeout(r, 20));
      await processor.waitForIdle();
    }
    return res;
  }

  function inbound(from, message, { name = 'Ali Khan' } = {}) {
    seq++;
    return {
      object: 'whatsapp_business_account',
      entry: [{
        id: '999',
        changes: [{
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '923000000000', phone_number_id: PHONE_ID },
            contacts: [{ wa_id: from, profile: { name } }],
            messages: [{ from, id: message.id || `wamid.IN${Date.now()}${seq}`, timestamp: String(Math.floor(Date.now() / 1000)), ...message }],
          },
        }],
      }],
    };
  }

  const text = (from, body, opts) => inbound(from, { type: 'text', text: { body } }, opts);

  async function login() {
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@test.pk', password: 'correct-horse-battery' }),
    });
    const cookie = res.headers.get('set-cookie').split(';')[0];
    const api = async (method, path, body) => {
      const r = await fetch(`${base}${path}`, {
        method,
        headers: { cookie, 'x-revive-admin': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await r.json().catch(() => null);
      return { status: r.status, data };
    };
    /** Raw request with the session (multipart uploads, CSV downloads). */
    api.raw = (method, path, body, headers = {}) => fetch(`${base}${path}`, {
      method, headers: { cookie, 'x-revive-admin': '1', ...headers }, body,
    });
    return api;
  }

  async function close() {
    server.close();
    await mocks.close();
    await pool.end();
  }

  return { base, mocks, pool, reset, sendWebhook, inbound, text, login, close, processor };
}

export const call = (name, args) => [{ functionCall: { name, args } }];
export const say = (t) => [{ text: t }];

/** Find a functionResponse for a tool in the last Gemini request. */
export function lastToolResponse(gemini, name) {
  const req = gemini.requests[gemini.requests.length - 1];
  for (const c of [...req.body.contents].reverse()) {
    for (const p of c.parts) if (p.functionResponse?.name === name) return p.functionResponse.response;
  }
  return null;
}
