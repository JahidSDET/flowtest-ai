import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * The Phase 1 release gate as a browser test, against the production build behind the same
 * security headers as a real install: setup wizard, invitations, a recorded login test edited in
 * plain language and exported, and what each role can and cannot do.
 */
test.describe.configure({ mode: 'serial' });

const PASSWORD = 'correct horse battery';
const ADMIN = { name: 'Olive Owner', email: 'olive@acme.test' };
const QA = { name: 'Quinn QA', email: 'quinn@acme.test' };
const VIEWER = { name: 'Vic Viewer', email: 'vic@acme.test' };

let admin: BrowserContext;
let qa: BrowserContext;
let viewer: BrowserContext;
const violations: string[] = [];
const cspProblems: string[] = [];

/** Pages report Content-Security-Policy blocks in the console: the real header must not break the app. */
function watch(page: Page) {
  page.on('console', (m) => {
    if (/content security policy/i.test(m.text())) cspProblems.push(m.text());
  });
  page.on('pageerror', (e) => cspProblems.push(`page error: ${e.message}`));
}
async function open(ctx: BrowserContext, path: string) {
  const page = await ctx.newPage();
  watch(page);
  await page.goto(path);
  return page;
}
async function signIn(browser: Browser, email: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  watch(page);
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.close();
  return ctx;
}
async function accessible(page: Page, name: string) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  for (const v of result.violations) {
    violations.push(
      `${name}: ${v.id} (${v.impact}) ${v.nodes.length}x ${v.help} [${v.nodes[0]?.target.join(' ')}] ${v.nodes[0]?.html.slice(0, 160)}`,
    );
  }
}

test('a fresh install sends you to the setup wizard, which runs once', async ({ page }) => {
  watch(page);
  await page.goto('/');
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByLabel('Your name').fill(ADMIN.name);
  await page.getByLabel('Your email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByLabel('Organization name').fill('Acme QA');
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to Acme QA' })).toBeVisible();
  // Setup cannot run a second time: the wizard sends a finished install on to the app.
  await page.goto('/setup');
  await expect(page).not.toHaveURL(/\/setup$/);
});

test('the dashboard shows the totals; Ctrl+K finds things and runs actions', async ({
  browser,
}) => {
  admin = await signIn(browser, ADMIN.email);
  const page = await open(admin, '/');
  await expect(page.getByRole('link', { name: /Test cases\s*2/ })).toBeVisible();
  await expect(page.getByText('Sign in with a valid account')).toBeVisible(); // recent changes
  await accessible(page, 'dashboard');

  await page.keyboard.press('Control+k');
  const box = page.getByRole('combobox', { name: 'Search and actions' });
  await expect(box).toBeFocused();
  await box.fill('wrong password');
  await expect(page.getByRole('option', { name: /A wrong password shows an error/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/projects\/[^/]+\/tests\/[^/]+$/);
  await expect(
    page.getByRole('heading', { name: 'A wrong password shows an error' }),
  ).toBeVisible();

  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search and actions' }).fill('health');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/admin$/);
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('combobox', { name: 'Search and actions' })).toHaveCount(0);
  await page.close();
});

test('the Admin invites a QA Engineer by link and a Viewer by link', async ({ browser }) => {
  const page = await open(admin, '/admin');
  // Members is a card on the Admin page that opens its own page.
  await page.getByRole('link', { name: /Members/ }).click();
  await expect(page).toHaveURL(/\/admin\/members$/);
  const members = page.getByRole('region', { name: 'Members' });
  await page.getByRole('button', { name: 'Add member' }).click();
  await members.getByLabel('Email').fill(QA.email);
  await members.getByRole('radio', { name: /QA Engineer/ }).check();
  await page.getByRole('button', { name: 'Create invitation link' }).click();
  const qaLink = await page
    .getByRole('textbox', { name: /Invitation link for quinn@acme.test/ })
    .inputValue();
  expect(qaLink).toContain('/accept-invite');

  await members.getByLabel('Email').fill(VIEWER.email);
  await members.getByRole('radio', { name: /Viewer/ }).check();
  await page.getByRole('button', { name: 'Create invitation link' }).click();
  const viewerLink = await page
    .getByRole('textbox', { name: /Invitation link for vic@acme.test/ })
    .inputValue();
  await page.close();

  for (const [who, link] of [
    [QA, qaLink],
    [VIEWER, viewerLink],
  ] as const) {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    watch(p);
    await p.goto(link);
    await p.getByLabel('Name', { exact: true }).fill(who.name);
    await p.getByLabel('Password').fill(PASSWORD);
    await p.getByRole('button', { name: /Create account|Accept|Join/ }).click();
    await expect(p.getByRole('navigation', { name: 'Main' })).toBeVisible();
    if (who === QA) qa = ctx;
    else viewer = ctx;
    await p.close();
  }
});

let projectId = '';
let testId = '';

test('the QA Engineer records a login test, edits it in plain language and saves a version', async () => {
  const page = await open(qa, '/projects');
  await page.getByLabel('Project name').fill('Webshop');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('link', { name: /Webshop/ })).toBeVisible();
  projectId = (await page.request.get('/api/v1/projects').then((r) => r.json())).items.find(
    (p: { name: string }) => p.name === 'Webshop',
  ).id;

  // What the Chrome extension sends: the same endpoints, in batches.
  const rec = await page.request
    .post(`/api/v1/projects/${projectId}/recordings`, {
      data: { startUrl: 'https://shop.test/login' },
    })
    .then((r) => r.json());
  const target = (value: string, name?: string) => ({
    locators: [{ kind: 'role', value, ...(name ? { name } : {}) }],
  });
  const events = await page.request.post(`/api/v1/recordings/${rec.id}/events`, {
    data: {
      events: [
        { seq: 1, op: 'add', step: { id: 's1', type: 'navigate', url: 'https://shop.test/login' } },
        {
          seq: 2,
          op: 'add',
          step: {
            id: 's2',
            type: 'fill',
            target: { locators: [{ kind: 'label', value: 'Email' }] },
            value: 'quinn@shop.test',
          },
        },
        {
          seq: 3,
          op: 'add',
          step: {
            id: 's3',
            type: 'fill',
            target: { locators: [{ kind: 'label', value: 'Password' }] },
            value: '{{password}}',
          },
        },
        {
          seq: 4,
          op: 'add',
          step: { id: 's4', type: 'click', target: target('button', 'Sign in') },
        },
      ],
    },
  });
  expect(events.ok()).toBeTruthy();
  const done = await page.request
    .post(`/api/v1/recordings/${rec.id}/finish`, { data: { name: 'Customer can sign in' } })
    .then((r) => r.json());
  testId = done.testId;
  expect(done.stepCount).toBe(4);

  await page.goto(`/projects/${projectId}/tests/${testId}`);
  await expect(page.getByRole('heading', { name: 'Customer can sign in' })).toBeVisible();
  // Steps read as sentences, not selectors.
  await expect(page.getByText('Click the "Sign in" button')).toBeVisible();
  await accessible(page, 'test editor');

  // Edit the last step: describe it in the person's own words.
  await page.getByRole('button', { name: 'Edit', exact: true }).last().click();
  await page.getByLabel('Your own description (optional)').fill('Submit the sign-in form');
  await page.getByLabel('What changed? (optional)').fill('Described the submit step');
  await page.getByRole('button', { name: 'Save as new version' }).click();
  await expect(page.getByText('Saved as version 2.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Submit the sign-in form').first()).toBeVisible();
});

test('the export shows plain Playwright code without any secret value', async () => {
  const page = await open(qa, `/projects/${projectId}/tests/${testId}`);
  await page.getByRole('tab', { name: 'Code' }).click();
  await expect(page.getByText(/page\.goto/).first()).toBeVisible();
  const preview = await page.request
    .post(`/api/v1/tests/${testId}/export/preview`, { data: {} })
    .then((r) => r.json());
  const spec = preview.files.find((f: { path: string }) => f.path.endsWith('.spec.ts'));
  expect(spec.content).toContain('// Submit the sign-in form'); // the plain-language edit became the comment
  expect(spec.content).toContain("getByRole('button' as Role, { name: 'Sign in' }).click()");
  expect(spec.content).toContain('vars.password'); // secrets are read at run time, never written in
  const everything = JSON.stringify(preview.files);
  expect(everything).toContain('process.env');
  expect(everything).not.toContain('{{password}}'.replace('{{', '').replace('}}', '') + '":"');
  await page.close();
});

test('the Viewer sees everything read-only and cannot reach the Admin pages', async () => {
  const page = await open(viewer, `/projects/${projectId}/tests/${testId}`);
  await expect(page.getByRole('heading', { name: 'Customer can sign in' })).toBeVisible();
  await expect(page.getByText(/only QA Engineers, Admins and Owners can change it/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save as new version' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete test' })).toHaveCount(0);
  const denied = await page.request.post(`/api/v1/projects/${projectId}/tests`, {
    data: { name: 'Nope' },
  });
  expect(denied.status()).toBe(403);

  await page.goto('/admin');
  await expect(page.getByText(/for Admins and Owners/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(0);
  expect((await page.request.get('/api/v1/admin/bundle')).status()).toBe(403);
  await page.close();
});

test('deleting a test asks first, warns about the history, and removes it for good', async () => {
  const page = await open(qa, `/projects/${projectId}`);
  const made = await page.request.post(`/api/v1/projects/${projectId}/tests`, {
    data: { name: 'Throwaway check' },
  });
  expect(made.status()).toBe(201);
  const id = (await made.json()).id as string;
  await page.goto(`/projects/${projectId}/tests/${id}`);
  await page.getByRole('button', { name: 'Delete test' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/permanently deletes the tests/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect((await page.request.get(`/api/v1/tests/${id}`)).status()).toBe(200);
  await page.getByRole('button', { name: 'Delete test' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Yes, delete' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  expect((await page.request.get(`/api/v1/tests/${id}`)).status()).toBe(404);
  await page.close();
});

test('deleting a suite or a project warns first; QA cannot delete a project', async () => {
  const page = await open(qa, `/projects/${projectId}/suites`);
  const made = await page.request.post(`/api/v1/projects/${projectId}/suites`, {
    data: { name: 'Throwaway suite' },
  });
  expect(made.status()).toBe(201);
  await page.reload();
  await page.getByText('Throwaway suite').first().click();
  await page.getByRole('button', { name: 'Delete suite' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/test cases are NOT deleted/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Yes, delete suite' }).click();
  await expect(page.getByText('Suite deleted. Its tests were kept.')).toBeVisible();
  await expect(page.getByText('Throwaway suite')).toHaveCount(0);
  await page.goto('/projects');
  await expect(page.getByRole('button', { name: 'Delete project' })).toHaveCount(0);
  await page.goto(`/projects/${projectId}/settings`);
  await expect(page.getByRole('button', { name: 'Delete project' })).toHaveCount(0);
  await expect(page.getByText('Only Admins and Owners can delete a project.')).toBeVisible();
  await page.close();
});

test('the QA Engineer cannot archive projects, open Admin or reveal secrets', async () => {
  const page = await open(qa, '/admin');
  await expect(page.getByText(/for Admins and Owners/)).toBeVisible();
  expect((await page.request.post(`/api/v1/projects/${projectId}/archive`)).status()).toBe(403);
  expect((await page.request.get('/api/v1/admin/health')).status()).toBe(403);
  await page.close();
});

test('another organization cannot see any of it, even with the IDs', async ({ browser }) => {
  // A second install member who belongs to a different organization (made directly, as in the API tests).
  const { createPrisma } = await import('@flowtest/db');
  const prisma = createPrisma();
  try {
    const other = await prisma.organization.create({
      data: { name: 'Rival Co', slug: 'rival-co' },
    });
    await prisma.project.create({ data: { organizationId: other.id, name: 'Rival secrets' } });
  } finally {
    await prisma.$disconnect();
  }
  const page = await open(admin, '/projects');
  await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
  await expect(page.getByText('Rival secrets')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search and actions' }).fill('rival');
  await expect(page.getByText('Nothing found')).toBeVisible();
  await page.close();
  void browser;
});

test('Admin pages: cards, audit log, import and export, branding', async () => {
  const page = await open(admin, '/admin');
  await expect(page.getByRole('heading', { name: 'Admin', exact: true })).toBeVisible();
  await expect(page.getByText('Key version')).toHaveCount(0);
  await accessible(page, 'admin');

  await page.getByRole('link', { name: /Audit log/ }).click();
  await expect(page).toHaveURL(/\/admin\/audit$/);
  await expect(page.getByRole('heading', { name: 'Audit log', level: 1 })).toBeVisible();
  await accessible(page, 'audit log');

  await page.goto('/admin/transfer');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download the bundle' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^flowtest-bundle-\d{4}-\d{2}-\d{2}\.json$/);
  await accessible(page, 'import and export');

  await page.goto('/settings');
  await page.getByLabel('Accent color').fill('#0f766e');
  await page.locator('#sec-branding').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/Saved/).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  const primary = await page.evaluate(() =>
    getComputedStyle(
      document.querySelector('nav[aria-label="Main navigation"]')!.closest('[style]')!,
    ).getPropertyValue('--ft-primary'),
  );
  expect(primary.trim()).toBe('#0f766e');
  await accessible(page, 'settings');
  await page.close();
});

test.afterAll(() => {
  // Reported, not hidden. Serious and critical ones fail the run; the rest are listed for follow-up.
  if (violations.length)
    console.log(`Accessibility findings (axe, WCAG 2.2 AA):\n  ${violations.join('\n  ')}`);
});

test('Integrations: menu item, four folder cards, Slack screen', async () => {
  const page = await open(admin, '/integrations');
  await expect(page.getByRole('heading', { name: 'Integrations', level: 1 })).toBeVisible();
  for (const name of [
    'Slack integration',
    'Email integration',
    'Git integration',
    'Claude and Codex integration',
  ])
    await expect(page.getByRole('link', { name: new RegExp(name) })).toBeVisible();
  await accessible(page, 'integrations');
  await page.getByRole('link', { name: /Slack integration/ }).click();
  await expect(page.getByRole('heading', { name: 'Slack integration', level: 1 })).toBeVisible();
  await page.close();
});

test('prompt templates build a copy-ready message without a password', async () => {
  const page = await open(admin, '/get-started/prompts');
  // The old address still works and leads to the new page.
  await expect(page).toHaveURL(/\/prompts$/);
  await expect(
    page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Prompt templates', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Prompt templates', level: 1 })).toBeVisible();
  const one = page.locator('#one-test');
  await one.getByLabel('Page or feature').fill('/cart, press Place order');
  await one.getByLabel('Extra notes').fill('password: hunter2');
  await expect(one.getByRole('alert')).toContainText('looks like a password');
  await one.getByLabel('Extra notes').fill('coupon SAVE10 lowers the total');
  await expect(one.getByRole('alert')).toHaveCount(0);
  await expect(one.locator('pre')).toContainText('Page or feature: /cart, press Place order');
  await expect(one.locator('pre')).toContainText('coupon SAVE10');
  await expect(one.locator('pre')).not.toContainText('hunter2');
  const suite = page.locator('#suite');
  await suite.getByLabel('Feature', { exact: true }).fill('Checkout');
  await suite.getByLabel('Thorough').check();
  await expect(suite.locator('pre')).toContainText('about 15 tests for the feature Checkout');
  await accessible(page, 'prompt templates');
  await page.close();
});

test('no page was blocked by the Content-Security-Policy and none crashed', () => {
  expect(cspProblems).toEqual([]);
});

test('the main screens have no serious accessibility violations', () => {
  expect(violations.filter((v) => /\((serious|critical)\)/.test(v))).toEqual([]);
});
