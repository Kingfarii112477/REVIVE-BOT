// Test harness: real PostgreSQL + local mock HTTP servers standing in for the
// WhatsApp Graph API and Gemini API. The app under test is the real app.
import http from 'node:http';
import { WebSocketServer } from 'ws';
import crypto from 'node:crypto';

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function readBody(req, { binary = false } = {}) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(binary ? Buffer.concat(chunks) : Buffer.concat(chunks).toString('utf8')));
  });
}

/** A short spoken-like test tone as a 24 kHz mono 16-bit WAV (what Gemini TTS returns). */
export function toneWav(seconds = 1, rate = 24000) {
  const n = Math.round(seconds * rate);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 8000 * (0.6 + 0.4 * Math.sin(i / 900))), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

export async function startMocks() {
  // media: { [mediaId]: { mimeType, buffer } } served by the media download endpoints.
  const graph = { sent: [], reads: [], failNext: 0, cloudinary: [], generate: [], uploads: [], media: {}, failUpload: 0 };
  let outId = 0;
  let cldId = 0;
  let upId = 0;
  const graphServer = await listen(async (req, res) => {
    const bin = await readBody(req, { binary: true });
    const raw = bin.toString('utf8');
    res.setHeader('content-type', 'application/json');
    // A test can answer requests itself (e.g. Facebook / Instagram Graph calls): return undefined to fall through.
    if (graph.handler) {
      const r = await graph.handler(req, new URL(req.url, 'http://mock'), raw);
      if (r !== undefined) {
        res.statusCode = r.status || 200;
        if (r.body !== undefined) {
          res.setHeader('content-type', r.type || 'application/octet-stream');
          return res.end(r.body);
        }
        return res.end(JSON.stringify(r.json ?? r));
      }
    }
    // Media upload (multipart) for outgoing voice notes.
    if (req.method === 'POST' && req.url.endsWith('/media')) {
      if (req.headers.authorization !== 'Bearer test-wa-token') {
        res.statusCode = 401;
        return res.end(JSON.stringify({ error: { message: 'bad token', code: 190 } }));
      }
      if (graph.failUpload > 0) {
        graph.failUpload--;
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: { message: 'Upload failed', code: 131053 } }));
      }
      upId++;
      const type = /name="type"\r\n\r\n([^\r]+)/.exec(raw)?.[1];
      const fileStart = bin.indexOf('\r\n\r\n', bin.indexOf('name="file"')) + 4;
      const boundary = raw.slice(0, raw.indexOf('\r\n'));
      const fileEnd = bin.indexOf(`\r\n${boundary}`, fileStart);
      const file = bin.subarray(fileStart, fileEnd);
      graph.uploads.push({ id: `upmedia-${upId}`, type, bytes: file.length, file, contentType: req.headers['content-type'] });
      graph.media[`upmedia-${upId}`] = { mimeType: type, buffer: file };
      return res.end(JSON.stringify({ id: `upmedia-${upId}` }));
    }
    // Stand-in for the Cloudinary upload/destroy API (CLOUDINARY_API_BASE=<mock>/cld).
    if (req.url.startsWith('/cld/')) {
      graph.cloudinary.push({ method: req.method, url: req.url, raw, auth: req.headers.authorization });
      if (req.url.includes('/generate/')) {
        const next = graph.generate.shift() || { status: 500, body: {} };
        res.statusCode = next.status;
        return res.end(JSON.stringify(next.body));
      }
      if (req.method === 'GET') return res.end(Buffer.from('ai-picture'));
      if (req.url.endsWith('/destroy')) return res.end(JSON.stringify({ result: 'ok' }));
      cldId++;
      return res.end(JSON.stringify({
        secure_url: `https://res.cloudinary.com/testcloud/image/upload/v1/revive-pk/products/img${cldId}.jpg`,
        public_id: `revive-pk/products/img${cldId}`,
        asset_id: `asset${cldId}`,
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
    const fileMatch = /\/media-file\/([\w.-]+)$/.exec(req.url);
    if (req.method === 'GET' && fileMatch && graph.media[fileMatch[1]]) {
      res.setHeader('content-type', graph.media[fileMatch[1]].mimeType);
      return res.end(graph.media[fileMatch[1]].buffer);
    }
    const metaMatch = /\/([\w-]+)$/.exec(req.url);
    if (req.method === 'GET' && metaMatch && graph.media[metaMatch[1]]) {
      const m = graph.media[metaMatch[1]];
      return res.end(JSON.stringify({ url: `${graph.base}/media-file/${metaMatch[1]}`, mime_type: m.mimeType, file_size: m.buffer.length, id: metaMatch[1] }));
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

  // tts: speech requests (Interactions API); ttsFail: [status, ...] answered in order before succeeding.
  const gemini = { requests: [], script: [], hang: 0, failWith: null, failMessage: null, beforeRespond: null, tts: [], ttsFail: [], ttsAudio: null,
    // live: speech requests to the Live API (WebSocket). liveScript: what the next ones do ('quota', 'silent', { transcript, stopAfter }).
    live: [], liveScript: [] };
  const geminiServer = await listen(async (req, res) => {
    const body = JSON.parse(await readBody(req));
    res.setHeader('content-type', 'application/json');
    if (req.url.endsWith('/interactions')) {
      gemini.tts.push({ url: req.url, key: req.headers['x-goog-api-key'], body });
      const fail = gemini.ttsFail.shift();
      if (fail) {
        res.statusCode = fail;
        return res.end(JSON.stringify({ error: { message: fail === 429 ? 'Resource exhausted' : 'mock tts failure' } }));
      }
      const wav = gemini.ttsAudio || toneWav(1.2);
      return res.end(JSON.stringify({ id: 'int-1', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'audio', data: wav.toString('base64'), mime_type: 'audio/wav' }] }] }));
    }
    gemini.requests.push({ url: req.url, key: req.headers['x-goog-api-key'], body });
    if (gemini.hang > 0) { gemini.hang--; return undefined; } // never answers
    if (gemini.beforeRespond) await gemini.beforeRespond(body);
    if (gemini.failWith) {
      res.statusCode = gemini.failWith;
      return res.end(JSON.stringify({ error: { message: gemini.failMessage || 'mock failure' } }));
    }
    const step = gemini.script.shift();
    if (!step) {
      res.statusCode = 500;
      return res.end(JSON.stringify({ error: { message: 'mock: no scripted response left' } }));
    }
    const parts = typeof step === 'function' ? step(body) : step;
    res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] }));
  });

  // Uplift AI speech. fail: [status, ...] answered in order before succeeding.
  const uplift = { requests: [], fail: [], audio: null };
  const upliftServer = await listen(async (req, res) => {
    uplift.requests.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(await readBody(req)) });
    const status = uplift.fail.shift();
    if (status) {
      res.statusCode = status;
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ message: `mock uplift ${status}`, statusCode: status }));
    }
    res.setHeader('content-type', 'audio/wav');
    return res.end(uplift.audio || toneWav(1.1, 22050));
  });

  const wss = new WebSocketServer({ noServer: true });
  geminiServer.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => {
    const call = { url: req.url, key: req.headers['x-goog-api-key'], closed: false };
    ws.on('close', () => { call.closed = true; });
    const step = gemini.liveScript.shift() || {};
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      const send = (o) => ws.send(Buffer.from(JSON.stringify(o)));
      if (m.setup) {
        Object.assign(call, { setup: m.setup, model: m.setup.model.replace('models/', '') });
        gemini.live.push(call);
        if (step === 'quota') return ws.close(1011, 'You exceeded your current quota, please check your plan and billing details.');
        return send({ setupComplete: {} });
      }
      call.text = m.realtimeInput.text.replace(/^<read>|<\/read>$/g, '');
      if (step === 'silent') return send({ serverContent: { turnComplete: true } });
      const pcm = toneWav(1.2).subarray(44);
      const pieces = 6;
      const size = Math.floor(pcm.length / pieces / 2) * 2;
      for (let i = 0; i < (step.stopAfter ?? pieces); i++) {
        send({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm.subarray(i * size, (i + 1) * size).toString('base64') } }] } } });
      }
      if (step.hang) return undefined;
      if (step.stopAfter !== undefined) return ws.close(1011, 'internal error');
      send({ serverContent: { outputTranscription: { text: step.transcript ?? call.text } } });
      return send({ serverContent: { turnComplete: true } });
    });
  }));

  graph.base = `http://127.0.0.1:${graphServer.address().port}`;
  return {
    graph,
    gemini,
    uplift,
    upliftUrl: `http://127.0.0.1:${upliftServer.address().port}/v1`,
    graphUrl: `http://127.0.0.1:${graphServer.address().port}`,
    geminiUrl: `http://127.0.0.1:${geminiServer.address().port}/v1beta`,
    close: () => Promise.all([graphServer.close(), geminiServer.close(), upliftServer.close()]),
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
    GEMINI_FALLBACK_MODEL: '',
    GEMINI_LIVE_MODELS: '',
    UPLIFT_API_KEY: '', // off, except in its own tests
    UPLIFT_API_BASE: mocks.upliftUrl,
    INBOUND_DEBOUNCE_MS: '0',
    ENABLE_SCHEDULER: 'false',
    CRON_SECRET: 'cron-secret-123',
    LOGIN_RATE_LIMIT: '1000',
    API_RATE_LIMIT: '100000',
    META_CHECK_RATE_LIMIT: '100000',
    AI_RATE_LIMIT: '100000',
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
  const shopFeatures = await import('../src/services/shopFeatures.js');
  const accounts = await import('../src/services/accounts.js');
  const voice = await import('../src/services/voice.js');

  async function reset() {
    await pool.query(`truncate products, product_images, customers, conversations, messages, orders, order_items,
      order_status_history, wholesale_leads, wholesale_videos, human_handover, automation_settings, admin_notifications, error_logs,
      payments, payment_proofs, payment_events, activity_events, voice_language_tests, settings_audit,
      inventory_movements, campaigns, config_versions, audit_log, shop_home, shop_videos, shop_feed,
      shop_features, shop_daily, shop_searches, shop_battles, shop_members, shop_logins, shop_points, shop_rewards, shop_redemptions, shop_reviews,
      product_looks, automation_hooks, rate_limits,
      meta_connections, meta_ad_accounts, business_expenses, meta_alerts, meta_reports, meta_recommendations, marketing_learnings restart identity cascade`);
    await pool.query(`delete from meta_settings; insert into meta_settings (id) values (1); update job_locks set locked_until = now() where name = 'ads'`);
    await pool.query(`update whatsapp_accounts set name = 'WhatsApp ' || id, phone_number_id = null, waba_id = null, display_phone = null, verified_name = null,
      token_encrypted = null, token_hint = null, token_expires_at = null, app_secret_encrypted = null, enabled = true, status = 'not_connected',
      consecutive_failures = 0, last_ok_at = null, last_error = null, last_error_at = null, alerted_at = null, rate_limited_until = null, last_webhook_at = null`);
    accounts.invalidateAccounts();
    await pool.query(`delete from admin_users where role <> 'owner'`);
    await pool.query(`select setval('order_number_seq', 1001, false)`);
    settings.invalidateSettings();
    shopFeatures.forgetFeatures();
    voice.forgetResting();
    mocks.graph.sent.length = 0;
    mocks.graph.reads.length = 0;
    mocks.graph.cloudinary.length = 0;
    mocks.graph.generate.length = 0;
    mocks.graph.failNext = 0;
    mocks.graph.uploads.length = 0;
    mocks.graph.media = {};
    mocks.graph.failUpload = 0;
    mocks.graph.handler = null;
    mocks.uplift.requests.length = 0;
    mocks.uplift.fail.length = 0;
    mocks.uplift.audio = null;
    mocks.gemini.tts.length = 0;
    mocks.gemini.ttsFail.length = 0;
    mocks.gemini.live.length = 0;
    mocks.gemini.liveScript.length = 0;
    mocks.gemini.ttsAudio = null;
    mocks.gemini.requests.length = 0;
    mocks.gemini.script.length = 0;
    mocks.gemini.failWith = null;
    mocks.gemini.failMessage = null;
    mocks.gemini.hang = 0;
    mocks.gemini.beforeRespond = null;
  }

  let seq = 0;
  /** POST a signed WhatsApp webhook and wait until processing (incl. AI) finished. */
  async function sendWebhook(payload, { sign = true, wait = true, secret = APP_SECRET } = {}) {
    const raw = JSON.stringify(payload);
    const headers = { 'content-type': 'application/json' };
    if (sign) headers['x-hub-signature-256'] = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
    const res = await fetch(`${base}/webhook/whatsapp`, { method: 'POST', headers, body: raw });
    if (wait) {
      await new Promise((r) => setTimeout(r, 20));
      await processor.waitForIdle();
    }
    return res;
  }

  function inbound(from, message, { name = 'Ali Khan', phoneId = PHONE_ID } = {}) {
    seq++;
    return {
      object: 'whatsapp_business_account',
      entry: [{
        id: '999',
        changes: [{
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '923000000000', phone_number_id: phoneId },
            contacts: [{ wa_id: from, profile: { name } }],
            messages: [{ from, id: message.id || `wamid.IN${Date.now()}${seq}`, timestamp: String(Math.floor(Date.now() / 1000)), ...message }],
          },
        }],
      }],
    };
  }

  const text = (from, body, opts) => inbound(from, { type: 'text', text: { body } }, opts);

  async function login({ email = 'owner@test.pk', password = 'correct-horse-battery' } = {}) {
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) throw new Error(`login failed ${res.status}`);
    const cookie = res.headers.get('set-cookie').split(';')[0];
    const api = async (method, path, body) => {
      const r = await fetch(`${base}${path}`, {
        method,
        headers: { cookie, 'x-revive-admin': '1', ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) },
        body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
      });
      const data = await r.json().catch(() => null);
      return { status: r.status, data };
    };
    /** Raw request with the session (multipart uploads, CSV downloads). */
    api.raw = (method, path, body, headers = {}, extra = {}) => fetch(`${base}${path}`, {
      method, headers: { cookie, 'x-revive-admin': '1', ...headers }, body, ...extra,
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
