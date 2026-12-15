// A tiny demo app the exported sample tests run against. No dependencies.
import { createServer } from 'node:http';

const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (title, body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

const login = (message = '') =>
  page(
    'Sign in',
    `<main><h1>Sign in</h1><form method="post" action="/login">
<label for="email">Email</label><input id="email" name="email" type="email">
<label for="password">Password</label><input id="password" name="password" type="password">
<button type="submit">Sign in</button></form><p id="message">${esc(message)}</p></main>`,
  );

const plans = page(
  'Plans',
  `<main><h1>Plans</h1><form onsubmit="return false">
<label for="plan">Plan</label><select id="plan"><option value="solo">Solo</option><option value="team">Team</option></select>
<input id="terms" type="checkbox"><label for="terms">I agree to the terms</label>
<button type="button" onclick="document.getElementById('result').textContent='Chosen'">Choose plan</button></form><p id="result"></p></main>`,
);

export function createDemoServer() {
  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const send = (status, html) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    };
    if (url.pathname === '/' || url.pathname === '/login') {
      if (req.method !== 'POST') return send(200, login());
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        const form = new URLSearchParams(data);
        const email = form.get('email') ?? '';
        if (email !== 'demo@example.com') return send(200, login(`No account for ${email}`));
        if (form.get('password') !== 'demo-pass')
          return send(200, login("That password isn't right"));
        res.writeHead(303, { location: '/dashboard' });
        res.end();
      });
      return;
    }
    if (url.pathname === '/dashboard')
      return send(
        200,
        page(
          'Dashboard',
          `<main><h1>Welcome back, demo</h1><p id="message">Welcome back, demo</p><a href="/login" data-testid="logout">Sign out</a></main>`,
        ),
      );
    if (url.pathname === '/plans') return send(200, plans);
    send(404, page('Not found', '<h1>Not found</h1>'));
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 4173);
  createDemoServer().listen(port, () => console.log(`Demo app on http://localhost:${port}`));
}
