import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lookAtPage, LookError } from './look.js';

const executablePath = process.env.FLOWTEST_BROWSER_PATH ?? chromium.executablePath();
const haveBrowser = existsSync(executablePath);

const PAGE = `<!doctype html><title>Sign in</title><h1>Welcome back</h1>
<label for="email">Email</label><input id="email" type="email" required>
<input placeholder="Password" type="password">
<button data-testid="go">Sign in</button>
<a href="/help">Help</a><button style="display:none">Hidden</button>
<script>document.title = 'Sign in page'</script>`;

describe.skipIf(!haveBrowser)('lookAtPage (real browser)', () => {
  const server = createServer((req, res) => {
    if (req.url === '/redirect') {
      res.writeHead(302, { location: 'http://127.0.0.1:1/' }).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
  });
  let base = '';
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());
  const opts = { viewport: { width: 800, height: 600 }, executablePath };

  it('lists visible elements with locators, best first, and returns a picture', async () => {
    const r = await lookAtPage({ ...opts, url: `${base}/` });
    expect(r.title).toBe('Sign in page');
    expect(r.headings).toEqual(['Welcome back']);
    expect(r.text).toContain('Welcome back');
    const email = r.elements.find((e) => e.name === 'Email');
    expect(email?.locators[0]).toEqual({ kind: 'role', value: 'textbox', name: 'Email' });
    expect(email?.locators[1]).toEqual({ kind: 'label', value: 'Email' });
    expect(email?.notes).toContain('required');
    const go = r.elements.find((e) => e.kind === 'button' && e.name === 'Sign in');
    expect(go?.locators[0]).toEqual({ kind: 'testId', value: 'go' });
    expect(go?.locators[1]).toEqual({ kind: 'role', value: 'button', name: 'Sign in' });
    expect(r.elements.some((e) => e.name === 'Hidden')).toBe(false);
    expect(r.screenshot && Buffer.from(r.screenshot, 'base64').subarray(1, 4).toString()).toBe(
      'PNG',
    );
  });

  it('uses the project test id attribute', async () => {
    const r = await lookAtPage({ ...opts, url: `${base}/`, testIdAttribute: 'data-qa' });
    expect(r.elements.find((e) => e.name === 'Sign in')?.locators[0]?.kind).toBe('role');
  });

  it('blocks addresses the policy refuses, including redirects', async () => {
    await expect(
      lookAtPage({ ...opts, url: `${base}/redirect`, checkUrl: async (u) => !u.includes(':1/') }),
    ).rejects.toBeInstanceOf(LookError);
  });

  it('refuses anything that is not a web address', async () => {
    await expect(lookAtPage({ ...opts, url: 'file:///etc/passwd' })).rejects.toThrow(/http/);
  });
});
