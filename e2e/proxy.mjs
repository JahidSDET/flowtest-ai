// A small stand-in for Caddy in the browser tests: one address for everything, /api to the API, the rest
// to the web app, and the same security headers as deploy/install/Caddyfile, so the tests run under the
// real Content-Security-Policy.
import http from 'node:http';
import { readFileSync } from 'node:fs';

const [listen, web, api] = [
  process.env.E2E_PORT,
  process.env.E2E_WEB_PORT,
  process.env.E2E_API_PORT,
].map(Number);
const caddyfile = readFileSync(new URL('../deploy/install/Caddyfile', import.meta.url), 'utf8');
const header = (name) => new RegExp(`${name}\\s+"([^"]+)"`).exec(caddyfile)?.[1];
const security = {
  'content-security-policy': header('Content-Security-Policy'),
  'x-content-type-options': header('X-Content-Type-Options'),
  'referrer-policy': header('Referrer-Policy'),
  'x-frame-options': header('X-Frame-Options'),
};
if (!security['content-security-policy'])
  throw new Error('No Content-Security-Policy found in deploy/install/Caddyfile');

http
  .createServer((req, res) => {
    // Like the Caddyfile: OAuth discovery at the site root also goes to the API.
    const toApi =
      req.url?.startsWith('/api/') ||
      req.url?.startsWith('/.well-known/oauth-') ||
      req.url?.startsWith('/.well-known/openid-configuration');
    const target = toApi ? api : web;
    const up = http.request(
      {
        host: '127.0.0.1',
        port: target,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, 'x-forwarded-for': req.socket.remoteAddress ?? '127.0.0.1' },
      },
      (r) => {
        res.writeHead(r.statusCode ?? 502, { ...r.headers, ...security });
        r.pipe(res);
      },
    );
    up.on('error', () => {
      res.writeHead(502).end('upstream down');
    });
    req.pipe(up);
  })
  .listen(listen, '127.0.0.1');
