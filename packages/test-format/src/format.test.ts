import { describe, expect, it } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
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
    expect(migrateDefinition(login)).toEqual(login);
    expect(() =>
      migrateDefinition({ schemaVersion: CURRENT_SCHEMA_VERSION + 1, steps: [] }),
    ).toThrow(/newer FlowTest/);
    expect(() => migrateDefinition({ steps: [] })).toThrow(/no format version/);
    // Every version below the current one must have a migration.
    for (let v = 1; v < CURRENT_SCHEMA_VERSION; v++) expect(MIGRATIONS[v]).toBeTypeOf('function');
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
