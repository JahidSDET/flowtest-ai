import { describe, expect, it } from 'vitest';
import { playwrightAdapter } from './index.js';
import { sampleExport } from './fixtures.js';
import { RandomSource, type GeneratedValue } from './random.js';
import { expr } from './text.js';
import { runTest, type RowEvent, type RunHooks, type StepEvent } from './run.js';

const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);
const make = (seed = 'seed-1') => new RandomSource(seed, () => NOW);

describe('RandomSource', () => {
  it('gives a named value the same result every time, and a different one for another seed', () => {
    const a = make('run-1');
    const first = a.generate('email', {}, 'newEmail');
    expect(a.generate('email', {}, 'newEmail')).toBe(first);
    expect(make('run-1').generate('email', {}, 'newEmail')).toBe(first);
    expect(make('run-2').generate('email', {}, 'newEmail')).not.toBe(first);
    expect(a.generate('email', {}, 'other')).not.toBe(first);
  });

  it('makes a new value for every token made on the spot', () => {
    const s = make();
    expect(s.generate('uuid')).not.toBe(s.generate('uuid'));
  });

  it('writes emails on example.test unless told otherwise', () => {
    expect(make().generate('email')).toMatch(/^[a-z]+\.[a-z]+\.[a-z0-9]{5}@example\.test$/);
    expect(make().generate('email', { domain: 'acme.dev' })).toMatch(/@acme\.dev$/);
  });

  it('makes a 12 character password with upper, lower, digit and symbol', () => {
    for (let i = 0; i < 25; i++) {
      const p = make(`s${String(i)}`).generate('password');
      expect(p).toHaveLength(12);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/\d/);
      expect(p).toMatch(/[^A-Za-z0-9]/);
    }
    expect(make().generate('password', { length: 20 })).toHaveLength(20);
  });

  it('makes each kind in its own shape', () => {
    const s = make();
    expect(s.generate('uuid')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(s.generate('username')).toMatch(/^[a-z]+[_.]?[a-z]+\d{3}$/);
    expect(s.generate('phone')).toMatch(/^202-555-01\d\d$/);
    expect(s.generate('address')).toMatch(/^.+, .+, [A-Z]{2} \d{5}/);
    expect(s.generate('firstName').length).toBeGreaterThan(0);
    expect(s.generate('fullName')).toContain(' ');
    expect(s.generate('company').length).toBeGreaterThan(0);
    expect(s.generate('text', { length: 8 })).toMatch(/^[a-z0-9]{8}$/);
    expect(s.generate('timestamp')).toBe(String(NOW));
  });

  it('keeps numbers and dates inside their range', () => {
    const s = make();
    for (let i = 0; i < 30; i++) {
      const n = Number(s.generate('number', { min: 5, max: 9 }));
      expect(n).toBeGreaterThanOrEqual(5);
      expect(n).toBeLessThanOrEqual(9);
    }
    const day = s.generate('date', { daysFrom: 10, daysTo: 10 });
    expect(day).toBe('2026-01-25');
    expect(s.generate('date')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('expands tokens in a text and explains a bad one', () => {
    const s = make();
    const out = s.expand('mail {{random.email}} n={{random.number(3,3)}} t={{timestamp}} {{keep}}');
    expect(out).toMatch(/^mail \S+@example\.test n=3 t=\d+ \{\{keep\}\}$/);
    expect(() => s.expand('{{random.nothing}}')).toThrow('is not a known value');
    expect(() => s.expand('{{random.number(9,1)}}')).toThrow('the smaller first');
  });

  it('reports each value once, and marks passwords and secret names as secret', () => {
    const seen: GeneratedValue[] = [];
    const s = new RandomSource(
      'x',
      () => NOW,
      (g) => seen.push(g),
    );
    s.generate('password', {}, 'adminPw');
    s.generate('password', {}, 'adminPw');
    s.generate('text', {}, 'apiToken');
    s.generate('email', {}, 'who');
    expect(seen.map((g) => [g.name, g.secret, g.source])).toEqual([
      ['adminPw', true, 'step'],
      ['apiToken', true, 'step'],
      ['who', false, 'step'],
    ]);
    s.generate('uuid');
    s.expand('{{random.email}}', 'email');
    expect(seen.slice(3).map((g) => [g.name, g.source])).toEqual([
      ['random.uuid', 'token'],
      ['email', 'table'],
    ]);
  });

  it('makes the same value for a data table column in the same row', () => {
    const a = make('r:0').expand('{{random.email}}', 'email');
    expect(make('r:0').expand('{{random.email}}', 'email')).toBe(a);
    expect(make('r:1').expand('{{random.email}}', 'email')).not.toBe(a);
  });
});

describe('export code for random values', () => {
  it('turns tokens into calls to the exported helper', () => {
    expect(expr('{{random.email}}')).toBe('random.email()');
    expect(expr('{{random.number(1,100)}}')).toBe('random.number({ min: 1, max: 100 })');
    expect(expr('a {{random.string(8)}} {{name}}')).toBe(
      '`a ${random.text({ length: 8 })} ${vars.name}`',
    );
    expect(expr('{{timestamp}}')).toBe('(vars.timestamp ?? String(Date.now()))');
  });
});

describe('Generate a value in a run', () => {
  const run = async (steps: object[], extra: object = {}) => {
    const stepsDone: StepEvent[] = [];
    const rows: RowEvent[] = [];
    const generated: string[] = [];
    const hooks: RunHooks = {
      stepFinished: async (e) => void stepsDone.push(e),
      rowFinished: async (e) => void rows.push(e),
      isCancelled: async () => false,
      generatedValue: async (g) => void generated.push(`${g.name}=${g.value}`),
    };
    const secretValues: string[] = [];
    const out = await runTest(
      {
        test: {
          name: 't',
          definition: { schemaVersion: 5, steps: steps as never },
          dataTable: null,
        },
        baseUrl: 'http://localhost',
        variables: {},
        secretValues,
        stepGroups: [],
        browser: 'chromium',
        deadline: Date.now() + 30_000,
        randomSeed: 'suite-run-1',
        ...extra,
      },
      hooks,
    );
    return { out, stepsDone, rows, generated, secretValues };
  };
  const gen = (id: string, kind: string, name: string, more = {}) => ({
    id,
    type: 'generateValue',
    kind,
    name,
    ...more,
  });

  it('keeps a named value for later steps and hides a password in the report', async () => {
    const r = await run([
      gen('a', 'email', 'newEmail'),
      gen('b', 'password', 'newPassword'),
      {
        id: 'c',
        type: 'setVariable',
        name: 'both',
        value: '{{newEmail}}|{{newPassword}}|{{random.number(7,7)}}',
      },
      { id: 'd', type: 'setVariable', name: 'note', value: 'Signed up as {{both}}' },
    ]);
    expect(r.out.status).toBe('PASSED');
    const email = r.generated.find((g) => g.startsWith('newEmail='))!.split('=')[1]!;
    const password = r.generated.find((g) => g.startsWith('newPassword='))!.split('=')[1]!;
    expect(email).toMatch(/@example\.test$/);
    expect(r.secretValues).toContain(password);
    const text = r.stepsDone.map((s) => s.description).join('\n');
    expect(text).not.toContain(password);
    expect(text).toContain('••••');
    // The value made by the step is the one the note shows (masked where secret).
    expect(r.stepsDone[3]!.description).toContain(email);
    expect(r.stepsDone[3]!.description).toContain('|7');
  });

  it('gives the same value when two tests of one suite run use the same name', async () => {
    const a = await run([gen('a', 'uuid', 'orderRef')]);
    const b = await run([gen('a', 'uuid', 'orderRef')]);
    expect(a.generated).toEqual(b.generated);
    const c = await run([gen('a', 'uuid', 'orderRef')], { randomSeed: 'suite-run-2' });
    expect(c.generated).not.toEqual(a.generated);
  });

  it('makes a new value on every round of a Repeat', async () => {
    const r = await run([
      { id: 'r', type: 'repeat', times: 3 },
      gen('a', 'uuid', 'item'),
      { id: 'e', type: 'end' },
    ]);
    expect(r.out.status).toBe('PASSED');
    expect(new Set(r.generated).size).toBe(3);
  });

  it('fails a step with a badly written token and says how to fix it', async () => {
    const r = await run([
      { id: 'a', type: 'setVariable', name: 'x', value: '{{random.number(9,1)}}' },
    ]);
    expect(r.out.status).toBe('FAILED');
    expect(r.rows[0]!.error).toContain('the smaller first');
  });

  it('fills data table cells with their own value for each row', async () => {
    const r = await run([{ id: 'a', type: 'setVariable', name: 'seen', value: '{{email}}' }], {
      test: {
        name: 't',
        definition: {
          schemaVersion: 5,
          steps: [{ id: 'a', type: 'setVariable', name: 'seen', value: '{{email}}' }],
        },
        dataTable: {
          name: 'users',
          columns: ['email'],
          rows: [
            { email: '{{random.email}}' },
            { email: '{{random.email}}' },
            { email: 'fixed@example.test' },
          ],
        },
      },
    });
    const notes = r.stepsDone.map((s) => s.description);
    expect(notes[2]).toContain('"fixed@example.test"');
    expect(notes[0]).not.toBe(notes[1]);
    expect(notes[0]).toMatch(/example\.test/);
  });
});

describe('export of random values', () => {
  const files = playwrightAdapter.generate({
    ...sampleExport,
    variables: [],
    stepGroups: [],
    tests: [
      {
        ...sampleExport.tests[0]!,
        dataTable: null,
        definition: {
          schemaVersion: 5,
          steps: [
            { id: 'a', type: 'generateValue', kind: 'email', name: 'newEmail' },
            { id: 'b', type: 'generateValue', kind: 'number', name: 'age', min: 18, max: 65 },
            {
              id: 'c',
              type: 'setVariable',
              name: 'who',
              value: '{{random.fullName}} {{newEmail}}',
            },
          ],
        } as never,
      },
    ],
  });
  const get = (p: string) => files.find((f) => f.path === p || f.path.endsWith(p))!.content;

  it('writes matching code, the helper and the faker dependency', () => {
    const spec = get('.spec.ts');
    expect(spec).toContain('vars.newEmail = random.email();');
    expect(spec).toContain('vars.age = random.number({ min: 18, max: 65 });');
    expect(spec).toContain('`${random.fullName()} ${vars.newEmail}`');
    expect(spec).toMatch(/import \{[^}]*\brandom\b[^}]*\} from '..\/..\/support\/flowtest'/);
    const support = get('support/flowtest.ts');
    expect(support).toContain("import { faker } from '@faker-js/faker';");
    expect(support).toContain('export const random = {');
    expect(get('package.json')).toContain('@faker-js/faker');
  });
});
