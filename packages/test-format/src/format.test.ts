import { describe, expect, it } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  buildDraft,
  variablesUsed,
  type RecordedEvent,
  MIGRATIONS,
  TestDefinitionSchema,
  canonicalJson,
  describeStep,
  diffDefinitions,
  emptyDefinition,
  migrateDefinition,
  variablesUsed,
  type TestDefinition,
} from './index.js';

const login: TestDefinition = {
  schemaVersion: 1,
  steps: [
    { id: 'a', type: 'navigate', url: '{{baseUrl}}/login' },
    {
      id: 'b',
      type: 'fill',
      target: { locators: [{ kind: 'label', value: 'Email' }] },
      value: '{{email}}',
    },
    {
      id: 'c',
      type: 'click',
      target: { locators: [{ kind: 'role', value: 'button', name: 'Sign in' }] },
    },
  ],
};

describe('test format', () => {
  it('accepts a valid definition and rejects an unknown step', () => {
    expect(TestDefinitionSchema.safeParse(login).success).toBe(true);
    const bad = { schemaVersion: 1, steps: [{ id: 'x', type: 'teleport' }] };
    expect(TestDefinitionSchema.safeParse(bad).success).toBe(false);
  });
  it('needs at least one locator for a target', () => {
    const bad = { schemaVersion: 1, steps: [{ id: 'x', type: 'click', target: { locators: [] } }] };
    expect(TestDefinitionSchema.safeParse(bad).error?.issues[0]?.message).toMatch(
      /at least one way/,
    );
  });
  it('describes steps in plain language', () => {
    expect(login.steps.map(describeStep)).toEqual([
      'Go to {{baseUrl}}/login',
      'Type "{{email}}" into the "Email" field',
      'Click the "Sign in" button',
    ]);
  });
  it('finds the variables a test uses', () => {
    expect(variablesUsed(login.steps)).toEqual(['baseUrl', 'email']);
  });
  it('migrates through every version and refuses newer formats', () => {
    expect(migrateDefinition(login)).toEqual({ ...login, schemaVersion: CURRENT_SCHEMA_VERSION });
    // A version 1 test from before API steps still opens, unchanged except for its version.
    expect(migrateDefinition({ ...login, schemaVersion: 1 }).steps).toEqual(login.steps);
    expect(() =>
      migrateDefinition({ schemaVersion: CURRENT_SCHEMA_VERSION + 1, steps: [] }),
    ).toThrow(/newer FlowTest/);
    expect(() => migrateDefinition({ steps: [] })).toThrow(/no format version/);
    // Every version below the current one must have a migration.
    for (let v = 1; v < CURRENT_SCHEMA_VERSION; v++) expect(MIGRATIONS[v]).toBeTypeOf('function');
  });
  it('reads API steps and fills in their defaults', () => {
    const def = migrateDefinition({
      schemaVersion: 2,
      steps: [
        { id: 'a', type: 'apiRequest', url: '/x' },
        { id: 'b', type: 'apiAssert', check: 'status' },
      ],
    });
    expect(def.steps[0]).toMatchObject({ method: 'GET', headers: [], query: [], save: [] });
    expect(def.steps[1]).toMatchObject({ compare: 'equals', expected: '', path: '' });
    expect(describeStep(def.steps[0]!)).toBe('Send GET /x');
    expect(
      describeStep({
        id: 'c',
        type: 'apiAssert',
        check: 'jsonPath',
        path: '$.id',
        compare: 'exists',
        expected: '',
      }),
    ).toBe('Check that $.id in the response exists');
    expect(variablesUsed([{ ...def.steps[0]!, url: '/items/{{id}}' } as never])).toEqual(['id']);
  });
  it('diffs two versions step by step', () => {
    const next: TestDefinition = {
      ...login,
      steps: [
        login.steps[0]!,
        {
          ...login.steps[1]!,
          type: 'fill',
          value: 'qa@example.com',
        } as TestDefinition['steps'][number],
        { id: 'd', type: 'assertUrl', url: '/home', match: 'contains' },
      ],
    };
    const kinds = diffDefinitions(login, next).map((l) => l.kind);
    expect(kinds).toEqual(['same', 'changed', 'removed', 'added']);
    expect(diffDefinitions(emptyDefinition(), emptyDefinition())).toEqual([]);
  });
  it('canonical json ignores key order', () => {
    expect(canonicalJson({ b: 1, a: { d: 1, c: 2 } })).toBe(
      canonicalJson({ a: { c: 2, d: 1 }, b: 1 }),
    );
  });
});

describe('buildDraft', () => {
  const target = (value: string) => ({ locators: [{ kind: 'label' as const, value }] });
  const add = (seq: number, step: object): RecordedEvent => ({ seq, op: 'add', step });

  it('turns a login recording into clean steps', () => {
    const { definition, skipped } = buildDraft([
      add(1, { id: 's1', type: 'navigate', url: 'https://app.test/login' }),
      add(2, { id: 's2', type: 'fill', target: target('Email'), value: 'a' }),
      add(3, { id: 's3', type: 'fill', target: target('Email'), value: 'a@b.test' }),
      add(4, { id: 's4', type: 'fill', target: target('Password'), value: '{{password}}' }),
      add(5, {
        id: 's5',
        type: 'click',
        target: { locators: [{ kind: 'role', value: 'button', name: 'Sign in' }] },
      }),
      add(6, { id: 's6', type: 'assertUrl', url: '/dashboard' }),
    ]);
    expect(skipped).toBe(0);
    expect(definition.steps.map((s) => s.type)).toEqual([
      'navigate',
      'fill',
      'fill',
      'click',
      'assertUrl',
    ]);
    expect(definition.steps[1]).toMatchObject({ id: 's2', value: 'a@b.test' });
    expect(variablesUsed(definition.steps)).toEqual(['password']);
  });

  it('applies undo, ignores bad steps and keeps order by sequence number', () => {
    const { definition, skipped } = buildDraft([
      add(3, { id: 'c', type: 'navigate', url: 'https://x.test/b' }),
      add(1, { id: 'a', type: 'navigate', url: 'https://x.test/a' }),
      add(2, { id: 'b', type: 'click', target: { locators: [] } }),
      { seq: 4, op: 'undo' },
      add(5, { id: 'd', type: 'navigate', url: 'https://x.test/c' }),
    ]);
    expect(skipped).toBe(1);
    expect(definition.steps.map((s) => s.id)).toEqual(['a', 'd']);
  });
});

describe('recorded test ids follow the project attribute', () => {
  const click = (locators: object[]) => ({
    seq: 1,
    op: 'add' as const,
    step: { id: 's1', type: 'click', target: { locators } },
  });
  const first = (def: ReturnType<typeof buildDraft>) => {
    const step = def.definition.steps[0]!;
    return 'target' in step ? step.target!.locators : [];
  };
  it('leaves data-testid alone by default', () => {
    const l = first(buildDraft([click([{ kind: 'testId', value: 'a' }])]));
    expect(l).toEqual([{ kind: 'testId', value: 'a' }]);
  });
  it('turns the project attribute into the test id and data-testid into CSS', () => {
    const l = first(
      buildDraft(
        [
          click([
            { kind: 'testId', value: 'old' },
            { kind: 'css', value: '[data-cy="buy"]' },
            { kind: 'css', value: '#x' },
          ]),
        ],
        'data-cy',
      ),
    );
    expect(l).toEqual([
      { kind: 'testId', value: 'buy' },
      { kind: 'css', value: '[data-testid="old"]' },
      { kind: 'css', value: '#x' },
    ]);
  });
});

describe('page elements in steps', () => {
  const ref = (id: string, elementId: string, name = 'Old') => ({
    id,
    type: 'click' as const,
    target: { elementId, locators: [{ kind: 'role' as const, value: 'button', name }] },
  });
  const lib = new Map([
    [
      'e1',
      {
        id: 'e1',
        name: 'Sign in button',
        pageName: 'Login',
        archived: false,
        version: 3,
        target: { locators: [{ kind: 'role' as const, value: 'button', name: 'Log in' }] },
      },
    ],
    [
      'e2',
      {
        id: 'e2',
        name: 'Cancel',
        pageName: 'Login',
        archived: true,
        version: 1,
        target: { locators: [{ kind: 'css' as const, value: '.x' }] },
      },
    ],
  ]);

  it('lists the elements used', async () => {
    const { elementsUsed } = await import('./elements.js');
    expect(elementsUsed([ref('a', 'e1'), ref('b', 'e1'), ref('c', 'e2')])).toEqual(['e1', 'e2']);
  });
  it('uses the current locators and records the version', async () => {
    const { resolveElements } = await import('./elements.js');
    const r = resolveElements([ref('a', 'e1')], lib);
    expect(JSON.stringify(r.steps[0])).toContain('Log in');
    expect(r.versions.get('a')).toBe(3);
    expect(r.problems.size).toBe(0);
  });
  it('explains archived and missing elements and keeps the saved copy', async () => {
    const { resolveElements } = await import('./elements.js');
    const r = resolveElements([ref('a', 'e2'), ref('b', 'gone')], lib);
    expect(r.problems.get('a')).toBe(
      "The element 'Cancel' on 'Login' was archived. Restore it or pick another.",
    );
    expect(r.problems.get('b')).toMatch(/no longer exists/);
    expect(JSON.stringify(r.steps[0])).toContain('Old');
  });
  it('inlines to plain locators', async () => {
    const { inlineElements } = await import('./elements.js');
    const [s] = inlineElements([ref('a', 'e1')], lib);
    expect(JSON.stringify(s)).not.toContain('elementId');
    expect(JSON.stringify(s)).toContain('Log in');
  });
});
