import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** Bringing in existing Playwright tests (runs after the journey, which leaves the Owner behind). */
const PASSWORD = 'correct horse battery';
const SPEC = `import { test, expect } from '@playwright/test';
import { LoginPage } from '../pages/login.page';

test.describe('Sign in', () => {
  test('a customer can sign in @smoke', async ({ page }) => {
    const login = new LoginPage(page);
    await login.open();
    await login.signIn(process.env.APP_USER!, process.env.APP_PASS!);
    await expect(page).toHaveURL(/\\/dashboard/);
    await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  });
  test('cards can be moved', async ({ page }) => {
    await page.goto('/board');
    await page.locator('#card').dragTo(page.locator('#done'));
    await expect(page.locator('#done')).toContainText('Card');
  });
  test.skip('old sign in page', async ({ page }) => { await page.goto('/old'); });
});`;
const PAGE = `export class LoginPage {
  constructor(private readonly page) {}
  async open() { await this.page.goto('/login'); }
  async signIn(user: string, pass: string) {
    await this.page.getByLabel('Email').fill(user);
    await this.page.getByLabel('Password').fill(pass);
    await this.page.getByRole('button', { name: 'Sign in' }).click();
  }
}`;

test('existing Playwright tests come in as steps, with gaps shown', async ({ page }) => {
  const shots = process.env.SHOTS;
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill('olive@acme.test');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#main')).toBeVisible();
  const project = await page.request.post('/api/v1/projects', {
    data: { name: 'Playwright import' },
    headers: { Origin: new URL(page.url()).origin },
  });
  expect(project.status()).toBe(201);
  const base = `/projects/${(await project.json()).id}`;

  await page.goto(base);
  await page.getByRole('link', { name: 'Import Playwright tests' }).click();
  await expect(page).toHaveURL(`${base}/tests/import`);
  const file = (name: string, content: string) => ({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(content),
  });
  await page
    .getByLabel('Test files')
    .setInputFiles([file('login.spec.ts', SPEC), file('login.page.ts', PAGE)]);
  await expect(page.getByText('2 files')).toBeVisible();
  await page.getByRole('button', { name: 'Show the tests' }).click();

  await expect(page.getByText('3 tests found')).toBeVisible();
  await expect(page.getByText('1 line not imported')).toBeVisible();
  await expect(page.getByText(/\{\{APP_PASS\}\}, \{\{APP_USER\}\}/)).toBeVisible();
  await expect(page.getByLabel(/a customer can sign in/)).toBeChecked();
  await expect(page.getByLabel(/old sign in page/)).not.toBeChecked();
  const board = page.getByRole('listitem').filter({ hasText: 'cards can be moved' });
  await board.getByText('Show steps').click();
  await expect(
    board.getByText('FlowTest has no drag and drop step.', { exact: true }),
  ).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  if (shots) {
    await page.screenshot({ path: `${shots}/preview.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 900 });
    await page.screenshot({ path: `${shots}/preview-phone.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 390, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.getByRole('button', { name: 'Import 2 tests' }).click();
  await expect(page.getByText('2 tests imported.')).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/done.png`, fullPage: true });
  await page.getByRole('link', { name: 'Sign in > cards can be moved' }).click();
  await expect(page.getByText(/Not imported \(line 14\)/).first()).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/editor.png`, fullPage: true });
  await page.goto(base);
  await expect(
    page.getByRole('link', { name: 'Sign in > a customer can sign in', exact: true }),
  ).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/tests.png` });
});
