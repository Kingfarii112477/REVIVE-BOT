/**
 * Lets the Express app answer a function call: the app listens on a local port inside the function and every
 * request is passed to it unchanged. Uploads, cookies, redirects and media streams work exactly as on a server.
 */
import http from 'node:http';
import { Readable } from 'node:stream';

const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-authenticate', 'trailer', 'te']);

export function serve(app) {
  const listening = new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });

  return async function handle(req, context) {
    const port = await listening;
    const url = new URL(req.url);
    const body = ['GET', 'HEAD'].includes(req.method) ? null : Buffer.from(await req.arrayBuffer());
    const headers = {};
    for (const [k, v] of req.headers) if (!HOP_BY_HOP.has(k) && k !== 'content-length' && k !== 'host') headers[k] = v;
    headers.host = url.host;
    headers['x-forwarded-for'] = context.ip || '0.0.0.0';
    headers['x-forwarded-proto'] = 'https';
    if (body) headers['content-length'] = String(body.length);

    return new Promise((resolve, reject) => {
      // agent: false = a fresh local connection each time; a kept one may be dead after the function was paused.
      const out = http.request({ host: '127.0.0.1', port, method: req.method, path: url.pathname + url.search, headers, agent: false }, (res) => {
        const answer = new Headers();
        for (let i = 0; i < res.rawHeaders.length; i += 2) {
          if (!HOP_BY_HOP.has(res.rawHeaders[i].toLowerCase())) answer.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
        }
        const empty = req.method === 'HEAD' || [204, 205, 304].includes(res.statusCode);
        if (empty) res.resume();
        resolve(new Response(empty ? null : Readable.toWeb(res), { status: res.statusCode, headers: answer }));
      });
      out.once('error', reject);
      out.end(body);
    });
  };
}
