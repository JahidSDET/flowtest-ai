import { describe, expect, it } from 'vitest';
import { playwrightAdapter, type ExportInput } from './index.js';

const target = (name: string, elementId?: string) => ({
  ...(elementId && { elementId }),
  locators: [{ kind: 'role' as const, value: 'button', name }],
});

const input: ExportInput = {
  projectName: 'Shop',
  baseUrl: 'https://shop.test',
  variables: [],
  flowtestVersion: '1.0.0',
  style: 'pageObjects',
  pages: [
    {
      id: 'p1',
      name: 'Login',
      elements: [
        { id: 'e1', name: 'Sign in button', target: target('Log in') },
        { id: 'e2', name: 'page', target: { locators: [{ kind: 'label', value: 'Email' }] } },
      ],
    },
    { id: 'p2', name: 'Empty page', elements: [] },
  ],
  stepGroups: [
    {
      id: 'g1',
      name: 'Sign in',
      steps: [{ id: 'g1s1', type: 'click', target: target('Sign in', 'e1') }],
    },
  ],
  tests: [
    {
      id: 't1',
      name: 'Login works',
      version: 1,
      definition: {
        schemaVersion: 2,
        steps: [
          { id: 's1', type: 'click', target: target('Sign in', 'e1') },
          { id: 's2', type: 'fill', target: target('x', 'e2'), value: 'a@b.test' },
          { id: 's3', type: 'click', target: target('Other') },
          { id: 's4', type: 'click', target: target('Gone', 'missing') },
        ],
      },
    },
  ],
};

describe('page-object export style', () => {
  const files = playwrightAdapter.generate(input);
  const get = (path: string) => files.find((f) => f.path === path)?.content ?? '';

  it('writes one class per page that has elements, with the element current locators', () => {
    expect(files.map((f) => f.path)).toContain('pages/login.page.ts');
    expect(files.some((f) => f.path.includes('empty'))).toBe(false);
    const page = get('pages/login.page.ts');
    expect(page).toContain('export class LoginPage');
    expect(page).toContain('get signInButton(): Locator');
    expect(page).toContain("this.page.getByRole('button' as Role, { name: 'Log in' })");
    expect(page).toContain("import type { Role } from '../support/flowtest';");
    // A member called "page" would clash with the constructor property.
    expect(page).toContain('get pageElement(): Locator');
  });
  it('tests call the page class and keep unlinked steps inline', () => {
    const spec = get('tests/login-works.spec.ts');
    expect(spec).toContain("import { LoginPage } from '../pages/login.page';");
    expect(spec).toContain('const loginPage = new LoginPage(page);');
    expect(spec).toContain('await loginPage.signInButton.click();');
    expect(spec).toContain("await loginPage.pageElement.fill('a@b.test');");
    expect(spec).toContain("page.getByRole('button' as Role, { name: 'Other' })");
    // An element that no longer exists falls back to the saved copy of its locators.
    expect(spec).toContain("{ name: 'Gone' }");
  });
  it('step groups use the page class too', () => {
    const groups = get('support/step-groups.ts');
    expect(groups).toContain("import { LoginPage } from '../pages/login.page';");
    expect(groups).toContain('const loginPage = new LoginPage(page);');
    expect(groups).toContain('await loginPage.signInButton.click();');
  });
  it('is unchanged in the flat style', () => {
    const flat = playwrightAdapter.generate({ ...input, style: 'flat' });
    expect(flat.some((f) => f.path.startsWith('pages/'))).toBe(false);
    expect(flat.find((f) => f.path === 'tests/login-works.spec.ts')!.content).not.toContain(
      'LoginPage',
    );
  });
});
