/**
 * Hands work to the background function (netlify/functions/worker.mjs), which may run for 15 minutes.
 * The call is signed with a key made from JWT_SECRET, so nobody else can start a job.
 * This file stays free of the app's code: the scheduled functions use it and must start fast.
 */
import crypto from 'node:crypto';

const MAX_BYTES = 200 * 1024; // Netlify accepts 256 KB for a background function
const MAX_AGE_MS = 30 * 60 * 1000;

const sign = (body) => {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set');
  const key = crypto.createHash('sha256').update(`${secret}:revive-jobs`).digest();
  return crypto.createHmac('sha256', key).update(body).digest('hex');
};

export async function sendJob(origin, name, data = {}) {
  const body = JSON.stringify({ name, data, at: Date.now() });
  if (Buffer.byteLength(body) > MAX_BYTES) throw new Error('too large to hand over');
  const res = await fetch(`${origin}/.netlify/functions/worker`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-revive-job': sign(body) },
    body,
    signal: AbortSignal.timeout(8000),
  });
  if (res.status !== 202 && !res.ok) throw new Error(`the background function answered ${res.status}`);
}

/** The job in a request, or null when it was not sent by us. */
export async function readJob(req) {
  const body = await req.text();
  const given = Buffer.from(req.headers.get('x-revive-job') || '');
  const expected = Buffer.from(sign(body));
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  const job = JSON.parse(body);
  return Math.abs(Date.now() - job.at) < MAX_AGE_MS ? job : null;
}
