import { describe, expect, it } from 'vitest';
import { describeStep, type Step } from '@flowtest/test-format';
import { ImportTooBigError, importPlaywright, type PlaywrightFile } from './index.js';

const HEAD = "import { test, expect } from '@playwright/test';\n";
const one = (body: string, before = '') => {
  const r = importPlaywright([
    {
      path: 'a.spec.ts',
      content: `${HEAD}${before}\ntest('t', async ({ page, request }) => {\n${body}\n});`,
    },
  ]);
  return r.tests[0]!;
};
const lines = (steps: Step[]) => steps.map((s) => describeStep(s));
const steps = (body: string, before?: string) =>
  one(body, before).definition.steps.map((s): Step => ({ ...s }));
const css = (body: string) => {
  const s = steps(body)[0]!;
  return 'target' in s ? s.target?.locators[0] : undefined;
};

describe('actions and checks', () => {
  it('turns the usual lines into the matching steps', () => {
    const t = one(`
      await page.goto('/login');
      await page.getByLabel('Email').fill('ann@x.test');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByLabel('Terms').check();
      await page.keyboard.press('Enter');
      await page.waitForURL('**/dashboard');
      await expect(page.getByText('Welcome', { exact: true })).toBeVisible();
      await expect(page.locator('.total')).toHaveText('12');
      await expect(page.locator('.old')).not.toBeVisible();
      await expect(page.getByTestId('row')).toHaveCount(3);
      await expect(page.getByRole('button', { name: 'Pay' })).toBeDisabled();
      await expect(page.getByLabel('Email')).toHaveValue('ann@x.test');`);
    expect(t.issues).toEqual([]);
    expect(t.hasChecks).toBe(true);
    expect(lines(t.definition.steps)).toEqual([
      'Go to {{baseUrl}}/login',
      'Type "ann@x.test" into the "Email" field',
      'Click the "Sign in" button',
      'Tick the "Terms" field',
      'Press Enter',
      'Check that the address contains /dashboard',
      'Check that "Welcome" is visible',
      'Check that the element .total says "12"',
      'Check that the element .old is not visible',
      'Check that there are 3 of the element "row"',
      'Check that the "Pay" button is disabled',
      'Check that the "Email" field has the value "ann@x.test"',
    ]);
  });

  it('keeps simple locators simple and chained ones exact', () => {
    expect(css(`await page.getByRole('link', { name: /sign up/i }).click()`)).toEqual({
      kind: 'role',
      value: 'link',
      name: 'sign up',
    });
    expect(css(`await page.getByText(/^Save$/).click()`)).toEqual({
      kind: 'text',
      value: 'Save',
      exact: true,
    });
    expect(
      css(
        `await page.getByRole('row').filter({ hasText: 'Pear' }).getByRole('button').first().click()`,
      ),
    ).toEqual({
      kind: 'css',
      value: 'internal:role=row >> internal:has-text="Pear"i >> internal:role=button >> nth=0',
    });
    expect(css(`await page.frameLocator('#pay').getByLabel('Card').fill('4')`)).toEqual({
      kind: 'css',
      value: '#pay >> internal:control=enter-frame >> internal:label="Card"i',
    });
  });

  it('never drops a line silently: gaps are listed and marked in the test', () => {
    const t = one(`
      await page.goto('/');
      await page.locator('#a').dblclick();
      await page.getByText('Done').click();
      await expect(page).toHaveScreenshot();`);
    expect(t.issues).toMatchObject([
      { level: 'missing', line: 6, code: "await page.locator('#a').dblclick()" },
      { level: 'missing', line: 8, code: 'await expect(page).toHaveScreenshot()' },
    ]);
    expect(t.definition.steps.map((s) => s.type)).toEqual([
      'navigate',
      'addNote',
      'click',
      'addNote',
    ]);
    expect(t.hasChecks).toBe(false);
  });

  it('says when a step is not exactly the same', () => {
    const t = one(`
      await page.locator('#c').selectOption('red');
      await page.getByLabel('Password').fill('hunter2');`);
    expect(t.issues.map((i) => i.level)).toEqual(['changed', 'changed']);
    expect(t.issues[1]!.reason).toContain('{{password}}');
  });

  it('turns a download and the click that starts it into one step', () => {
    expect(
      steps(`
      const wait = page.waitForEvent('download');
      await page.getByText('Export').click();
      const file = await wait;
      expect(file.suggestedFilename()).toMatch(/\\.csv$/);`),
    ).toMatchObject([{ type: 'downloadFile', extension: 'csv' }]);
    expect(
      steps(`
      const [file] = await Promise.all([page.waitForEvent('download'), page.getByText('Export').click()]);
      expect(file.suggestedFilename()).toBe('a.csv');`),
    ).toMatchObject([{ type: 'downloadFile', fileName: 'a.csv', fileNameMatch: 'equals' }]);
  });

  it('turns page.dragAndDrop into a drag and drop step', () => {
    expect(steps(`await page.dragAndDrop('#a', '#b');`)).toMatchObject([
      {
        type: 'dragDrop',
        target: { locators: [{ value: '#a' }] },
        to: { locators: [{ value: '#b' }] },
      },
    ]);
  });

  it('turns dragTo into a drag and drop step', () => {
    expect(
      steps(`await page.locator('#column-a').dragTo(page.locator('#column-b'));`),
    ).toMatchObject([
      {
        type: 'dragDrop',
        target: { locators: [{ value: '#column-a' }] },
        to: { locators: [{ value: '#column-b' }] },
      },
    ]);
  });
});

describe('values', () => {
  it('keeps text read from the page only when a later step uses it', () => {
    const body = (rest: string) => `const total = await page.locator('#t').textContent();\n${rest}`;
    expect(steps(body(`expect(total).toContain('12');`)).map((s) => s.type)).toEqual([
      'assertText',
    ]);
    expect(steps(body(`await page.getByLabel('Q').fill(\`n \${total}\`);`))).toMatchObject([
      { type: 'saveValue', name: 'total' },
      { type: 'fill', value: 'n {{total}}' },
    ]);
  });
  it('makes values that must be new on every run', () => {
    expect(
      steps(
        `await page.getByLabel('Email').fill(email); await page.getByLabel('Again').fill(email);`,
        'const email = `u${Date.now()}@x.test`;',
      ),
    ).toMatchObject([
      { type: 'generateValue', kind: 'timestamp', name: 'email_1' },
      { type: 'fill', value: 'u{{email_1}}@x.test' },
      { type: 'fill', value: 'u{{email_1}}@x.test' },
    ]);
  });
  it('turns environment variables into {{variables}} and names them', () => {
    const r = importPlaywright([
      {
        path: 'a.spec.ts',
        content: `${HEAD}test('t', async ({ page }) => {
          await page.goto(process.env.BASE_URL + '/x');
          await page.getByLabel('User').fill(process.env.APP_USER!);
          await page.getByLabel('Zone').fill(process.env.ZONE ?? 'eu'); });`,
      },
    ]);
    expect(r.variables).toEqual(['APP_USER']);
    expect(r.tests[0]!.definition.steps).toMatchObject([
      { url: '{{baseUrl}}/x' },
      { value: '{{APP_USER}}' },
      { value: 'eu' },
    ]);
  });
  it('does not carry a value from one test to another', () => {
    const r = importPlaywright([
      {
        path: 'a.spec.ts',
        content: `${HEAD}let id;
        test('one', async ({ page }) => { id = await page.locator('#id').innerText(); });
        test('two', async ({ page }) => { await page.getByLabel('Id').fill(id); });`,
      },
    ]);
    expect(r.tests[1]!.issues[0]!.reason).toContain('another test');
  });
});

describe('code around the steps', () => {
  it('follows if, for and functions', () => {
    const t = one(
      `if (await page.getByText('Cookies').isVisible()) { await ok(page, 'Accept'); } else { await ok(page, 'Skip'); }
       for (const n of ['A', 'B']) await ok(page, n);
       for (let i = 0; i < 2; i++) await page.locator('li').nth(i).click();`,
      `async function ok(page, name) { await page.getByRole('button', { name }).click(); }`,
    );
    expect(t.issues).toEqual([]);
    expect(t.definition.steps.map((s) => s.type)).toEqual([
      'if',
      'click',
      'else',
      'click',
      'end',
      'click',
      'click',
      'click',
      'click',
    ]);
  });
  it('does not guess a value that is set inside an if', () => {
    const t = one(`let n = 'a';
      if (await page.getByText('X').isVisible()) { n = 'b'; }
      await page.getByLabel('N').fill(n);`);
    expect(t.issues).toHaveLength(1);
    expect(t.issues[0]!.reason).toContain('inside an "if"');
  });
  it('puts hooks around every test, and names tests by their groups', () => {
    const r = importPlaywright([
      {
        path: 'tests/shop.spec.ts',
        content: `${HEAD}test.describe('Shop @smoke', () => {
          test.beforeEach(async ({ page }) => { await page.goto('/shop'); });
          test.afterEach(async ({ page }) => { await page.getByText('Log out').click(); });
          for (const n of ['pen', 'ink']) test(\`buys \${n}\`, { tag: '@buy' }, async ({ page }) => { await page.getByText(n).click(); });
          test.skip('later', async ({ page }) => { await page.goto('/later'); });
        });`,
      },
    ]);
    expect(r.tests.map((t) => [t.name, t.skipped])).toEqual([
      ['Shop > buys pen', false],
      ['Shop > buys ink', false],
      ['Shop > later', true],
    ]);
    expect(r.tests[0]!.tags).toEqual(['buy', 'smoke']);
    expect(lines(r.tests[0]!.definition.steps)).toEqual([
      'Go to {{baseUrl}}/shop',
      'Click "pen"',
      'Click "Log out"',
    ]);
  });
});

const PROJECT: PlaywrightFile[] = [
  {
    path: 'playwright.config.ts',
    content: `import { defineConfig, devices } from '@playwright/test';
      export default defineConfig({ use: { baseURL: 'https://shop.test', ...devices['Desktop Chrome'] } });`,
  },
  {
    path: 'pages/base.ts',
    content: `import type { Page } from '@playwright/test';
      export abstract class BasePage { constructor(protected readonly page: Page) {}
        async open(path = '/') { await this.page.goto(path); } }`,
  },
  {
    path: 'pages/login.ts',
    content: `import { BasePage } from './base';
      export class LoginPage extends BasePage {
        readonly email = this.page.getByLabel('Email');
        private readonly password;
        constructor(page) { super(page); this.password = page.getByLabel('Password'); }
        get submit() { return this.page.getByRole('button', { name: 'Sign in' }); }
        async login(user: string, pass: string) {
          await this.open('/login'); await this.email.fill(user); await this.password.fill(pass); await this.submit.click(); } }`,
  },
  {
    path: 'fixtures.ts',
    content: `import { test as base } from '@playwright/test';
      import { LoginPage } from './pages/login';
      export const test = base.extend<{ login: LoginPage; member: LoginPage }>({
        login: async ({ page }, use) => { await use(new LoginPage(page)); },
        member: async ({ login }, use) => { await login.login('ann', process.env.PASS!); await use(login); await login.open('/bye'); } });
      export { expect } from '@playwright/test';`,
  },
  {
    path: 'tests/a.spec.ts',
    content: `import { test, expect } from '../fixtures';
      import users from '../data/users.json';
      test('member', async ({ member, page }) => { await expect(page).toHaveURL('/home'); });
      for (const { name } of users) test('no ' + name, async ({ login }) => { await login.login(name, ''); });`,
  },
  { path: 'data/users.json', content: '[{"name":"bo"}]' },
];

describe('files that use each other', () => {
  it('follows page objects, fixtures and data files', () => {
    const r = importPlaywright(PROJECT);
    expect(r.problems).toEqual([]);
    expect(r.baseUrl).toBe('https://shop.test');
    expect(r.tests.flatMap((t) => t.issues)).toEqual([]);
    expect(lines(r.tests[0]!.definition.steps)).toEqual([
      'Go to {{baseUrl}}/login',
      'Type "ann" into the "Email" field',
      'Type "{{PASS}}" into the "Password" field',
      'Click the "Sign in" button',
      'Check that the address is {{baseUrl}}/home',
      'Go to {{baseUrl}}/bye',
    ]);
    expect(r.tests[1]!.name).toBe('no bo');
  });
  it('finds the files again when the browser gave only their names', () => {
    const flat = PROJECT.map((f) => ({ ...f, path: f.path.split('/').pop()! }));
    expect(importPlaywright(flat).tests.flatMap((t) => t.issues)).toEqual([]);
  });
  it('names the file that is missing', () => {
    const r = importPlaywright(PROJECT.filter((f) => f.path !== 'pages/login.ts'));
    expect(r.tests[0]!.issues[0]!.reason).toContain(
      '"./pages/login", which is not among the files',
    );
  });
});

describe('API requests', () => {
  it('turns requests and their checks into API steps', () => {
    const t = one(`
      const res = await request.post('/api/items', { data: { name: 'Pen' }, headers: { 'X-A': '1' } });
      expect(res.status()).toBe(201);
      const { id, name } = await res.json();
      expect(name).toBe('Pen');
      const got = await request.get(\`/api/items/\${id}\`);
      await expect(got).toBeOK();
      expect(res.status()).toBe(201);`);
    expect(t.definition.steps).toMatchObject([
      {
        type: 'apiRequest',
        method: 'POST',
        body: { kind: 'json', content: '{"name":"Pen"}' },
        save: [{ variable: 'id', from: 'jsonPath', path: '$.id' }],
      },
      { type: 'apiAssert', check: 'status', compare: 'equals', expected: '201' },
      { type: 'apiAssert', check: 'jsonPath', path: '$.name', expected: 'Pen' },
      { type: 'apiRequest', method: 'GET', url: '/api/items/{{id}}' },
      { type: 'apiAssert', compare: 'inRange', expected: '200-299' },
      { type: 'addNote' },
    ]);
  });
});

describe('files from anywhere are safe to read', () => {
  const read = (code: string) => importPlaywright([{ path: 'x.spec.ts', content: HEAD + code }]);
  it('never runs their code', () => {
    const g = globalThis as { hacked?: boolean };
    read(`globalThis.hacked = true; process.exit(1); eval('globalThis.hacked = true');
      (() => {}).constructor('globalThis.hacked = true')();
      test('t', async ({ page }) => { require('fs').writeFileSync('/tmp/x', 'x'); await page.goto('/'); });`);
    expect(g.hacked).toBeUndefined();
    read(
      `const o = {}; o.__proto__.bad = 1; o['constructor'].prototype.bad = 1; test('t', async () => {});`,
    );
    expect(({} as { bad?: number }).bad).toBeUndefined();
  });
  it('stops on code made to take forever', () => {
    const t0 = Date.now();
    expect(() =>
      read(`const f = (n) => n === 0 ? 1 : f(n - 1) + f(n - 1); const x = f(50);`),
    ).toThrow(ImportTooBigError);
    expect(() => read(`const x = ${Array(20_000).fill('"a"').join('+')};`)).toThrow(
      ImportTooBigError,
    );
    expect(read(`test('t', () => { f(); f(); }); function f() { f(); f(); }`).tests).toEqual([]);
    expect(
      read(`test('t', async ({page}) => { ${'('.repeat(30_000)}1${')'.repeat(30_000)} })`)
        .problems[0]!.message,
    ).toContain('nested too deeply');
    expect(read(`let s = 'aaaaaaaaaa'; for (let i = 0; i < 99; i++) { s = s + s; }`).tests).toEqual(
      [],
    );
    expect(Date.now() - t0).toBeLessThan(5_000);
  });
  it('leaves out one test that is too long, and keeps the others', () => {
    const r =
      read(`test('long', async ({ page }) => { for (let i = 0; i < 100; i++) for (let j = 0; j < 100; j++) await page.goto('/'); });
      test('short', async ({ page }) => { await page.goto('/'); });`);
    expect(r.tests.map((t) => t.name)).toEqual(['short']);
    expect(r.problems[0]!.message).toContain('"long" was left out');
  });
  it('says what is wrong with files it cannot read', () => {
    const r = importPlaywright([
      { path: 'bad.spec.ts', content: 'test("a", {{{' },
      { path: 'a.feature', content: 'Given x' },
      { path: 'a.py', content: '' },
    ]);
    expect(r.problems.map((p) => p.file)).toEqual(['bad.spec.ts', 'a.feature', 'a.py']);
    expect(r.problems[1]!.message).toContain('BDD');
  });
});
