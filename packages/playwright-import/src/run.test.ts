import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { runTest, type StepEvent } from '@flowtest/playwright-adapter';
import { chromium } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importPlaywright } from './index.js';

const executablePath = process.env.FLOWTEST_BROWSER_PATH ?? chromium.executablePath();

const PAGE = `<!doctype html><title>Pear Shop</title>
<form onsubmit="return false"><label>Email <input id="e" class="big wide" placeholder="Your mail"></label>
<label><input type="checkbox" checked>Agree</label><label><input type="checkbox">News</label>
<select aria-label="Color"><option value="r">Red</option><option value="b">Blue</option></select>
<button onclick="out.textContent='Saved '+e.value">Save</button><button disabled>Save as draft</button></form>
<ul><li>Apple <button onclick="out.textContent='apple'">Add</button></li>
<li>Pear "x" <button onclick="out.textContent='pear'">Add</button></li></ul>
<p id="out"></p><a href="/help/me" data-testid="help">Help</a>
<iframe id="pay" srcdoc="<label>Card <input></label>"></iframe>`;

/** The imported steps must find and check the same things in a real browser as the code did. */
describe.skipIf(!existsSync(executablePath))('an imported test runs (real browser)', () => {
  let server: Server;
  let baseUrl = '';
  beforeAll(async () => {
    server = createServer((q, s) => {
      const json = q.url?.startsWith('/api');
      s.writeHead(200, { 'content-type': json ? 'application/json' : 'text/html; charset=utf-8' });
      s.end(json ? '{"id":7,"tags":["a"]}' : PAGE);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });
  afterAll(() => void server.close());

  async function run(body: string) {
    const r = importPlaywright([
      {
        path: 'a.spec.ts',
        content: `import { test, expect } from '@playwright/test';\ntest('t', async ({ page, request }) => {\nawait page.goto('/shop');\n${body}\n});`,
      },
    ]);
    const t = r.tests[0]!;
    expect(t.issues.filter((i) => i.level === 'missing')).toEqual([]);
    const events: StepEvent[] = [];
    const out = await runTest(
      {
        test: { name: t.name, definition: t.definition },
        baseUrl,
        variables: {},
        secretValues: [],
        stepGroups: [],
        browser: 'chromium',
        stepTimeoutMs: 1500,
        deadline: Date.now() + 60_000,
        executablePath,
      },
      {
        stepFinished: async (e) => void events.push(e),
        rowFinished: async () => undefined,
        isCancelled: async () => false,
      },
    );
    return {
      status: out.status,
      errors: events.flatMap((e) => (e.error ? [`${e.description}: ${e.error}`] : [])),
    };
  }

  it('passes with every kind of locator and check', async () => {
    const out = await run(`
      await expect(page).toHaveTitle('Pear Shop');
      await expect(page).toHaveTitle(/pear/i);
      await expect(page).toHaveURL('/shop');
      await page.getByPlaceholder('your mail').fill('a"b');
      await page.locator('form').getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.locator('#out')).toHaveText('Saved a"b');
      await expect(page.locator('#out')).toHaveText(/^saved/i);
      await expect(page.locator('#out')).not.toContainText('Gone');
      await page.getByRole('listitem').filter({ hasText: 'Pear "x"' }).getByRole('button', { name: 'Add' }).click();
      await expect(page.locator('#out')).toHaveText('pear');
      await page.locator('li', { has: page.getByText('Apple') }).getByRole('button').click();
      await expect(page.locator('#out')).toHaveText('apple');
      await page.getByRole('listitem').last().getByText('Add').click();
      await expect(page.locator('#out')).toHaveText('pear');
      await expect(page.getByLabel('Agree')).toBeChecked();
      await expect(page.getByLabel('News')).not.toBeChecked();
      await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(1);
      await expect(page.getByRole('button', { name: /draft$/ })).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
      await expect(page.getByTestId('help')).toHaveAttribute('href', '/help/me');
      await expect(page.getByTestId('help')).toHaveAttribute('href', /^\\/help/);
      await expect(page.getByTestId('help')).not.toHaveAttribute('target', '_blank');
      await expect(page.locator('#e')).toHaveClass(/big/);
      await expect(page.locator('#e')).toHaveClass('big wide');
      await page.frameLocator('#pay').getByLabel('Card').fill('4242');
      await expect(page.frameLocator('#pay').getByLabel('Card')).toHaveValue('4242');
      await page.getByLabel('Color').selectOption({ label: 'Blue' });
      await expect(page.getByLabel('Color')).toHaveValue('b');
      await expect(page.getByRole('listitem')).toContainText(['Apple', 'Pear']);
      expect(await page.getByRole('listitem').count()).toBeGreaterThan(1);
      if (await page.getByText('Nope').isVisible()) { await page.getByText('Nope').click(); }
      const res = await request.get('/api/x'); expect(res.ok()).toBeTruthy();
      const body = await res.json(); expect(body).toEqual({ id: 7, tags: ['a'] });
      await page.locator('#e').fill(\`id \${body.id}\`); await expect(page.locator('#e')).toHaveValue('id 7');`);
    expect(out).toEqual({ status: 'PASSED', errors: [] });
  }, 60_000);

  it.each([
    [`await expect(page.getByLabel('Agree')).not.toBeChecked();`],
    [`await expect(page.getByTestId('help')).toHaveAttribute('href', '/other');`],
    [`await expect(page.locator('#e')).not.toHaveClass(/big/);`],
    [`await expect(page.getByRole('listitem').first()).not.toContainText('Apple');`],
    [`await expect(page).toHaveTitle('Shop');`],
    [`await expect(page.getByLabel('News')).toBeChecked();`],
    [`await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();`],
  ])(
    'fails when the app is wrong: %s',
    async (check) => {
      const out = await run(check);
      expect(out.status).toBe('FAILED');
      expect(out.errors).toHaveLength(1);
      expect(out.errors[0]).toMatch(/^Check that /);
    },
    30_000,
  );
});
