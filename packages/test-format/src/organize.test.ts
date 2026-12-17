import { describe, expect, it } from 'vitest';
import { linkSteps, mergeSteps, pageNameFor, pagePattern, planOrganize } from './organize.js';
import type { Step } from './schema.js';

const nav = (id: string, url: string): Step => ({ id, type: 'navigate', url });
const click = (id: string, kind: 'role' | 'css' | 'label', value: string, name?: string): Step => ({
  id,
  type: 'click',
  target: { locators: [{ kind, value, ...(name && { name }) }] },
});

describe('page patterns', () => {
  it('drops origin, query and ids', () => {
    expect(pagePattern('{{baseUrl}}/users/42?tab=1#x')).toBe('/users/:id');
    expect(pagePattern('https://shop.test/Login')).toBe('/login');
    expect(pagePattern('/orders/3f2b1c9e-1111-4222-8333-444455556666/edit')).toBe(
      '/orders/:id/edit',
    );
    expect(pagePattern('https://shop.test')).toBe('/');
    expect(pageNameFor('/users/:id')).toBe('Users page');
    expect(pageNameFor('/')).toBe('Home page');
  });
});

describe('planOrganize (dry run)', () => {
  const tests = [
    {
      testId: 't1',
      name: 'Sign in',
      version: 3,
      steps: [
        nav('a', '{{baseUrl}}/login'),
        click('b', 'role', 'button', 'Sign in'),
        click('c', 'label', 'Email'),
      ],
    },
    {
      testId: 't2',
      name: 'Bad password',
      version: 1,
      steps: [
        nav('a', 'https://x.test/login'),
        click('b', 'role', 'button', 'Sign in'),
        click('d', 'css', '#signin'),
      ],
    },
  ];

  it('groups by page and primary locator, and reuses one element across tests', () => {
    const plan = planOrganize(tests, [], []);
    expect(plan.pages.map((p) => p.name)).toEqual(['Login page']);
    expect(plan.summary).toMatchObject({
      targets: 4,
      newElements: 3,
      newPages: 1,
      reusedElements: 0,
    });
    const button = plan.elements.find((e) => e.name === 'Sign in button')!;
    expect(button).toMatchObject({ uses: 2, tests: 2 });
    expect(plan.assignments.t1!.b).toBe(button.key);
    expect(plan.assignments.t2!.b).toBe(button.key);
  });

  it('reuses existing pages and elements with the same primary locator', () => {
    const plan = planOrganize(
      tests,
      [{ id: 'p1', name: 'Login', urlPatterns: ['/login'] }],
      [
        {
          id: 'e1',
          pageId: 'p1',
          name: 'Submit',
          locators: [{ kind: 'role', value: 'button', name: 'Sign in' }],
        },
      ],
    );
    expect(plan.summary).toMatchObject({ reusedPages: 1, reusedElements: 1, newElements: 2 });
    expect(plan.assignments.t1!.b).toBe('el:e1');
  });

  it('lists near-duplicates for a person and never merges them', () => {
    const plan = planOrganize(
      [
        {
          testId: 't3',
          name: 'Search',
          version: 1,
          steps: [
            nav('a', '/'),
            click('b', 'role', 'button', 'Search'),
            click('c', 'label', 'search'),
          ],
        },
      ],
      [],
      [],
    );
    expect(plan.elements).toHaveLength(2);
    expect(plan.nearDuplicates).toEqual([
      { pageKey: 'new:/', keys: expect.any(Array), label: 'search' },
    ]);
  });

  it('skips steps already linked and puts steps before any navigation under Unsorted', () => {
    const linked: Step = {
      id: 'x',
      type: 'click',
      target: { elementId: 'e9', locators: [{ kind: 'css', value: '#a' }] },
    };
    const plan = planOrganize(
      [{ testId: 't', name: 'n', version: 1, steps: [linked, click('y', 'css', '#b')] }],
      [],
      [],
    );
    expect(plan.summary.alreadyLinked).toBe(1);
    expect(plan.pages[0]!.name).toBe('Unsorted');
  });
});

describe('linkSteps and mergeSteps', () => {
  const base = [
    nav('a', '/login'),
    click('b', 'role', 'button', 'Sign in'),
    click('c', 'label', 'Email'),
  ];
  const ours = linkSteps(base, { b: 'k1', c: 'k2' }, (k) => (k === 'k1' ? 'E1' : 'E2'));

  it('adds the element id and keeps the locator copy', () => {
    expect(ours[1]).toMatchObject({ target: { elementId: 'E1', locators: [{ kind: 'role' }] } });
  });

  it('applies the change where nothing moved since the dry run', () => {
    const r = mergeSteps(base, ours, base);
    expect(r.changed).toBe(2);
    expect(r.kept).toEqual([]);
    expect(r.steps).toEqual(ours);
  });

  it("keeps a person's newer edits, added steps and deletions", () => {
    const edited = click('c', 'label', 'E-mail');
    const theirs = [base[0]!, edited, base[1]!, click('z', 'css', '#new')];
    const r = mergeSteps(base, ours, theirs);
    expect(r.kept).toEqual(['c']);
    expect(r.changed).toBe(1);
    expect(r.steps.map((s) => s.id)).toEqual(['a', 'c', 'b', 'z']);
    expect(r.steps[1]).toEqual(edited);
    expect(r.steps[2]).toEqual(ours[1]);
  });

  it('undoes with the same merge (base and ours swap)', () => {
    const r = mergeSteps(ours, base, ours);
    expect(r.steps).toEqual(base);
  });
});
