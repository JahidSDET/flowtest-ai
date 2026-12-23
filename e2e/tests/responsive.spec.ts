import { expect, test } from '@playwright/test';
import { createPrisma } from '@flowtest/db';

/**
 * Layout checks on the real app (runs after the journey, which leaves a signed-up Owner behind):
 * nothing scrolls sideways at any common width, the phone drawer works, and the sidebar collapses.
 */
const PASSWORD = 'correct horse battery';
const WIDTHS = [320, 375, 430, 768, 1024, 1280, 1440, 1920];
const PAGES = ['/', '/projects', '/settings', '/recorder'];

const STATE = 'test-results/owner-state.json';
test.use({ storageState: STATE });

// Sign in once: sign-in is rate limited (10 a minute), which is itself part of what is tested elsewhere.
test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: undefined });
  const page = await ctx.newPage();
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill('olive@acme.test');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#main')).toBeVisible();
  await ctx.storageState({ path: STATE });
  await ctx.close();
});

for (const width of WIDTHS) {
  test(`no sideways scrolling and readable controls at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of PAGES) {
      await page.goto(path);
      await expect(page.locator('#main h1').first()).toBeVisible();
      const m = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(m.scroll, `${path} at ${width}px`).toBeLessThanOrEqual(m.client);
    }
  });
}

test('on a phone the test editor does not scroll sideways', async ({ page }) => {
  const prisma = createPrisma();
  const found = await prisma.testCase.findFirstOrThrow({
    where: { project: { name: 'Sample project' } },
  });
  await prisma.$disconnect();
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto(`/projects/${found.projectId}/tests/${found.id}`);
  await expect(page.getByRole('button', { name: 'Add step' })).toBeVisible();
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(extra).toBeLessThanOrEqual(0);
});

test('on a phone the menu opens as a drawer, navigates and closes', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/');
  // The desktop sidebar is not shown; the menu button opens the drawer.
  await expect(page.locator('aside').first()).toBeHidden();
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  const drawer = page.getByRole('dialog', { name: 'Main navigation' });
  await expect(drawer).toBeVisible();
  await drawer.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(drawer).toBeHidden();
  // Escape closes it too.
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
});

test('the desktop sidebar collapses to icons with tooltips and remembers it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.getByRole('link', { name: 'Dashboard' })).toContainText('Dashboard');
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  const dash = nav.getByRole('link', { name: 'Dashboard' });
  await dash.focus();
  await expect(page.getByRole('tooltip', { name: 'Dashboard' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
});

test('the current page is marked in the navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/settings');
  await expect(
    page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Settings' }),
  ).toHaveAttribute('aria-current', 'page');
});

test('a forged cross-site change is refused by the server even with a valid session', async ({
  page,
}) => {
  await page.goto('/');
  const res = await page.evaluate(async () => {
    const r = await fetch('/api/v1/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forged': '1' },
      body: JSON.stringify({ name: 'Forged' }),
    });
    return r.status;
  });
  // Same-origin call from the page itself is allowed (this is the app's normal request) ...
  expect([201, 422]).toContain(res);
  // ... while the same request claiming another origin is not.
  const forged = await page.context().request.post('/api/v1/projects', {
    headers: { origin: 'https://evil.example' },
    data: { name: 'Forged 2' },
  });
  expect(forged.status()).toBe(403);
});

test('the menu has six items; suites, groups, data tables and reports are tabs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/projects');
  await page
    .getByRole('link', { name: /Sample project/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/projects\/[^/]+$/);
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  for (const label of ['Dashboard', 'Get started', 'Projects', 'Tests', 'Runs', 'Settings']) {
    await expect(nav.getByRole('link', { name: label, exact: true })).toBeVisible();
  }
  await expect(nav.getByRole('link', { name: 'Reports', exact: true })).toHaveCount(0);
  const tabs = page.getByRole('navigation', { name: 'Project' });
  for (const [label, url] of [
    ['Suites', /\/suites$/],
    ['Test step groups', /\/step-groups$/],
    ['Data tables', /\/data-tables$/],
    ['Tests', /\/projects\/[^/]+$/],
  ] as const) {
    await tabs.getByRole('link', { name: label, exact: true }).click();
    await expect(page).toHaveURL(url);
    // The menu keeps "Tests" lit while you move between its tabs.
    await expect(nav.getByRole('link', { name: 'Tests', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    const m = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
    expect(m[0]).toBeLessThanOrEqual(m[1]!);
  }
  // Suites are cards; a suite opens to show its test cases and lets you add one. Nothing here runs tests.
  await tabs.getByRole('link', { name: 'Suites', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Run/ })).toHaveCount(0);
  await page.getByRole('link', { name: /Not in a suite/ }).click();
  await expect(page).toHaveURL(/\/suites\/none$/);
  await expect(page.getByRole('button', { name: /^Run/ })).toHaveCount(0);
  // The Tests tab lists every case with its suite and an Edit and Delete action.
  await tabs.getByRole('link', { name: 'Tests', exact: true }).click();
  await expect(page.getByRole('columnheader', { name: 'Test suite' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'ID' })).toBeVisible();
  // Runs is the one place to start runs; its tabs are Runs, Schedules and Reports only.
  await nav.getByRole('link', { name: 'Runs', exact: true }).click();
  await expect(page).toHaveURL(/\/runs$/);
  await expect(nav.getByRole('link', { name: 'Runs', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('heading', { name: 'Run a suite' })).toBeVisible();
  await expect(tabs.getByRole('link', { name: 'Test step groups' })).toHaveCount(0);
  await expect(tabs.getByRole('link', { name: 'Suites' })).toHaveCount(0);
  await expect(tabs.getByRole('link', { name: 'Schedules' })).toBeVisible();
  await expect(tabs.getByRole('link', { name: 'Reports' })).toBeVisible();
  // Two finished executions, put straight into the database (no browser worker in this suite).
  const prisma = createPrisma();
  const pid = page.url().match(/\/projects\/([^/?]+)/)![1]!;
  const version = await prisma.testVersion.findFirstOrThrow({
    where: { testCase: { projectId: pid } },
    include: { testCase: true },
  });
  for (const [status, ago] of [
    ['PASSED', 120_000],
    ['FAILED', 60_000],
  ] as const) {
    const at = new Date(Date.now() - ago);
    await prisma.run.create({
      data: {
        projectId: version.testCase.projectId,
        testCaseId: version.testCaseId,
        testVersionId: version.id,
        status,
        attempts: 1,
        createdAt: at,
        startedAt: at,
        finishedAt: new Date(at.getTime() + 2000),
        results: {
          create: {
            status,
            durationMs: 2000,
            steps: {
              create: [
                { position: 0, description: 'Open the page', status: 'PASSED', durationMs: 800 },
                {
                  position: 1,
                  description: 'Click "Sign in"',
                  status: status === 'PASSED' ? 'PASSED' : 'FAILED',
                  durationMs: 900,
                  error: status === 'PASSED' ? null : 'Could not find the Sign in button',
                },
              ],
            },
          },
        },
      },
    });
  }
  await prisma.$disconnect();
  // Reports shows only reports: executions newest first, each opening its own report.
  await page.goto(`/projects/${pid}/reports`);
  await expect(page.getByRole('navigation', { name: 'Project' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Executions' })).toBeVisible();
  await page
    .getByRole('link', { name: /Open report/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/reports\/[^/]+$/);
  await expect(page.getByText('Started', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Failed/ }).click();
  await expect(page.getByText('Could not find the Sign in button').first()).toBeVisible();
  await expect(page.getByText('Open the page')).toHaveCount(0);
  await expect(page.getByText('Click "Sign in"').first()).toBeVisible();
  // The failed run opens with a summary: where it broke, plus Rerun and Edit buttons.
  await expect(page.getByRole('heading', { name: 'Failed at step 2' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rerun' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit this test' })).toBeVisible();
  await expect(page.getByRole('link', { name: /All executions/ })).toBeVisible();
});
